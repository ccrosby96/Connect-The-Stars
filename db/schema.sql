CREATE TABLE IF NOT EXISTS movies (
    tmdb_id           INTEGER PRIMARY KEY,
    title             TEXT NOT NULL,
    original_title    TEXT,
    release_date      DATE,
    original_language TEXT,
    overview          TEXT,
    poster_path       TEXT,
    popularity        NUMERIC(10, 3),
    is_adult          BOOLEAN NOT NULL DEFAULT FALSE,
    last_synced_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS actors (
    tmdb_id              INTEGER PRIMARY KEY,
    name                 TEXT NOT NULL,
    original_name        TEXT,
    profile_path         TEXT,
    known_for_department TEXT,
    popularity           NUMERIC(10, 3),
    last_synced_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One graph edge per actor/movie pair. If an actor has multiple roles in a
-- movie, the importer should keep the lowest cast_order for this edge.
CREATE TABLE IF NOT EXISTS movie_cast (
    movie_id       INTEGER NOT NULL REFERENCES movies(tmdb_id) ON DELETE CASCADE,
    actor_id       INTEGER NOT NULL REFERENCES actors(tmdb_id) ON DELETE CASCADE,
    cast_order     INTEGER,
    character_name TEXT,
    PRIMARY KEY (movie_id, actor_id)
);

CREATE INDEX IF NOT EXISTS movie_cast_by_actor
    ON movie_cast (actor_id, movie_id);

CREATE INDEX IF NOT EXISTS movies_by_title
    ON movies (title);

CREATE INDEX IF NOT EXISTS actors_by_name
    ON actors (name);

CREATE TABLE IF NOT EXISTS movie_import_queue (
    movie_id        INTEGER PRIMARY KEY,
    status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'imported', 'unavailable', 'failed')),
    attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_error      TEXT,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS movie_import_queue_pending
    ON movie_import_queue (next_attempt_at, movie_id)
    WHERE status IN ('pending', 'failed');

\ir fuzzy_search.sql
