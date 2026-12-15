-- 061_project_attachments_private_access.sql
--
-- Remove anonymous access to project attachment metadata.
-- Authorized application handlers use the server-side service role
-- and enforce project/reviewer authorization before signing downloads.
-- Existing attachment records and Storage objects are preserved.

DROP POLICY IF EXISTS "Public can view project attachments"
ON public.project_attachments;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'anon'
  ) THEN
    EXECUTE 'REVOKE SELECT ON TABLE public.project_attachments FROM anon';
  END IF;
END;
$$;