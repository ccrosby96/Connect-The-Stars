package catalog

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/ccrosby96/Connect-The-Stars/internal/tmdb"
)

// SaveMovie atomically upserts a TMDB movie, its cast actors, the actor/movie
// edges, and the corresponding import-queue status. It is shared by the API
// and the bulk importer so both entry points persist the same catalog shape.
func SaveMovie(ctx context.Context, db *sql.DB, movie tmdb.Movie) (int, error) {
	tx, err := db.BeginTx(ctx, nil)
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

	// One row represents one graph edge, so retain only the first-billed role
	// if TMDB lists an actor more than once in the same movie.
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
