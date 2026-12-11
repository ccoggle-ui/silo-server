-- +goose NO TRANSACTION
-- +goose Up
-- Match a profile's own requests by account and profile, newest first, as
-- the request-list query behind the Your Requests row filters by both and
-- orders by created_at and id (its keyset page key).
-- Remove an unusable remnant of an interrupted concurrent build before retry.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_index i ON i.indexrelid = c.oid
        WHERE n.nspname = 'public'
          AND c.relname = 'idx_media_requests_requester_created'
          AND NOT i.indisvalid
    ) THEN
        DROP INDEX public.idx_media_requests_requester_created;
    END IF;
END;
$$;
-- +goose StatementEnd

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_media_requests_requester_created
ON media_requests (requested_by_user_id, requested_by_profile_id, created_at DESC, id DESC);

-- +goose Down
DROP INDEX CONCURRENTLY IF EXISTS idx_media_requests_requester_created;
