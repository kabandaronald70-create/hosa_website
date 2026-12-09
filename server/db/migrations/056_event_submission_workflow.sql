-- Migration 056: Member event submission and approval workflow.
-- Existing events and RSVP records are preserved.

-- 1. Member event submissions.
CREATE TABLE public.event_submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    submitted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,

    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
    description TEXT NOT NULL DEFAULT ''
        CHECK (char_length(description) <= 5000),

    venue TEXT,
    district TEXT,

    latitude NUMERIC(9,6),
    longitude NUMERIC(9,6),

    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ,

    timezone TEXT NOT NULL DEFAULT 'Africa/Kampala',
    registration_deadline TIMESTAMPTZ,
    capacity INTEGER,

    publisher_type TEXT NOT NULL
        CHECK (publisher_type IN ('person', 'organisation', 'group')),
    publisher_name TEXT NOT NULL
        CHECK (char_length(btrim(publisher_name)) BETWEEN 1 AND 200),

    contact_phone TEXT NOT NULL
        CHECK (char_length(btrim(contact_phone)) BETWEEN 5 AND 40),
    contact_email TEXT,

    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN (
            'draft',
            'submitted',
            'under_review',
            'changes_requested',
            'resubmitted',
            'approved',
            'published',
            'archived',
            'rejected'
        )),

    reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    rejection_reason TEXT,

    approved_event_id UUID UNIQUE
        REFERENCES public.events(id) ON DELETE RESTRICT,

    submitted_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT event_submissions_valid_dates
        CHECK (ends_at IS NULL OR ends_at > starts_at),

    CONSTRAINT event_submissions_valid_deadline
        CHECK (
            registration_deadline IS NULL
            OR registration_deadline <= starts_at
        ),

    CONSTRAINT event_submissions_valid_capacity
        CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 100000),

    CONSTRAINT event_submissions_valid_latitude
        CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),

    CONSTRAINT event_submissions_valid_longitude
        CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),

    CONSTRAINT event_submissions_coordinates_pair
        CHECK (
            (latitude IS NULL AND longitude IS NULL)
            OR (latitude IS NOT NULL AND longitude IS NOT NULL)
        ),

    CONSTRAINT event_submissions_rejection_reason
        CHECK (
            status <> 'rejected'
            OR (
                rejection_reason IS NOT NULL
                AND char_length(btrim(rejection_reason)) > 0
            )
        ),

    CONSTRAINT event_submissions_approved_event_required
        CHECK (
            status NOT IN ('approved', 'published')
            OR approved_event_id IS NOT NULL
        )
);

CREATE INDEX idx_event_submissions_submitter
    ON public.event_submissions (submitted_by, created_at DESC);

CREATE INDEX idx_event_submissions_review_queue
    ON public.event_submissions (status, submitted_at ASC);



CREATE TRIGGER event_submissions_set_updated_at
    BEFORE UPDATE ON public.event_submissions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- 2. Immutable event submission review history.
CREATE TABLE public.event_submission_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- Historical UUID; intentionally has no foreign key.
    submission_id UUID NOT NULL,

    -- Snapshot reference to the event associated with this review.
    -- Intentionally retained after event deletion.
    related_event_id UUID,

    -- Historical reviewer UUID; intentionally has no foreign key.
    reviewer_user_id UUID,

    reviewer_email TEXT,

    action TEXT NOT NULL
        CHECK (action IN (
            'submitted',
            'started_review',
            'changes_requested',
            'resubmitted',
            'approved',
            'rejected',
            'published',
            'archived'
        )),

    previous_status TEXT,
    new_status TEXT NOT NULL,

    comments TEXT
        CHECK (comments IS NULL OR char_length(comments) <= 3000),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_event_submission_reviews_history
    ON public.event_submission_reviews (submission_id, created_at ASC);

CREATE INDEX idx_event_submission_reviews_reviewer
    ON public.event_submission_reviews (reviewer_user_id, created_at DESC);



-- Review history is append-only.
CREATE OR REPLACE FUNCTION public.prevent_event_submission_review_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION
        'Event submission review history cannot be updated or deleted.';
END;
$$;

CREATE TRIGGER event_submission_reviews_immutable
    BEFORE UPDATE OR DELETE ON public.event_submission_reviews
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_event_submission_review_mutation();

-- 3. Private poster and supporting-document metadata.
CREATE TABLE public.event_submission_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    submission_id UUID NOT NULL
        REFERENCES public.event_submissions(id) ON DELETE CASCADE,

    uploaded_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,

    document_type TEXT NOT NULL
        CHECK (document_type IN ('poster', 'supporting_document')),

    original_filename TEXT NOT NULL
        CHECK (char_length(btrim(original_filename)) BETWEEN 1 AND 255),

    storage_path TEXT NOT NULL UNIQUE,

    mime_type TEXT NOT NULL,

    file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT event_submission_document_file_rules
        CHECK (
            (
                document_type = 'poster'
                AND mime_type IN ('image/jpeg', 'image/png', 'image/webp')
                AND file_size_bytes <= 2097152
            )
            OR
            (
                document_type = 'supporting_document'
                AND mime_type IN (
                    'application/pdf',
                    'application/msword',
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                )
                AND file_size_bytes <= 5242880
            )
        )
);

CREATE INDEX idx_event_submission_documents_submission
    ON public.event_submission_documents (submission_id, created_at ASC);

CREATE UNIQUE INDEX idx_event_submission_one_poster
    ON public.event_submission_documents (submission_id)
    WHERE document_type = 'poster';


-- 4. Extend the existing events table.
ALTER TABLE public.events
    ADD COLUMN poster_storage_path TEXT,
    ADD COLUMN publisher_type TEXT
        CHECK (
            publisher_type IS NULL
            OR publisher_type IN ('person', 'organisation', 'group')
        ),
    ADD COLUMN publisher_name TEXT,
    ADD COLUMN contact_phone TEXT,
    ADD COLUMN contact_email TEXT;
