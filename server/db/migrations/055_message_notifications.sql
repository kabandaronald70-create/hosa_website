-- Migration 055: Link private-message notifications to their messages.
-- Apply after 054_member_interactions_and_messaging.sql.

ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS message_id UUID
    REFERENCES public.member_messages(id)
    ON DELETE CASCADE;

-- Preserve every notification type used by the application.
-- Audit-log action names are intentionally not included.
ALTER TABLE public.notifications
    DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_type_check
    CHECK (type IN (
        'story.approved',
        'story.rejected',
        'opportunity.approved',
        'opportunity.rejected',
        'mentorship.accepted',
        'mentorship.declined',
        'membership.verified',
        'finance.expense_pending',
        'finance.expense_rejected',
        'finance.expense_paid',
        'finance.expense_stage_approved',
        'finance.expense_payment_required',
        'finance.expense_rejected_overturned',
        'project.approval_required',
        'project.proposal_rejected',
        'project.proposal_approved',
        'message.received'
    ));

-- Each message can generate at most one notification.
CREATE UNIQUE INDEX IF NOT EXISTS notifications_message_unique
    ON public.notifications (message_id)
    WHERE message_id IS NOT NULL;

-- Efficiently retrieve unread notifications for a member.
CREATE INDEX IF NOT EXISTS notifications_message_unread_idx
    ON public.notifications (user_id, message_id)
    WHERE type = 'message.received' AND read_at IS NULL;
