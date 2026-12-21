package pathfinder

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

const frontierChunkSize = 400

var ErrNoPath = errors.New("no path exists in imported movie data")

type Actor struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`
	ProfilePath string `json:"profile_path,omitempty"`
	ProfileURL  string `json:"profile_url,omitempty"`
}

type Movie struct {
	ID          int    `json:"id"`
	Title       string `json:"title"`
	ReleaseDate string `json:"release_date,omitempty"`
	PosterPath  string `json:"poster_path,omitempty"`
	PosterURL   string `json:"poster_url,omitempty"`
}

type Connection struct {
	FromActor         Actor  `json:"from_actor"`
	FromCharacterName string `json:"from_character_name,omitempty"`
	Movie             Movie  `json:"movie"`
	ToActor           Actor  `json:"to_actor"`
	ToCharacterName   string `json:"to_character_name,omitempty"`
}

type Path struct {
	StartActor  Actor        `json:"start_actor"`
	EndActor    Actor        `json:"end_actor"`
	MovieHops   int          `json:"movie_hops"`
	Connections []Connection `json:"connections"`
}

type ActorNotFoundError struct {
	ID int
}

func (e *ActorNotFoundError) Error() string {
	return fmt.Sprintf("actor %d is not in the imported movie data", e.ID)
}

type Finder struct {
	db      *sql.DB
	exclude func(string) bool
}

func NewFinder(db *sql.DB) *Finder {
	return &Finder{db: db}
}

// WithExcludedRoles scopes the filter to a single search without mutating the shared finder.
func (f Finder) WithExcludedRoles(exclude func(string) bool) *Finder {
	f.exclude = exclude
	return &f
}

// FindShortest uses breadth-first search over the actor projection of the
// actor/movie graph. Each projected edge represents one shared movie, so BFS
// minimizes the number of movie hops. The returned connections retain the
// alternating actor → movie → actor sequence.
func (f *Finder) FindShortest(ctx context.Context, startID, endID int) (Path, error) {
	start, err := f.getActor(ctx, startID)
	if err != nil {
		return Path{}, err
	}
	end, err := f.getActor(ctx, endID)
	if err != nil {
		return Path{}, err
	}

	result := Path{
		StartActor:  start,
		EndActor:    end,
		Connections: make([]Connection, 0),
	}
	if startID == endID {
		result.addImageURLs()
		return result, nil
	}

	parents := make(map[int]Connection)
	visited := map[int]bool{startID: true}
	frontier := []int{startID}
	for len(frontier) > 0 {
		nextFrontier := make([]int, 0)
		found := false
		err := f.visitNeighbors(ctx, frontier, func(connection Connection) bool {
			if visited[connection.ToActor.ID] {
				return false
			}
			visited[connection.ToActor.ID] = true
			parents[connection.ToActor.ID] = connection
			if connection.ToActor.ID == endID {
				found = true
				return true
			}
			nextFrontier = append(nextFrontier, connection.ToActor.ID)
			return false
		})
		if err != nil {
			return Path{}, err
		}
		if found {
			result.Connections = reconstruct(parents, startID, endID)
			result.MovieHops = len(result.Connections)
			result.addImageURLs()
			return result, nil
		}
		frontier = nextFrontier
	}

	return Path{}, ErrNoPath
}

// Image URLs are derived from TMDB paths so the stored paths remain size-independent.
func (p *Path) addImageURLs() {
	setActorImage := func(actor *Actor) {
		actor.ProfileURL = tmdbImageURL("w185", actor.ProfilePath)
	}
	setActorImage(&p.StartActor)
	setActorImage(&p.EndActor)
	for i := range p.Connections {
		connection := &p.Connections[i]
		setActorImage(&connection.FromActor)
		setActorImage(&connection.ToActor)
		connection.Movie.PosterURL = tmdbImageURL("w500", connection.Movie.PosterPath)
	}
}

func tmdbImageURL(size, path string) string {
	if path == "" {
		return ""
	}
	return "https://image.tmdb.org/t/p/" + size + "/" + strings.TrimPrefix(path, "/")
}

func (f *Finder) getActor(ctx context.Context, id int) (Actor, error) {
	var actor Actor
	err := f.db.QueryRowContext(ctx, `
		SELECT tmdb_id, name, COALESCE(profile_path, '')
		FROM actors
		WHERE tmdb_id = $1`, id).Scan(&actor.ID, &actor.Name, &actor.ProfilePath)
	if errors.Is(err, sql.ErrNoRows) {
		return Actor{}, &ActorNotFoundError{ID: id}
	}
	if err != nil {
		return Actor{}, fmt.Errorf("load actor %d: %w", id, err)
	}
	return actor, nil
}

func (f *Finder) visitNeighbors(ctx context.Context, actorIDs []int, visit func(Connection) bool) error {
	for offset := 0; offset < len(actorIDs); offset += frontierChunkSize {
		end := offset + frontierChunkSize
		if end > len(actorIDs) {
			end = len(actorIDs)
		}
		chunk := actorIDs[offset:end]

		placeholders := make([]string, len(chunk))
		args := make([]any, len(chunk))
		for i, actorID := range chunk {
			placeholders[i] = fmt.Sprintf("$%d", i+1)
			args[i] = actorID
		}
		query := fmt.Sprintf(`
			SELECT source_actor.tmdb_id, source_actor.name, COALESCE(source_actor.profile_path, ''),
			       target_actor.tmdb_id, target_actor.name, COALESCE(target_actor.profile_path, ''),
			       m.tmdb_id, m.title, COALESCE(m.release_date::text, ''), COALESCE(m.poster_path, ''),
			       COALESCE(source.character_name, ''), COALESCE(target.character_name, '')
			FROM movie_cast source
			JOIN movie_cast target ON target.movie_id = source.movie_id
			JOIN movies m ON m.tmdb_id = source.movie_id
			JOIN actors source_actor ON source_actor.tmdb_id = source.actor_id
			JOIN actors target_actor ON target_actor.tmdb_id = target.actor_id
			WHERE source.actor_id IN (%s)
			  AND target.actor_id <> source.actor_id
			  AND COALESCE(source.character_name, '') NOT ILIKE '%%(archive footage)%%'
			  AND COALESCE(target.character_name, '') NOT ILIKE '%%(archive footage)%%'
			ORDER BY source.actor_id, m.popularity DESC NULLS LAST, m.tmdb_id, target.actor_id`,
			strings.Join(placeholders, ","),
		)

		rows, err := f.db.QueryContext(ctx, query, args...)
		if err != nil {
			return fmt.Errorf("load neighboring actors: %w", err)
		}

		stopped := false
		for rows.Next() {
			var connection Connection
			if err := rows.Scan(
				&connection.FromActor.ID, &connection.FromActor.Name, &connection.FromActor.ProfilePath,
				&connection.ToActor.ID, &connection.ToActor.Name, &connection.ToActor.ProfilePath,
				&connection.Movie.ID, &connection.Movie.Title, &connection.Movie.ReleaseDate, &connection.Movie.PosterPath,
				&connection.FromCharacterName, &connection.ToCharacterName,
			); err != nil {
				rows.Close()
				return fmt.Errorf("scan neighboring actors: %w", err)
			}
			if f.exclude != nil && (f.exclude(strings.TrimSpace(connection.FromCharacterName)) || f.exclude(strings.TrimSpace(connection.ToCharacterName))) {
				continue
			}
			if visit(connection) {
				stopped = true
				break
			}
		}
		rowErr := rows.Err()
		closeErr := rows.Close()
		if rowErr != nil {
			return fmt.Errorf("iterate neighboring actors: %w", rowErr)
		}
		if closeErr != nil {
			return fmt.Errorf("close neighboring actor rows: %w", closeErr)
		}
		if stopped {
			return nil
		}
	}
	return nil
}

func reconstruct(parents map[int]Connection, startID, endID int) []Connection {
	reversed := make([]Connection, 0)
	for currentID := endID; currentID != startID; {
		connection := parents[currentID]
		reversed = append(reversed, connection)
		currentID = connection.FromActor.ID
	}

	path := make([]Connection, len(reversed))
	for i := range reversed {
		path[len(reversed)-1-i] = reversed[i]
	}
	return path
}
