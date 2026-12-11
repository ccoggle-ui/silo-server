-- +goose Up
-- A follow whose fulfilled notification has gone out is kept as history
-- (who followed the request, and when it was told) instead of being
-- deleted, so a title page can later list who requested it. NULL means
-- the follow is still live: every live read, move and removal filters on
-- notified_at IS NULL, so notified rows are invisible to existing
-- behaviour. The plain media_request_follows_request_idx already covers
-- history lookups by request; this partial index keeps the live path on
-- the live rows only as history accumulates.
ALTER TABLE public.media_request_follows ADD COLUMN IF NOT EXISTS notified_at timestamptz NULL;
CREATE INDEX IF NOT EXISTS media_request_follows_live_request_idx
    ON public.media_request_follows (request_id)
    WHERE notified_at IS NULL;

-- +goose Down
DROP INDEX IF EXISTS public.media_request_follows_live_request_idx;
ALTER TABLE public.media_request_follows DROP COLUMN IF EXISTS notified_at;
