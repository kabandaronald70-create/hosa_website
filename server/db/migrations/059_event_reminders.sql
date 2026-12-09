-- -------------------------------------------------------------------
-- 059. Automated event reminder delivery
-- -------------------------------------------------------------------
-- Tracks email reminders for members with Going RSVPs.
-- Each event/member/reminder combination can be delivered only once.
-- Delivery is handled by a separate scheduled worker.
-- -------------------------------------------------------------------

CREATE TABLE public.event_reminder_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    event_id UUID NOT NULL
        REFERENCES public.events(id) ON DELETE CASCADE,

    user_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,

    reminder_type TEXT NOT NULL
        CHECK (reminder_type IN ('24_hour', '1_hour')),

    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (
            status IN (
                'pending',
                'processing',
                'sent',
                'failed',
                'cancelled',
                'delivery_unknown'
            )
        ),

    scheduled_for TIMESTAMPTZ NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_at TIMESTAMPTZ,
    provider_message_id TEXT,
    last_error TEXT,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT event_reminder_unique_delivery
        UNIQUE (event_id, user_id, reminder_type)
);

CREATE INDEX idx_event_reminder_due
    ON public.event_reminder_deliveries (
        status,
        next_attempt_at,
        scheduled_for
    )
    WHERE status IN ('pending', 'processing');

CREATE INDEX idx_event_reminder_event
    ON public.event_reminder_deliveries (event_id);

CREATE INDEX idx_event_reminder_user
    ON public.event_reminder_deliveries (user_id);

CREATE TRIGGER event_reminder_deliveries_set_updated_at
    BEFORE UPDATE ON public.event_reminder_deliveries
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();