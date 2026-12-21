package api

import (
	"context"
	"database/sql"
	"time"
)

const actorMatches = `
 SELECT tmdb_id, 'actor' AS kind, name AS label, profile_path AS image,
        '' AS released, similarity(name,$1) AS score, popularity
 FROM actors WHERE name % $1`

const movieMatches = `
 UNION ALL
 SELECT tmdb_id, 'movie', title, poster_path, COALESCE(release_date::text,''),
        similarity(title,$1), popularity
 FROM movies WHERE NOT is_adult AND title % $1`

func fuzzySearch(ctx context.Context, db *sql.DB, q string, peopleOnly bool) ([]gameNode, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	// Keep the trigram cutoff local to this transaction on pooled connections.
	if _, err = tx.ExecContext(ctx, "SET LOCAL pg_trgm.similarity_threshold = 0.4"); err != nil {
		return nil, err
	}
	query := actorMatches
	if !peopleOnly {
		query += movieMatches
	}
	rows, err := tx.QueryContext(ctx, "SELECT tmdb_id,kind,label,image,released FROM ("+query+
		") matches ORDER BY score DESC, popularity DESC NULLS LAST, kind, tmdb_id LIMIT 6", q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	nodes := []gameNode{}
	for rows.Next() {
		var n gameNode
		var label string
		var image *string
		if err := rows.Scan(&n.ID, &n.Type, &label, &image, &n.ReleaseDate); err != nil {
			return nil, err
		}
		if n.Type == "actor" {
			n.Name, n.ProfilePath = label, image
		} else {
			n.Title, n.PosterPath = label, image
		}
		nodes = append(nodes, n)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return nodes, tx.Commit()
}
