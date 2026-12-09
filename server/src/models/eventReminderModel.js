import { query } from "../config/db.js";

export async function scheduleUpcomingReminders() {
  const { rows } = await query(
    `INSERT INTO event_reminder_deliveries (
       event_id,
       user_id,
       reminder_type,
       scheduled_for,
       next_attempt_at
     )
     SELECT
       e.id,
       r.user_id,
       reminder.reminder_type,
       e.starts_at - reminder.reminder_offset,
       GREATEST(e.starts_at - reminder.reminder_offset, now())
     FROM events e
     JOIN event_rsvps r
       ON r.event_id = e.id
      AND r.status = 'going'
     JOIN users u
       ON u.id = r.user_id
      AND u.status = 'active'
     CROSS JOIN (
       VALUES
         ('24_hour'::text, INTERVAL '24 hours'),
         ('1_hour'::text, INTERVAL '1 hour')
     ) AS reminder(reminder_type, reminder_offset)
     WHERE e.status = 'published'
       AND e.starts_at > now()
       AND (reminder.reminder_type <> '24_hour' OR e.starts_at > now() + INTERVAL '1 hour')
       AND NULLIF(TRIM(u.email), '') IS NOT NULL
     ON CONFLICT (event_id, user_id, reminder_type)
     DO UPDATE SET
       scheduled_for = EXCLUDED.scheduled_for,
       next_attempt_at = EXCLUDED.next_attempt_at,
       status = 'pending',
       last_error = NULL
     WHERE event_reminder_deliveries.status = 'cancelled'
        OR (
          event_reminder_deliveries.status = 'pending'
          AND event_reminder_deliveries.scheduled_for
              IS DISTINCT FROM EXCLUDED.scheduled_for
        )
     RETURNING id`,
  );

  return rows.length;
}

export async function cancelIneligibleReminders() {
  const { rowCount } = await query(
    `UPDATE event_reminder_deliveries d
     SET
       status = 'cancelled',
       locked_at = NULL,
       last_error = 'Event, RSVP, or member is no longer eligible.'
     WHERE d.status IN ('pending', 'processing')
       AND (
         NOT EXISTS (
           SELECT 1
           FROM events e
           JOIN event_rsvps r
             ON r.event_id = e.id
            AND r.user_id = d.user_id
            AND r.status = 'going'
           JOIN users u
             ON u.id = r.user_id
            AND u.status = 'active'
           WHERE e.id = d.event_id
             AND e.status = 'published'
             AND e.starts_at > now()
             AND NULLIF(TRIM(u.email), '') IS NOT NULL
         )
       )`,
  );

  return rowCount;
}

export async function claimDueReminders(batchSize) {
  const safeBatchSize = Math.max(
    1,
    Math.min(100, Number.parseInt(batchSize, 10) || 25),
  );

  const { rows } = await query(
    `WITH candidates AS (
       SELECT d.id
       FROM event_reminder_deliveries d
       WHERE (
         (d.status = 'pending' AND d.next_attempt_at <= now())
         OR (
           d.status = 'processing'
           AND d.locked_at < now() - INTERVAL '15 minutes'
         )
       )
       AND d.scheduled_for <= now()
       AND EXISTS (
         SELECT 1
         FROM events e
         JOIN event_rsvps r
           ON r.event_id = e.id
          AND r.user_id = d.user_id
          AND r.status = 'going'
         JOIN users u
           ON u.id = r.user_id
          AND u.status = 'active'
         WHERE e.id = d.event_id
           AND e.status = 'published'
           AND e.starts_at > now()
           AND NULLIF(TRIM(u.email), '') IS NOT NULL
       )
       ORDER BY d.next_attempt_at, d.scheduled_for
       FOR UPDATE OF d SKIP LOCKED
       LIMIT $1
     )
     UPDATE event_reminder_deliveries d
     SET
       status = 'processing',
       locked_at = now(),
       attempt_count = d.attempt_count + 1
     FROM candidates c
     WHERE d.id = c.id
     RETURNING
       d.id,
       d.event_id,
       d.user_id,
       d.reminder_type,
       d.attempt_count`,
    [safeBatchSize],
  );

  if (rows.length === 0) {
    return [];
  }

  const ids = rows.map((row) => row.id);

  const details = await query(
    `SELECT
       d.id,
       d.event_id,
       d.user_id,
       d.reminder_type,
       d.attempt_count,
       e.title AS event_title,
       e.slug AS event_slug,
       e.starts_at,
       e.timezone,
       e.venue,
       u.email,
       COALESCE(
         NULLIF(TRIM(mp.display_name), ''),
         NULLIF(TRIM(CONCAT_WS(' ', mp.first_name, mp.last_name)), '')
       ) AS member_name
     FROM event_reminder_deliveries d
     JOIN events e ON e.id = d.event_id
     JOIN users u ON u.id = d.user_id
     LEFT JOIN member_profiles mp ON mp.user_id = u.id
     WHERE d.id = ANY($1::uuid[])
       AND d.status = 'processing'`,
    [ids],
  );

  return details.rows;
}

export async function countRecentlySentReminders() {
  const { rows } = await query(
    `SELECT COUNT(*)::integer AS total
     FROM event_reminder_deliveries
     WHERE status = 'sent'
       AND sent_at >= now() - INTERVAL '24 hours'`,
  );

  return rows[0]?.total ?? 0;
}

export async function markReminderSent(id, providerMessageId) {
  const { rowCount } = await query(
    `UPDATE event_reminder_deliveries
     SET
       status = 'sent',
       provider_message_id = $2,
       sent_at = now(),
       locked_at = NULL,
       last_error = NULL
     WHERE id = $1
       AND status = 'processing'`,
    [id, providerMessageId],
  );

  return rowCount === 1;
}

export async function markReminderUncertain(id, providerMessageId, errorMessage) {
  const { rowCount } = await query(
    `UPDATE event_reminder_deliveries
     SET
       status = 'delivery_unknown',
       provider_message_id = $2,
       locked_at = NULL,
       last_error = $3
     WHERE id = $1
       AND status = 'processing'`,
    [
      id,
      providerMessageId || null,
      String(errorMessage || "Provider accepted the email but database confirmation is uncertain").slice(0, 500),
    ],
  );

  return rowCount === 1;
}
export async function scheduleReminderRetry(id, nextAttemptAt, errorMessage) {
  const { rowCount } = await query(
    `UPDATE event_reminder_deliveries
     SET
       status = 'pending',
       next_attempt_at = $2,
       locked_at = NULL,
       last_error = $3
     WHERE id = $1
       AND status = 'processing'`,
    [id, nextAttemptAt, String(errorMessage || "Temporary delivery failure").slice(0, 500)],
  );

  return rowCount === 1;
}

export async function markReminderFailed(id, errorMessage) {
  const { rowCount } = await query(
    `UPDATE event_reminder_deliveries
     SET
       status = 'failed',
       locked_at = NULL,
       last_error = $2
     WHERE id = $1
       AND status = 'processing'`,
    [id, String(errorMessage || "Permanent delivery failure").slice(0, 500)],
  );

  return rowCount === 1;
}