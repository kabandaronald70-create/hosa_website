import { query, withTransaction } from "../config/db.js";

const MESSAGE_MAX_LENGTH = 2000;
const MESSAGE_PAGE_SIZE = 50;

function httpError(message, status = 400, code = null) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

function normalizeId(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function normalizeMessage(value) {
  if (typeof value !== "string") {
    throw httpError("Message text is required.");
  }

  const body = value.trim();

  if (!body || [...body].length > MESSAGE_MAX_LENGTH) {
    throw httpError(`Messages must contain 1 to ${MESSAGE_MAX_LENGTH} characters.`);
  }

  return body;
}

function canonicalPair(firstId, secondId) {
  const first = normalizeId(firstId);
  const second = normalizeId(secondId);

  if (!first || !second || first === second) {
    throw httpError("You cannot interact with yourself.");
  }

  return first < second
    ? [first, second]
    : [second, first];
}

async function assertEligibleMember(db, userId) {
  const { rows } = await db.query(
    `SELECT u.id
       FROM public.users u
       JOIN public.member_profiles mp ON mp.user_id = u.id
      WHERE u.id = $1
        AND u.status = 'active'
        AND u.membership_approved_at IS NOT NULL
        AND mp.public_visibility = TRUE
      LIMIT 1`,
    [userId],
  );

  if (!rows[0]) {
    throw httpError("This member is not available for interactions.", 404, "MEMBER_UNAVAILABLE");
  }

  return rows[0];
}

async function assertConversationParticipant(db, conversationId, userId) {
  const { rows } = await db.query(
    `SELECT mc.id,
            CASE
              WHEN mc.participant_one_id = $2 THEN mc.participant_two_id
              ELSE mc.participant_one_id
            END AS other_user_id
       FROM public.member_conversations mc
      WHERE mc.id = $1
        AND $2 IN (mc.participant_one_id, mc.participant_two_id)
      LIMIT 1`,
    [conversationId, userId],
  );

  if (!rows[0]) {
    throw httpError("Conversation not found.", 404, "CONVERSATION_NOT_FOUND");
  }

  return rows[0];
}

// ------------------------------- Likes -------------------------------

export async function likeMember(likerId, likedId) {
  if (normalizeId(likerId) === normalizeId(likedId)) {
    throw httpError("You cannot like your own profile.");
  }

  return withTransaction(async (client) => {
    await assertEligibleMember(client, likerId);
    await assertEligibleMember(client, likedId);

    const { rows } = await client.query(
      `INSERT INTO public.member_likes (liker_user_id, liked_user_id)
       VALUES ($1, $2)
       ON CONFLICT (liker_user_id, liked_user_id) DO NOTHING
       RETURNING id, created_at`,
      [likerId, likedId],
    );

    return { liked: true, created: rows.length > 0 };
  });
}

export async function unlikeMember(likerId, likedId) {
  if (normalizeId(likerId) === normalizeId(likedId)) {
    throw httpError("You cannot unlike your own profile.");
  }

  return withTransaction(async (client) => {
    await assertEligibleMember(client, likerId);
    await assertEligibleMember(client, likedId);

    const { rowCount } = await client.query(
      `DELETE FROM public.member_likes
        WHERE liker_user_id = $1
          AND liked_user_id = $2`,
      [likerId, likedId],
    );

    return { liked: false, removed: rowCount > 0 };
  });
}

// ------------------------------- Follows -------------------------------

export async function followMember(followerId, followedId) {
  if (normalizeId(followerId) === normalizeId(followedId)) {
    throw httpError("You cannot follow yourself.");
  }

  return withTransaction(async (client) => {
    await assertEligibleMember(client, followerId);
    await assertEligibleMember(client, followedId);

    const { rows } = await client.query(
      `INSERT INTO public.member_follows (follower_user_id, followed_user_id)
       VALUES ($1, $2)
       ON CONFLICT (follower_user_id, followed_user_id) DO NOTHING
       RETURNING id, created_at`,
      [followerId, followedId],
    );

    return { following: true, created: rows.length > 0 };
  });
}

export async function unfollowMember(followerId, followedId) {
  if (normalizeId(followerId) === normalizeId(followedId)) {
    throw httpError("You cannot unfollow yourself.");
  }

  return withTransaction(async (client) => {
    await assertEligibleMember(client, followerId);
    await assertEligibleMember(client, followedId);

    const { rowCount } = await client.query(
      `DELETE FROM public.member_follows
        WHERE follower_user_id = $1
          AND followed_user_id = $2`,
      [followerId, followedId],
    );

    return { following: false, removed: rowCount > 0 };
  });
}

// ------------------------------- Profile views -------------------------------

export async function recordProfileView(viewerId, viewedId) {
  if (normalizeId(viewerId) === normalizeId(viewedId)) {
    return { recorded: false };
  }

  return withTransaction(async (client) => {
    await assertEligibleMember(client, viewerId);
    await assertEligibleMember(client, viewedId);

    const { rows } = await client.query(
      `INSERT INTO public.member_profile_views
         (viewer_user_id, viewed_user_id)
       VALUES ($1, $2)
       ON CONFLICT (viewer_user_id, viewed_user_id, viewed_on)
       DO NOTHING
       RETURNING id`,
      [viewerId, viewedId],
    );

    return { recorded: rows.length > 0 };
  });
}

// ------------------------------- Interaction summary -------------------------------

export async function getMemberInteractionSummary(memberId, viewerId = null) {
  await assertEligibleMember({ query }, memberId);

  const { rows } = await query(
    `SELECT
       (SELECT COUNT(*)::int
          FROM public.member_likes
         WHERE liked_user_id = $1) AS like_count,

       (SELECT COUNT(*)::int
          FROM public.member_follows
         WHERE followed_user_id = $1) AS follower_count,

       (SELECT COUNT(*)::int
          FROM public.member_follows
         WHERE follower_user_id = $1) AS following_count,

       (SELECT COUNT(*)::int
          FROM public.member_profile_views
         WHERE viewed_user_id = $1) AS profile_view_count,

       CASE WHEN $2::uuid IS NULL THEN FALSE ELSE EXISTS (
         SELECT 1 FROM public.member_likes
          WHERE liker_user_id = $2 AND liked_user_id = $1
       ) END AS viewer_liked,

       CASE WHEN $2::uuid IS NULL THEN FALSE ELSE EXISTS (
         SELECT 1 FROM public.member_follows
          WHERE follower_user_id = $2 AND followed_user_id = $1
       ) END AS viewer_following`,
    [memberId, viewerId || null],
  );

  return rows[0] || null;
}


// Returns interaction summaries for a page of directory members in one query.
export async function getMemberInteractionSummaries(memberIds, viewerId = null) {
  const ids = [
    ...new Set(
      (Array.isArray(memberIds) ? memberIds : [])
        .map(normalizeId)
        .filter(Boolean),
    ),
  ];

  if (ids.length === 0) {
    return new Map();
  }

  const { rows } = await query(
    `SELECT
       eligible.user_id,

       (SELECT COUNT(*)::int
          FROM public.member_likes
         WHERE liked_user_id = eligible.user_id) AS like_count,

       (SELECT COUNT(*)::int
          FROM public.member_follows
         WHERE followed_user_id = eligible.user_id) AS follower_count,

       (SELECT COUNT(*)::int
          FROM public.member_follows
         WHERE follower_user_id = eligible.user_id) AS following_count,

       (SELECT COUNT(*)::int
          FROM public.member_profile_views
         WHERE viewed_user_id = eligible.user_id) AS profile_view_count,

       CASE WHEN $2::uuid IS NULL THEN FALSE ELSE EXISTS (
         SELECT 1
           FROM public.member_likes
          WHERE liker_user_id = $2
            AND liked_user_id = eligible.user_id
       ) END AS viewer_liked,

       CASE WHEN $2::uuid IS NULL THEN FALSE ELSE EXISTS (
         SELECT 1
           FROM public.member_follows
          WHERE follower_user_id = $2
            AND followed_user_id = eligible.user_id
       ) END AS viewer_following

     FROM (
       SELECT mp.user_id
         FROM public.member_profiles mp
         JOIN public.users u ON u.id = mp.user_id
        WHERE mp.user_id = ANY($1::uuid[])
          AND mp.public_visibility = TRUE
          AND u.status = 'active'
          AND u.membership_approved_at IS NOT NULL
     ) eligible`,
    [ids, viewerId || null],
  );

  return new Map(rows.map((row) => [row.user_id, row]));
}
// ------------------------------- Conversations -------------------------------

export async function createOrGetConversation(firstUserId, secondUserId) {
  const [participantOneId, participantTwoId] = canonicalPair(
    firstUserId,
    secondUserId,
  );

  return withTransaction(async (client) => {
    await assertEligibleMember(client, participantOneId);
    await assertEligibleMember(client, participantTwoId);

    await client.query(
      `INSERT INTO public.member_conversations
         (participant_one_id, participant_two_id)
       VALUES ($1, $2)
       ON CONFLICT (participant_one_id, participant_two_id) DO NOTHING`,
      [participantOneId, participantTwoId],
    );

    const { rows } = await client.query(
      `SELECT id, participant_one_id, participant_two_id,
              created_at, updated_at, last_message_at
         FROM public.member_conversations
        WHERE participant_one_id = $1
          AND participant_two_id = $2
        LIMIT 1`,
      [participantOneId, participantTwoId],
    );

    if (!rows[0]) {
      throw httpError("Unable to create conversation.", 500);
    }

    return rows[0];
  });
}

export async function listMyConversations(userId) {
  await assertEligibleMember({ query }, userId);

  const { rows } = await query(
    `SELECT
       mc.id,
       mc.created_at,
       mc.updated_at,
       mc.last_message_at,
       peer.id AS peer_user_id,
       COALESCE(
         NULLIF(BTRIM(CONCAT_WS(' ',
           peer_profile.first_name,
           peer_profile.other_name,
           peer_profile.last_name
         )), ''),
         NULLIF(peer_profile.display_name, ''),
         'HOSA member'
       ) AS peer_name,
       peer_profile.avatar_path AS peer_avatar_path,
       latest.body AS latest_message,
       latest.sender_user_id AS latest_sender_user_id,
       latest.created_at AS latest_message_created_at,
       COALESCE(unread.unread_count, 0)::int AS unread_count
     FROM public.member_conversations mc
     JOIN public.users peer
       ON peer.id = CASE
         WHEN mc.participant_one_id = $1 THEN mc.participant_two_id
         ELSE mc.participant_one_id
       END
     JOIN public.member_profiles peer_profile
       ON peer_profile.user_id = peer.id
     LEFT JOIN LATERAL (
       SELECT mm.body, mm.sender_user_id, mm.created_at
         FROM public.member_messages mm
        WHERE mm.conversation_id = mc.id
        ORDER BY mm.created_at DESC, mm.id DESC
        LIMIT 1
     ) latest ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*) AS unread_count
         FROM public.member_messages mm
        WHERE mm.conversation_id = mc.id
          AND mm.sender_user_id <> $1
          AND mm.read_at IS NULL
     ) unread ON TRUE
     WHERE $1 IN (mc.participant_one_id, mc.participant_two_id)
       AND peer.status = 'active'
       AND peer.membership_approved_at IS NOT NULL
       AND peer_profile.public_visibility = TRUE
     ORDER BY mc.last_message_at DESC NULLS LAST, mc.created_at DESC
     LIMIT 100`,
    [userId],
  );

  return rows;
}

export async function listConversationMessages(
  conversationId,
  userId,
  limit = MESSAGE_PAGE_SIZE,
) {
  const safeLimit = Number.isInteger(limit)
    ? Math.min(Math.max(limit, 1), MESSAGE_PAGE_SIZE)
    : MESSAGE_PAGE_SIZE;

  return withTransaction(async (client) => {
    const conversation = await assertConversationParticipant(
      client,
      conversationId,
      userId,
    );

    await assertEligibleMember(client, userId);
    await assertEligibleMember(client, conversation.other_user_id);

    const { rows: pageRows } = await client.query(
      `SELECT id
         FROM public.member_messages
        WHERE conversation_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT $2`,
      [conversationId, safeLimit],
    );

    const messageIds = pageRows.map((row) => row.id);

    if (messageIds.length === 0) {
      return [];
    }

    const { rows: readRows } = await client.query(
      `UPDATE public.member_messages
          SET read_at = now()
        WHERE id = ANY($1::uuid[])
          AND conversation_id = $2
          AND sender_user_id <> $3
          AND read_at IS NULL
        RETURNING id`,
      [messageIds, conversationId, userId],
    );

    const readMessageIds = readRows.map((row) => row.id);

    if (readMessageIds.length > 0) {
      await client.query(
        `DELETE FROM public.notifications
          WHERE user_id = $1
            AND type = 'message.received'
            AND message_id = ANY($2::uuid[])`,
        [userId, readMessageIds],
      );
    }

    const { rows } = await client.query(
      `SELECT id, conversation_id, sender_user_id,
              body, created_at, read_at
         FROM public.member_messages
        WHERE id = ANY($1::uuid[])
          AND conversation_id = $2
        ORDER BY created_at ASC, id ASC`,
      [messageIds, conversationId],
    );

    return rows;
  });
}
export async function sendConversationMessage(
  conversationId,
  senderId,
  message,
) {
  const body = normalizeMessage(message);

  return withTransaction(async (client) => {
    const conversation = await assertConversationParticipant(
      client,
      conversationId,
      senderId,
    );

    await assertEligibleMember(client, senderId);
    await assertEligibleMember(client, conversation.other_user_id);

    const { rows } = await client.query(
      `INSERT INTO public.member_messages
         (conversation_id, sender_user_id, body)
       VALUES ($1, $2, $3)
       RETURNING id, conversation_id, sender_user_id,
                 body, created_at, read_at`,
      [conversationId, senderId, body],
    );

    await client.query(
      `UPDATE public.member_conversations
          SET last_message_at = $2,
              updated_at = $2
        WHERE id = $1`,
      [conversationId, rows[0].created_at],
    );

    await client.query(
      `INSERT INTO public.notifications
         (user_id, type, title, body, link, message_id)
       VALUES (
         $1,
         'message.received',
         'New private message',
         'You have received a new message from a HOSA member.',
         $2,
         $3
       )`,
      [
        conversation.other_user_id,
        `/messages/${conversationId}`,
        rows[0].id,
      ],
    );

    return rows[0];
  });
}
