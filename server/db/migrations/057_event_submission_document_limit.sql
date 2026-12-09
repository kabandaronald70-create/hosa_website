-- Migration 057: Limit each event submission to three supporting documents.
-- The poster remains separate and is limited to one by migration 056.

-- Prevent concurrent inserts while validating existing document counts.
LOCK TABLE public.event_submission_documents IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM public.event_submission_documents
         WHERE document_type = 'supporting_document'
         GROUP BY submission_id
        HAVING COUNT(*) > 3
    ) THEN
        RAISE EXCEPTION
            'Cannot apply migration: an event submission already has more than three supporting documents.';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_event_submission_document_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    supporting_document_count INTEGER;
    existing_document_id UUID;
BEGIN
    IF NEW.document_type <> 'supporting_document' THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        existing_document_id := OLD.id;
    END IF;

    -- Serialize count checks for this submission, including concurrent uploads.
    PERFORM 1
      FROM public.event_submissions
     WHERE id = NEW.submission_id
     FOR UPDATE;

    SELECT COUNT(*)::INTEGER
      INTO supporting_document_count
      FROM public.event_submission_documents
     WHERE submission_id = NEW.submission_id
       AND document_type = 'supporting_document'
       AND id IS DISTINCT FROM existing_document_id;

    IF supporting_document_count >= 3 THEN
        RAISE EXCEPTION
            'A submission may have no more than three supporting documents.'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'event_submission_supporting_document_limit';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER event_submission_supporting_document_limit
    BEFORE INSERT OR UPDATE ON public.event_submission_documents
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_event_submission_document_limit();