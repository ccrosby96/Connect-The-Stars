# Connect the Stars

A movie-only actor connection game. Find a path between two actors by alternating between actors and feature films, with shortest paths calculated from the imported movie credits.

## Requirements

- Go 1.25 or newer
- Node.js 20 or newer
- PostgreSQL 18 (local development)

## Database

Start the local PostgreSQL service and create/apply the project schema:

```sh
brew services start postgresql@18
createdb connect_the_stars
psql -d connect_the_stars -f db/schema.sql
```

The schema creates `movies`, `actors`, `movie_cast`, and `movie_import_queue`.

## Run locally

Copy `.env.example` to `.env`, then add either your TMDB API Read Access Token or your v3 API key to that local file. `.env` is gitignored. The Go API does not auto-load dotenv files, so source it before starting the server:

```sh
cp .env.example .env
# Edit .env and set one TMDB credential locally.
set -a
source .env
set +a
go run ./cmd/server/main.go
```

Keep the credential server-side and out of Postman and frontend variables. The Go API binds to `127.0.0.1` for local development. Run the explicit `main.go` entry point; `cmd/server/test-main.go` is a separate local scratch file.

The API exposes:

- `GET /api/health` — checks the database connection.
- `GET /api/movies/search?q=...` — searches TMDB without writing to the database.
- `POST /api/admin/movies/{tmdbID}/import` — fetches a movie and credits, then transactionally upserts the movie, its cast actors, and cast links.
- `GET /api/movies/{tmdbID}` — reads the imported movie and cast from Postgres.
- `GET /api/actors/search?q=...` — searches actors already present in imported credits.
- `GET /shortest-path?from={actorID}&to={actorID}` — returns one shortest alternating actor/movie path within imported data. The same handler is available at `/api/shortest-path` and `/api/paths/shortest`. IDs are TMDB actor IDs.

The response includes `start_actor`, `end_actor`, `movie_hops`, and `connections`. Each connection contains `from_actor`, `movie`, and `to_actor`. The `from_character_name` and `to_character_name` fields identify each actor's role in that movie and are omitted when no character name is stored. Invalid IDs return 400. Missing actors or disconnected actors return 404. Search times out after 15 seconds.

Actors also include a `profile_url` (TMDB `w185`) and movies a `poster_url` (TMDB `w500`) when an image path is available. The original `profile_path` and `poster_path` fields remain available for other sizes. URLs are generated in the response and are not stored in Postgres.

For example, after the server is running:

```sh
curl "http://127.0.0.1:8080/api/movies/search?q=Avengers%3A%20Infinity%20War"
curl -X POST "http://127.0.0.1:8080/api/admin/movies/299536/import"
curl "http://127.0.0.1:8080/api/movies/299536"
curl "http://127.0.0.1:8080/shortest-path?from=3223&to=91606"
```

The import route is intended for local development; add authentication before exposing it on a network.

## Bulk movie import

The importer discovers US-origin movies by primary release date, adds their TMDB IDs to `movie_import_queue`, then fetches each movie with its credits and upserts it into Postgres. It uses one worker and a shared request limiter for discovery and detail calls. The default is 3 TMDB requests per second (configurable up to 10), with backoff for rate limits and transient failures. Queue entries make runs resumable; already queued IDs are not duplicated.

Source `.env` in the shell, then run a small pilot first:

```sh
set -a
source .env
set +a
go run ./cmd/importer -from-year 2020 -to-year 2020 -max-movies 25
```

Useful options:

- `-from-year` and `-to-year` choose the inclusive date range (defaults to the last 100 years through the current year).
- `-rps` sets the request rate (default `3`, maximum `10`).
- `-max-movies` limits newly queued IDs and detail imports for that run; `0` means unlimited.
- `-discover-only` only queues IDs, without fetching details.
- `-skip-discovery` processes the existing queue without requesting discover pages.

For example, to discover and queue a bounded batch without importing details, use `-discover-only -max-movies 100`. To resume imports already queued, use `-skip-discovery`. Discovery recursively narrows any date range that reaches TMDB's 500-page limit; if even one day exceeds that limit, it stops with an error instead of silently skipping pages.

To try these requests in Postman, import `postman/Connect-the-Stars.postman_collection.json`. Run Health, Search, Import, and Get to check ingestion. Actor search and shortest path use Robert Downey Jr. and Tom Hiddleston from the sample movie. The collection contains no TMDB credential.

In another terminal, start the React app:

```sh
cd web
npm install
npm run dev
```

Open the Vite URL printed in the terminal. The frontend proxies `/api` requests to `http://127.0.0.1:8080`.

Movie and cast records are populated when a movie is imported. Path search uses breadth-first search and reports the shortest route in the movies currently imported. Import more titles to expand the graph.

## Live gameplay API

These stateless routes use TMDB for live data and PostgreSQL for spelling suggestions. They never import data.

| Route | Input |
| --- | --- |
| GET /api/game/paths/shortest?from=31&to=500 | Shortest imported route using gameplay role exclusions |
| GET /api/game/actors/search?q=Mar | Person suggestions for setup |
| GET /api/game/search?q=Mar | People and movies in TMDB order, excluding TV |
| POST /api/game/moves/movie | `{"movieId":568,"actorIds":[31,500]}` |
| POST /api/game/moves/actor | `{"actorId":31,"movieIds":[568]}` |

Search accepts 2–120 characters and returns up to six nodes in `results`.
Actor nodes have id, type (actor), name and optional profilePath. Movie nodes have
id, type (movie), title and optional releaseDate and posterPath. Use type and ID
together for identity. Search tries TMDB first. If no usable suggestions remain and the query has at least three characters, PostgreSQL searches imported names (plus non-adult titles in gameplay). Matches use a transaction-local pg_trgm threshold of 0.4 and rank by similarity, then popularity. TMDB errors are not treated as empty results. Move validation always uses TMDB.

Send all opposite-type board IDs in the JSON body (64 KiB maximum).
A successful lookup returns the candidate node and every matching cast edge, e.g.

```json
{"node":{"type":"actor","id":31,"name":"Tom Hanks"},"connections":[{"actorId":31,"movieId":568,"character":"Jim Lovell"}]}
```

Repeated roles for a pair share one edge. Character labels are joined with " / ".
Voice roles count. Archive footage and self appearances are excluded by character
text heuristics. An empty connections array means no match. Only apply a move
with at least one connection. The client owns board state and duplicate checks.
Invalid input returns 400, missing TMDB resources 404, upstream failures 502,
and missing server credentials 503. Errors are not missed guesses.

### Fuzzy search setup

Fresh installs via psql include the indexes automatically. For existing databases run
`psql -v ON_ERROR_STOP=1 -d connect_the_stars -f db/fuzzy_search.sql` outside a transaction.
This requires permission to install pg_trgm and builds the indexes concurrently.
Set TEST_DATABASE_URL to a database with pg_trgm to run the temporary-table integration test with `go test ./internal/api -count=1`.
