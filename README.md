# Connect the Stars

A movie-only actor connection game. Find a path between two actors by alternating between actors and feature films, with shortest-path search planned for the backend.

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
go run ./cmd/server
```

Keep the credential server-side and out of Postman and frontend variables. The Go API binds to `127.0.0.1` for local development.

The API exposes:

- `GET /api/health` — checks the database connection.
- `GET /api/movies/search?q=...` — searches TMDB without writing to the database.
- `POST /api/admin/movies/{tmdbID}/import` — fetches a movie and credits, then transactionally upserts the movie, its cast actors, and cast links.
- `GET /api/movies/{tmdbID}` — reads the imported movie and cast from Postgres.

For example, after the server is running:

```sh
curl "http://127.0.0.1:8080/api/movies/search?q=Avengers%3A%20Infinity%20War"
curl -X POST "http://127.0.0.1:8080/api/admin/movies/299536/import"
curl "http://127.0.0.1:8080/api/movies/299536"
```

The import route is intended for local development; add authentication before exposing it on a network.

To try these requests in Postman, import `postman/Connect-the-Stars.postman_collection.json`. Run Health, then Search, Import, and Get. The collection uses a sample movie ID and contains no TMDB credential.

In another terminal, start the React app:

```sh
cd web
npm install
npm run dev
```

Open the Vite URL printed in the terminal. The frontend proxies `/api` requests to `http://127.0.0.1:8080`.

Movie and cast records are populated when a movie is imported. Actor search and shortest-path lookup are planned next.
