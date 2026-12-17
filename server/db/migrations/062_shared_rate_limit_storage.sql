-- 062_shared_rate_limit_storage.sql
--
-- Shared PostgreSQL storage for express-rate-limit.
-- Counters are isolated by limiter namespace and expire automatically
-- when the next request arrives after the configured window.

CREATE TABLE IF NOT EXISTS public.rate_limit_counters (
  limiter_key TEXT PRIMARY KEY,
  total_hits INTEGER NOT NULL DEFAULT 0
    CHECK (total_hits >= 0),
  reset_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rate_limit_counters_reset_at_idx
  ON public.rate_limit_counters (reset_at);

-- Rate-limit counters are accessed only by the backend.
ALTER TABLE public.rate_limit_counters ENABLE ROW LEVEL SECURITY;

-- PUBLIC exists in every PostgreSQL installation.
REVOKE ALL ON TABLE public.rate_limit_counters FROM PUBLIC;

-- Supabase-specific roles may not exist in local PostgreSQL.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.rate_limit_counters FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.rate_limit_counters FROM authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE public.rate_limit_counters FROM service_role;
  END IF;
END
$$;
