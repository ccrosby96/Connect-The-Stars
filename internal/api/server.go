package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/ccrosby96/Connect-The-Stars/internal/tmdb"
)

type Server struct {
	db   *sql.DB
	tmdb *tmdb.Client
	mux  *http.ServeMux
}

func NewServer(db *sql.DB, tmdbClient *tmdb.Client) *Server {
	s := &Server{db: db, tmdb: tmdbClient, mux: http.NewServeMux()}
	s.mux.HandleFunc("GET /api/health", s.health)
	s.mux.HandleFunc("GET /api/movies/search", s.searchMovies)
	s.mux.HandleFunc("GET /api/movies/{movieID}", s.getMovie)
	s.mux.HandleFunc("POST /api/admin/movies/{movieID}/import", s.importMovie)
	return s
}

func (s *Server) Handler() http.Handler {
	return s.mux
}

type errorResponse struct {
	Error string `json:"error"`
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.db.PingContext(ctx); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "database unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"service": "connect-the-stars-api",
	})
}

func (s *Server) searchMovies(w http.ResponseWriter, r *http.Request) {
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if query == "" {
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "query parameter q is required"})
		return
	}
	if len(query) > 120 {
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "query parameter q must be 120 characters or fewer"})
		return
	}

	results, err := s.tmdb.SearchMovies(r.Context(), query)
	if err != nil {
		writeTMDBError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}

type movieResponse struct {
	ID               int            `json:"id"`
	Title            string         `json:"title"`
	OriginalTitle    string         `json:"original_title"`
	ReleaseDate      string         `json:"release_date"`
	OriginalLanguage string         `json:"original_language"`
	Overview         string         `json:"overview"`
	PosterPath       string         `json:"poster_path"`
	Popularity       float64        `json:"popularity"`
	Adult            bool           `json:"adult"`
	LastSyncedAt     time.Time      `json:"last_synced_at"`
	Cast             []castResponse `json:"cast"`
}

