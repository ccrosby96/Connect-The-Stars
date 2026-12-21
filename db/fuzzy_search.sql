-- Run outside a transaction so imports can continue during index builds.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX CONCURRENTLY IF NOT EXISTS actors_name_trgm ON actors USING gin (name gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS movies_title_trgm ON movies USING gin (title gin_trgm_ops) WHERE NOT is_adult;
