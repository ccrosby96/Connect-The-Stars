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

	"github.com/ccrosby96/Connect-The-Stars/internal/catalog"
	"github.com/ccrosby96/Connect-The-Stars/internal/pathfinder"
	"github.com/ccrosby96/Connect-The-Stars/internal/tmdb"
)

type Server struct {
	db         *sql.DB
	tmdb       *tmdb.Client
	pathfinder *pathfinder.Finder
	mux        *http.ServeMux
}

func NewServer(db *sql.DB, tmdbClient *tmdb.Client) *Server {
	s := &Server{
		db:         db,
		tmdb:       tmdbClient,
		pathfinder: pathfinder.NewFinder(db),
		mux:        http.NewServeMux(),
	}
	s.mux.HandleFunc("GET /api/health", s.health)
	s.mux.HandleFunc("GET /api/game/actors/search", s.gameSearch(true))
	s.mux.HandleFunc("GET /api/game/search", s.gameSearch(false))
	s.mux.HandleFunc("POST /api/game/moves/movie", s.movieMove)
	s.mux.HandleFunc("POST /api/game/moves/actor", s.actorMove)
	s.mux.HandleFunc("GET /api/movies/search", s.searchMovies)
	s.mux.HandleFunc("GET /api/movies/{movieID}", s.getMovie)
	s.mux.HandleFunc("POST /api/admin/movies/{movieID}/import", s.importMovie)
	s.mux.HandleFunc("GET /api/actors/search", s.searchActors)
	s.mux.HandleFunc("GET /api/game/paths/shortest", s.shortestPath)
	s.mux.HandleFunc("GET /api/paths/shortest", s.shortestPath)
	s.mux.HandleFunc("GET /api/shortest-path", s.shortestPath)
	s.mux.HandleFunc("GET /shortest-path", s.shortestPath)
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

func (s *Server) searchActors(w http.ResponseWriter, r *http.Request) {
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if len([]rune(query)) < 2 {
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "query parameter q must have at least 2 characters"})
		return
	}
	if len([]rune(query)) > 80 {
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "query parameter q must be 80 characters or fewer"})
		return
	}

	rows, err := s.db.QueryContext(r.Context(), `
		SELECT a.tmdb_id, a.name, COALESCE(a.profile_path, ''), COUNT(mc.movie_id)
		FROM actors a
		JOIN movie_cast mc ON mc.actor_id = a.tmdb_id
		WHERE a.name ILIKE '%' || $1 || '%'
		GROUP BY a.tmdb_id, a.name, a.profile_path, a.popularity
		ORDER BY a.popularity DESC NULLS LAST, a.name
		LIMIT 12`, query)
	if err != nil {
		log.Printf("search actors: %v", err)
		writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "could not search actors"})
		return
	}
	defer rows.Close()

	type actorSearchResult struct {
		ID         int    `json:"id"`
		Name       string `json:"name"`
		Profile    string `json:"profile_path,omitempty"`
		MovieCount int    `json:"movie_count"`
	}
	results := make([]actorSearchResult, 0)
	for rows.Next() {
		var actor actorSearchResult
		if err := rows.Scan(&actor.ID, &actor.Name, &actor.Profile, &actor.MovieCount); err != nil {
			log.Printf("scan actor search result: %v", err)
			writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "could not search actors"})
			return
		}
		results = append(results, actor)
	}
	if err := rows.Err(); err != nil {
		log.Printf("iterate actor search results: %v", err)
		writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "could not search actors"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}

func (s *Server) shortestPath(w http.ResponseWriter, r *http.Request) {
	startID, err := parseQueryActorID(r.URL.Query().Get("from"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "query parameter from must be a positive actor ID"})
		return
	}
	endID, err := parseQueryActorID(r.URL.Query().Get("to"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "query parameter to must be a positive actor ID"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	finder := s.pathfinder
	if r.URL.Path == "/api/game/paths/shortest" {
		finder = finder.WithExcludedRoles(excludedRole.MatchString)
	}
	path, err := finder.FindShortest(ctx, startID, endID)
	if err != nil {
		var actorErr *pathfinder.ActorNotFoundError
		switch {
		case errors.As(err, &actorErr):
			writeJSON(w, http.StatusNotFound, errorResponse{Error: fmt.Sprintf("actor %d is not in the imported movie data", actorErr.ID)})
		case errors.Is(err, pathfinder.ErrNoPath):
			writeJSON(w, http.StatusNotFound, errorResponse{Error: "no path exists in the imported movie data"})
		case errors.Is(err, context.DeadlineExceeded):
			writeJSON(w, http.StatusGatewayTimeout, errorResponse{Error: "path search took too long"})
		default:
			log.Printf("find shortest path from actor %d to %d: %v", startID, endID, err)
			writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "could not calculate shortest path"})
		}
		return
	}
	writeJSON(w, http.StatusOK, path)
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
	castCount, err := catalog.SaveMovie(ctx, s.db, movie)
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

func writeTMDBError(w http.ResponseWriter, err error) {
	if errors.Is(err, tmdb.ErrMissingCredentials) {
		writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "TMDB credentials are not configured on the server"})
		return
	}
	var upstreamErr *tmdb.UpstreamError
	if errors.As(err, &upstreamErr) {
		if upstreamErr.StatusCode == http.StatusNotFound {
			writeJSON(w, http.StatusNotFound, errorResponse{Error: "resource was not found on TMDB"})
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

func parseQueryActorID(raw string) (int, error) {
	id, err := strconv.Atoi(raw)
	if err != nil || id <= 0 {
		return 0, fmt.Errorf("invalid actor ID")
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
