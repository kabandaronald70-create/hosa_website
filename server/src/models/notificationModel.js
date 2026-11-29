import { query, withTransaction } from "../config/db.js";

export async function createNotification({
  userId,
  type,
  title,
  body = null,
  link = null,
}) {
  const { rows } = await query(
    `INSERT INTO notifications (user_id, type, title, body, link)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, created_at`,
    [userId, type, title, body, link],
  );

  return rows[0];
}

export async function listMyNotifications(
  userId,
  { unreadOnly = false, limit = 50 } = {},
) {
  const safeLimit = Number.isInteger(limit)
    ? Math.min(Math.max(limit, 1), 100)
    : 50;

  const where = ["user_id = $1"];
  if (unreadOnly) where.push("read_at IS NULL");

  const { rows } = await query(
    `SELECT id, type, title, body, link, message_id,
            read_at, created_at
       FROM notifications
      WHERE ${where.join(" AND ")}
      ORDER BY created_at DESC
      LIMIT $2`,
    [userId, safeLimit],
  );

  return rows;
}

export async function countUnread(userId) {
  const { rows } = await query(
    `SELECT COUNT(*)::int AS n
       FROM notifications
      WHERE user_id = $1
        AND read_at IS NULL`,
    [userId],
  );

  return rows[0].n;
}

export async function markRead(userId, notificationId) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id, type, message_id
         FROM notifications
        WHERE id = $1
          AND user_id = $2
          AND read_at IS NULL
        FOR UPDATE`,
      [notificationId, userId],
    );

    const notification = rows[0];

    if (!notification) {
      return false;
    }

    if (
      notification.type === "message.received" &&
      notification.message_id
    ) {
      const { rows: updatedMessages } = await client.query(
        `UPDATE public.member_messages mm
            SET read_at = COALESCE(mm.read_at, now())
           FROM public.member_conversations mc
          WHERE mm.id = $1
            AND mc.id = mm.conversation_id
            AND $2 IN (mc.participant_one_id, mc.participant_two_id)
            AND mm.sender_user_id <> $2
          RETURNING mm.id`,
        [notification.message_id, userId],
      );

      // Preserve the notification if its message is not an incoming
      // message belonging to a conversation involving this user.
      if (updatedMessages.length === 0) {
        return false;
      }

      await client.query(
        `DELETE FROM notifications
          WHERE id = $1
            AND user_id = $2`,
        [notificationId, userId],
      );

      return true;
    }

    const { rowCount } = await client.query(
      `UPDATE notifications
          SET read_at = now()
        WHERE id = $1
          AND user_id = $2
          AND read_at IS NULL`,
      [notificationId, userId],
    );

    return rowCount > 0;
  });
}

export async function markAllRead(userId) {
  return withTransaction(async (client) => {
    await client.query(
      `UPDATE public.member_messages mm
          SET read_at = COALESCE(mm.read_at, now())
         FROM public.notifications n, public.member_conversations mc
        WHERE n.user_id = $1
          AND n.type = 'message.received'
          AND n.message_id = mm.id
          AND n.read_at IS NULL
          AND mm.read_at IS NULL
          AND mc.id = mm.conversation_id
          AND $1 IN (mc.participant_one_id, mc.participant_two_id)
          AND mm.sender_user_id <> $1`,
      [userId],
    );

    const { rowCount: deletedMessages } = await client.query(
      `DELETE FROM notifications
        WHERE user_id = $1
          AND type = 'message.received'`,
      [userId],
    );

    const { rowCount: markedOthers } = await client.query(
      `UPDATE notifications
          SET read_at = now()
        WHERE user_id = $1
          AND read_at IS NULL`,
      [userId],
    );

    return deletedMessages + markedOthers;
  });
}
