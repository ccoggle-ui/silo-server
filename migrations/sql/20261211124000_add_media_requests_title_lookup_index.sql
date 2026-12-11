-- +goose NO TRANSACTION
-- +goose Up
-- A title page looks up the requests for its title by provider id
-- (Repository.ListRequestsByProviderIDs): by (media_type, tmdb_id), or by
-- tvdb_id, or by lower(imdb_id), always for provider 'tmdb' rows whose outcome
-- is not declined or cancelled. These partial indexes match that predicate so
-- the planner can use them instead of scanning media_requests. No index on
-- media_requests tvdb_id or lower(imdb_id) exists yet.
DROP INDEX CONCURRENTLY IF EXISTS public.idx_media_requests_title_lookup_tmdb;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_media_requests_title_lookup_tvdb;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_media_requests_title_lookup_imdb;

CREATE INDEX CONCURRENTLY idx_media_requests_title_lookup_tmdb
    ON public.media_requests (media_type, tmdb_id)
    WHERE provider = 'tmdb' AND outcome NOT IN ('declined', 'cancelled');

CREATE INDEX CONCURRENTLY idx_media_requests_title_lookup_tvdb
    ON public.media_requests (tvdb_id)
    WHERE tvdb_id IS NOT NULL AND outcome NOT IN ('declined', 'cancelled');

CREATE INDEX CONCURRENTLY idx_media_requests_title_lookup_imdb
    ON public.media_requests (lower(imdb_id))
    WHERE imdb_id <> '' AND outcome NOT IN ('declined', 'cancelled');

-- +goose Down
DROP INDEX CONCURRENTLY IF EXISTS public.idx_media_requests_title_lookup_tmdb;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_media_requests_title_lookup_tvdb;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_media_requests_title_lookup_imdb;
