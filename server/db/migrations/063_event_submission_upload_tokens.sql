-- 063_event_submission_upload_tokens.sql
--
-- One-time authorization tokens for browser-direct event submission uploads.
-- Tokens are issued and consumed by the backend only.

CREATE TABLE IF NOT EXISTS public.event_submission_upload_tokens (
  nonce UUID PRIMARY KEY,
  submission_id UUID NOT NULL
    REFERENCES public.event_submissions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL
    REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT event_submission_upload_tokens_expiry_check
    CHECK (expires_at > created_at),

  CONSTRAINT event_submission_upload_tokens_consumption_check
    CHECK (consumed_at IS NULL OR consumed_at >= created_at)
);

CREATE INDEX IF NOT EXISTS event_submission_upload_tokens_expiry_idx
  ON public.event_submission_upload_tokens (expires_at);

CREATE INDEX IF NOT EXISTS event_submission_upload_tokens_submission_idx
  ON public.event_submission_upload_tokens (submission_id);

-- Upload tokens must never be accessible through Supabase client roles.
ALTER TABLE public.event_submission_upload_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.event_submission_upload_tokens FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.event_submission_upload_tokens FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.event_submission_upload_tokens FROM authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE public.event_submission_upload_tokens FROM service_role;
  END IF;
END
$$;
