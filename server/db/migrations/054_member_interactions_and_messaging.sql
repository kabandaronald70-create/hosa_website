-- Migration 054: Member interactions and private messaging.
-- All interaction records belong to registered HOSA user accounts.

CREATE TABLE IF NOT EXISTS public.member_likes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    liker_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    liked_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT member_likes_no_self CHECK (liker_user_id <> liked_user_id),
    CONSTRAINT member_likes_unique_pair UNIQUE (liker_user_id, liked_user_id)
);

CREATE INDEX IF NOT EXISTS idx_member_likes_liked_user
    ON public.member_likes (liked_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.member_follows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    follower_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    followed_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT member_follows_no_self CHECK (follower_user_id <> followed_user_id),
    CONSTRAINT member_follows_unique_pair UNIQUE (follower_user_id, followed_user_id)
);

CREATE INDEX IF NOT EXISTS idx_member_follows_followed_user
    ON public.member_follows (followed_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.member_profile_views (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    viewer_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    viewed_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    viewed_on DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT member_profile_views_no_self CHECK (viewer_user_id <> viewed_user_id),
    CONSTRAINT member_profile_views_daily_unique
        UNIQUE (viewer_user_id, viewed_user_id, viewed_on)
);

CREATE INDEX IF NOT EXISTS idx_member_profile_views_viewed_user
    ON public.member_profile_views (viewed_user_id, viewed_on DESC);

-- One private conversation per unordered pair of members.
-- The UUID ordering gives the pair a canonical representation.
CREATE TABLE IF NOT EXISTS public.member_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    participant_one_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    participant_two_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_message_at TIMESTAMPTZ,

    CONSTRAINT member_conversations_distinct_participants
        CHECK (participant_one_id <> participant_two_id),
    CONSTRAINT member_conversations_canonical_pair
        CHECK (participant_one_id < participant_two_id),
    CONSTRAINT member_conversations_unique_pair
        UNIQUE (participant_one_id, participant_two_id)
);

CREATE INDEX IF NOT EXISTS idx_member_conversations_participant_one
    ON public.member_conversations (participant_one_id, last_message_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_member_conversations_participant_two
    ON public.member_conversations (participant_two_id, last_message_at DESC NULLS LAST);

CREATE TABLE IF NOT EXISTS public.member_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL
        REFERENCES public.member_conversations(id) ON DELETE CASCADE,
    sender_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at TIMESTAMPTZ,

    CONSTRAINT member_messages_body_length
        CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000)
);

CREATE INDEX IF NOT EXISTS idx_member_messages_conversation
    ON public.member_messages (conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_member_messages_unread
    ON public.member_messages (conversation_id, created_at)
    WHERE read_at IS NULL;



-- Enforce conversation membership at database level.
CREATE OR REPLACE FUNCTION public.ensure_member_message_sender_is_participant()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM public.member_conversations mc
         WHERE mc.id = NEW.conversation_id
           AND NEW.sender_user_id IN (
               mc.participant_one_id,
               mc.participant_two_id
           )
    ) THEN
        RAISE EXCEPTION 'Message sender must belong to the conversation.'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER member_messages_sender_participant_check
    BEFORE INSERT OR UPDATE OF conversation_id, sender_user_id
    ON public.member_messages
    FOR EACH ROW
    EXECUTE FUNCTION public.ensure_member_message_sender_is_participant();