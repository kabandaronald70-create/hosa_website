-- -------------------------------------------------------------------
-- 058. Event attendance management
-- -------------------------------------------------------------------
-- Attendance is recorded for members with a Going RSVP.
-- An attendee without a row in this table is considered Not marked.
-- Attendance history is retained if an RSVP is later changed.
-- -------------------------------------------------------------------

CREATE TABLE public.event_attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    event_id UUID NOT NULL
        REFERENCES public.events(id) ON DELETE CASCADE,

    user_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,

    status TEXT NOT NULL
        CHECK (status IN ('present', 'absent', 'late')),

    marked_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,

    marked_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT event_attendance_unique_attendee
        UNIQUE (event_id, user_id)
);

CREATE INDEX idx_event_attendance_event
    ON public.event_attendance (event_id);

CREATE INDEX idx_event_attendance_user
    ON public.event_attendance (user_id);

CREATE TRIGGER event_attendance_set_updated_at
    BEFORE UPDATE ON public.event_attendance
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();