type castResponse struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`
	ProfilePath string `json:"profile_path"`
	Character   string `json:"character"`
	CastOrder   *int   `json:"cast_order,omitempty"`
}

func (s *Server) getMovie(w http.ResponseWriter, r *http.Request) {
	movieID, err := parseMovieID(r.PathValue("movieID"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "movieID must be a positive integer"})
		return
	}

	var movie movieResponse
	err = s.db.QueryRowContext(r.Context(), `
		SELECT tmdb_id, title, COALESCE(original_title, ''),
		       COALESCE(release_date::text, ''), COALESCE(original_language, ''),
		       COALESCE(overview, ''), COALESCE(poster_path, ''),
		       COALESCE(popularity, 0), is_adult, last_synced_at
		FROM movies
		WHERE tmdb_id = $1`, movieID).Scan(
		&movie.ID, &movie.Title, &movie.OriginalTitle,
		&movie.ReleaseDate, &movie.OriginalLanguage, &movie.Overview,
		&movie.PosterPath, &movie.Popularity, &movie.Adult, &movie.LastSyncedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, errorResponse{Error: "movie has not been imported"})
		return
	}
	if err != nil {
		log.Printf("read movie %d: %v", movieID, err)
		writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "could not read movie"})
		return
	}

	rows, err := s.db.QueryContext(r.Context(), `
		SELECT a.tmdb_id, a.name, COALESCE(a.profile_path, ''),
		       COALESCE(mc.character_name, ''), mc.cast_order
		FROM movie_cast mc
		JOIN actors a ON a.tmdb_id = mc.actor_id
		WHERE mc.movie_id = $1
		ORDER BY mc.cast_order NULLS LAST, a.name`, movieID)
	if err != nil {
		log.Printf("read cast for movie %d: %v", movieID, err)
		writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "could not read movie cast"})
		return
	}
	defer rows.Close()

	movie.Cast = make([]castResponse, 0)
	for rows.Next() {
		var member castResponse
		var order sql.NullInt64
		if err := rows.Scan(&member.ID, &member.Name, &member.ProfilePath, &member.Character, &order); err != nil {
			log.Printf("scan cast for movie %d: %v", movieID, err)
			writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "could not read movie cast"})
			return
		}
		if order.Valid {
			value := int(order.Int64)
			member.CastOrder = &value
		}
		movie.Cast = append(movie.Cast, member)
	}
	if err := rows.Err(); err != nil {
		log.Printf("iterate cast for movie %d: %v", movieID, err)
		writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "could not read movie cast"})
		return
	}

	writeJSON(w, http.StatusOK, movie)
}

func (s *Server) importMovie(w http.ResponseWriter, r *http.Request) {
	movieID, err := parseMovieID(r.PathValue("movieID"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "movieID must be a positive integer"})
		return
	}

	movie, err := s.tmdb.GetMovieWithCredits(r.Context(), movieID)
	if err != nil {
		writeTMDBError(w, err)
		return
	}
	if movie.ID != movieID || movie.Title == "" {
		writeJSON(w, http.StatusBadGateway, errorResponse{Error: "TMDB returned an invalid movie record"})
		return
	}
	if movie.Video {
		writeJSON(w, http.StatusUnprocessableEntity, errorResponse{Error: "video entries are not supported; import feature films only"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	castCount, err := s.saveMovie(ctx, movie)
	if err != nil {
		log.Printf("save TMDB movie %d: %v", movieID, err)
		writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "could not save movie and cast"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"movie_id":   movie.ID,
		"title":      movie.Title,
		"cast_count": castCount,
		"status":     "imported",
	})
}

func (s *Server) saveMovie(ctx context.Context, movie tmdb.Movie) (int, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback()

	var releaseDate any
	if movie.ReleaseDate != "" {
		parsed, err := time.Parse("2006-01-02", movie.ReleaseDate)
		if err != nil {
			return 0, fmt.Errorf("parse release date %q: %w", movie.ReleaseDate, err)
		}
		releaseDate = parsed
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO movies (
			tmdb_id, title, original_title, release_date, original_language,
			overview, poster_path, popularity, is_adult, last_synced_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
		ON CONFLICT (tmdb_id) DO UPDATE SET
			title = EXCLUDED.title,
			original_title = EXCLUDED.original_title,
			release_date = EXCLUDED.release_date,
			original_language = EXCLUDED.original_language,
			overview = EXCLUDED.overview,
			poster_path = EXCLUDED.poster_path,
			popularity = EXCLUDED.popularity,
			is_adult = EXCLUDED.is_adult,
			last_synced_at = NOW()`,
		movie.ID, movie.Title, movie.OriginalTitle, releaseDate,
		movie.OriginalLang, movie.Overview, movie.PosterPath,
		movie.Popularity, movie.Adult,
	)
	if err != nil {
		return 0, fmt.Errorf("upsert movie: %w", err)
	}

	// Build a unique actor/movie edge, keeping the actor's first-billed role.
	castByActor := make(map[int]tmdb.CastMember, len(movie.Credits.Cast))
	for _, member := range movie.Credits.Cast {
		if member.ID <= 0 || strings.TrimSpace(member.Name) == "" {
			continue
		}
		current, exists := castByActor[member.ID]
		if !exists || member.Order < current.Order {
			castByActor[member.ID] = member
		}
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM movie_cast WHERE movie_id = $1`, movie.ID); err != nil {
		return 0, fmt.Errorf("replace old cast edges: %w", err)
	}

	for _, member := range castByActor {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO actors (
				tmdb_id, name, original_name, profile_path,
				known_for_department, popularity, last_synced_at
			) VALUES ($1, $2, $3, $4, $5, $6, NOW())
			ON CONFLICT (tmdb_id) DO UPDATE SET
				name = EXCLUDED.name,
				original_name = EXCLUDED.original_name,
				profile_path = EXCLUDED.profile_path,
				known_for_department = EXCLUDED.known_for_department,
				popularity = EXCLUDED.popularity,
				last_synced_at = NOW()`,
			member.ID, member.Name, member.OriginalName, member.ProfilePath,
			member.KnownForDepartment, member.Popularity,
		)
		if err != nil {
			return 0, fmt.Errorf("upsert actor %d: %w", member.ID, err)
		}

		_, err = tx.ExecContext(ctx, `
			INSERT INTO movie_cast (movie_id, actor_id, cast_order, character_name)
			VALUES ($1, $2, $3, NULLIF($4, ''))
			ON CONFLICT (movie_id, actor_id) DO UPDATE SET
				cast_order = EXCLUDED.cast_order,
				character_name = EXCLUDED.character_name`,
			movie.ID, member.ID, member.Order, member.Character,
		)
		if err != nil {
			return 0, fmt.Errorf("upsert cast edge for actor %d: %w", member.ID, err)
		}
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO movie_import_queue (movie_id, status, last_error, updated_at)
		VALUES ($1, 'imported', NULL, NOW())
		ON CONFLICT (movie_id) DO UPDATE SET
			status = 'imported',
			next_attempt_at = NOW(),
			last_error = NULL,
			updated_at = NOW()`, movie.ID)
	if err != nil {
		return 0, fmt.Errorf("update import queue: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit import: %w", err)
	}
	return len(castByActor), nil
}

func writeTMDBError(w http.ResponseWriter, err error) {
	if errors.Is(err, tmdb.ErrMissingCredentials) {
		writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "TMDB credentials are not configured on the server"})
		return
	}
	var upstreamErr *tmdb.UpstreamError
	if errors.As(err, &upstreamErr) {
		if upstreamErr.StatusCode == http.StatusNotFound {
			writeJSON(w, http.StatusNotFound, errorResponse{Error: "movie was not found on TMDB"})
			return
		}
		if upstreamErr.StatusCode == http.StatusTooManyRequests || upstreamErr.StatusCode >= http.StatusInternalServerError {
			writeJSON(w, http.StatusBadGateway, errorResponse{Error: "TMDB is temporarily unavailable; try again shortly"})
			return
		}
		if upstreamErr.StatusCode == http.StatusUnauthorized || upstreamErr.StatusCode == http.StatusForbidden {
			writeJSON(w, http.StatusBadGateway, errorResponse{Error: "TMDB rejected the server credentials"})
			return
		}
		writeJSON(w, http.StatusBadGateway, errorResponse{Error: "TMDB request failed"})
		return
	}
	log.Printf("TMDB request failed (transport or response decode error)")
	writeJSON(w, http.StatusBadGateway, errorResponse{Error: "could not contact TMDB"})
}

func parseMovieID(raw string) (int, error) {
	id, err := strconv.Atoi(raw)
	if err != nil || id <= 0 {
		return 0, fmt.Errorf("invalid movie ID")
	}
	return id, nil
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("write JSON response: %v", err)
	}
}
