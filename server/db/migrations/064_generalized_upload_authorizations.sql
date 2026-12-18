-- 064_generalized_upload_authorizations.sql
--
-- Server-managed, one-time authorizations for browser-direct Supabase uploads.
-- The backend alone may create and consume these records.
--
-- Feature-specific controllers remain responsible for resource-level
-- authorization and for attaching verified files to their database records.

CREATE TABLE IF NOT EXISTS public.upload_authorizations (
  nonce UUID PRIMARY KEY,

  user_id UUID NOT NULL
    REFERENCES public.users(id) ON DELETE CASCADE,

  feature_key TEXT NOT NULL,

  resource_type TEXT,
  resource_id UUID,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,

  bucket_id TEXT NOT NULL,
  storage_path TEXT NOT NULL,

  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL,

  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT upload_authorizations_feature_check
    CHECK (
      feature_key IN (
        'avatar',
        'business_logo',
        'document',
        'project_image',
        'project_attachment',
        'contribution_proof',
        'regional_report'
      )
    ),

  CONSTRAINT upload_authorizations_resource_type_check
    CHECK (
      resource_type IS NULL
      OR resource_type IN (
        'business',
        'project',
        'contribution',
        'document',
        'regional_report',
        'profile'
      )
    ),

  CONSTRAINT upload_authorizations_feature_resource_check
    CHECK (
      (feature_key = 'avatar' AND resource_type = 'profile')
      OR (feature_key = 'business_logo' AND resource_type = 'business')
      OR (feature_key = 'document' AND resource_type = 'document')
      OR (feature_key = 'project_image' AND resource_type = 'project')
      OR (feature_key = 'project_attachment' AND resource_type = 'project')
      OR (feature_key = 'contribution_proof' AND resource_type = 'contribution')
      OR (feature_key = 'regional_report' AND resource_type = 'regional_report')
    ),

  CONSTRAINT upload_authorizations_context_check
    CHECK (jsonb_typeof(context) = 'object'),

  CONSTRAINT upload_authorizations_bucket_check
    CHECK (length(btrim(bucket_id)) BETWEEN 1 AND 100),

  CONSTRAINT upload_authorizations_path_check
    CHECK (
      length(btrim(storage_path)) BETWEEN 1 AND 1024
      AND position(chr(92) in storage_path) = 0
      AND storage_path !~ '(^/|(^|/)\.\.?(/|$))'
    ),

  CONSTRAINT upload_authorizations_original_name_check
    CHECK (
      length(btrim(original_name)) BETWEEN 1 AND 255
    ),

  CONSTRAINT upload_authorizations_mime_type_check
    CHECK (
      length(btrim(mime_type)) BETWEEN 1 AND 150
    ),

  CONSTRAINT upload_authorizations_file_size_check
    CHECK (
      file_size_bytes > 0
      AND file_size_bytes <= 10485760
    ),

  CONSTRAINT upload_authorizations_expiry_check
    CHECK (
      expires_at > created_at
      AND expires_at <= created_at + INTERVAL '15 minutes'
    ),

  CONSTRAINT upload_authorizations_consumption_check
    CHECK (
      consumed_at IS NULL
      OR consumed_at >= created_at
    ),

  CONSTRAINT upload_authorizations_storage_object_unique
    UNIQUE (bucket_id, storage_path)
);

CREATE INDEX IF NOT EXISTS upload_authorizations_user_expiry_idx
  ON public.upload_authorizations (user_id, expires_at);

CREATE INDEX IF NOT EXISTS upload_authorizations_expiry_idx
  ON public.upload_authorizations (expires_at)
  WHERE consumed_at IS NULL;

-- Upload authorization records must only be accessed by the backend database
-- connection. Supabase client roles must not read or modify these records.

ALTER TABLE public.upload_authorizations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.upload_authorizations FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.upload_authorizations FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.upload_authorizations FROM authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE public.upload_authorizations FROM service_role;
  END IF;
END;
$$;
