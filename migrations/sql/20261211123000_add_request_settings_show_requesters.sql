-- +goose Up
-- +goose StatementBegin
-- Whether a library title's page shows non-admin viewers which profiles
-- requested or followed the title. Off by default so requester identity stays
-- private until an administrator opts in.
ALTER TABLE public.request_settings
    ADD COLUMN IF NOT EXISTS show_requesters boolean NOT NULL DEFAULT false;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE public.request_settings DROP COLUMN IF EXISTS show_requesters;
-- +goose StatementEnd
