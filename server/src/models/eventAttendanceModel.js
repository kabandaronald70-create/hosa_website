import { query, withTransaction } from "../config/db.js";
import { AUDIT_ACTIONS } from "../services/auditActions.js";

const ATTENDANCE_STATUSES = new Set(["present", "absent", "late", "not_marked"]);

function requireValue(value, message) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(message);
  }

  return value.trim();
}

function attendanceScope(submitterId) {
  if (!submitterId) {
    return {
      sql: "",
      params: [],
    };
  }

  return {
    sql: `
      AND EXISTS (
        SELECT 1
        FROM event_submissions es
        WHERE es.approved_event_id = e.id
          AND es.submitted_by = $2
          AND es.status = 'published'
      )
    `,
    params: [submitterId],
  };
}

const ATTENDEE_QUERY = `
  SELECT
    u.id AS user_id,
    COALESCE(
      NULLIF(BTRIM(mp.display_name), ''),
      NULLIF(BTRIM(CONCAT_WS(' ', mp.first_name, mp.last_name)), ''),
      'HOSA Member'
    ) AS member_name,
    r.status AS rsvp_status,
    a.status AS attendance_status,
    a.marked_at,
    a.marked_by,
    COALESCE(
      NULLIF(BTRIM(marker_profile.display_name), ''),
      NULLIF(BTRIM(CONCAT_WS(
        ' ',
        marker_profile.first_name,
        marker_profile.last_name
      )), ''),
      marker.email
    ) AS marked_by_name
  FROM event_rsvps r
  JOIN users u ON u.id = r.user_id
  LEFT JOIN member_profiles mp ON mp.user_id = u.id
  LEFT JOIN event_attendance a
    ON a.event_id = r.event_id
   AND a.user_id = r.user_id
  LEFT JOIN users marker ON marker.id = a.marked_by
  LEFT JOIN member_profiles marker_profile
    ON marker_profile.user_id = marker.id
  WHERE r.event_id = $1
    AND (
      r.status = 'going'
      OR a.id IS NOT NULL
    )
  ORDER BY member_name ASC
`;

function summarizeAttendance(attendees) {
  const summary = {
    going: 0,
    present: 0,
    absent: 0,
    late: 0,
    notMarked: 0,
  };

  for (const attendee of attendees) {
    if (attendee.rsvp_status === "going") {
      summary.going += 1;
    }

    if (attendee.attendance_status === "present") {
      summary.present += 1;
    } else if (attendee.attendance_status === "absent") {
      summary.absent += 1;
    } else if (attendee.attendance_status === "late") {
      summary.late += 1;
    } else {
      summary.notMarked += 1;
    }
  }

  return summary;
}

export async function listMyAttendanceEvents(submitterId) {
  const userId = requireValue(submitterId, "User ID is required.");

  const { rows } = await query(
    `
      SELECT
        e.id,
        e.slug,
        e.title,
        e.starts_at,
        e.ends_at,
        e.timezone,
        e.venue,
        e.status,
        COUNT(DISTINCT r.user_id)
          FILTER (WHERE r.status = 'going')::int AS going_count,
        COUNT(DISTINCT a.user_id)::int AS marked_count
      FROM event_submissions es
      JOIN events e ON e.id = es.approved_event_id
      LEFT JOIN event_rsvps r ON r.event_id = e.id
      LEFT JOIN event_attendance a ON a.event_id = e.id
      WHERE es.submitted_by = $1
        AND es.status = 'published'
        AND es.approved_event_id IS NOT NULL
        AND e.status = 'published'
      GROUP BY e.id
      ORDER BY e.starts_at DESC, e.id
    `,
    [userId],
  );

  return rows;
}

export async function getEventAttendance(eventId, submitterId = null) {
  const id = requireValue(eventId, "Event ID is required.");
  const scope = attendanceScope(submitterId);

  const { rows: events } = await query(
    `
      SELECT
        e.id,
        e.slug,
        e.title,
        e.starts_at,
        e.ends_at,
        e.timezone,
        e.venue,
        e.status
      FROM events e
      WHERE e.id = $1
      ${scope.sql}
      LIMIT 1
    `,
    [id, ...scope.params],
  );

  if (!events[0]) {
    return null;
  }

  const { rows: attendees } = await query(ATTENDEE_QUERY, [id]);

  return {
    event: events[0],
    attendees,
    summary: summarizeAttendance(attendees),
  };
}

export async function setEventAttendance({
  eventId,
  attendeeUserId,
  status,
  actorUserId,
  actorEmail = null,
  submitterId = null,
  ipAddress = null,
  userAgent = null,
}) {
  const id = requireValue(eventId, "Event ID is required.");
  const attendeeId = requireValue(
    attendeeUserId,
    "Attendee user ID is required.",
  );
  const actorId = requireValue(actorUserId, "Actor user ID is required.");

  if (!ATTENDANCE_STATUSES.has(status)) {
    throw new Error("Invalid attendance status.");
  }

  return withTransaction(async (client) => {
    const ownership = submitterId
      ? `
          AND EXISTS (
            SELECT 1
            FROM event_submissions es
            WHERE es.approved_event_id = e.id
              AND es.submitted_by = $2
              AND es.status = 'published'
          )
        `
      : "";

    const lockParams = submitterId ? [id, submitterId] : [id];

    const { rows: events } = await client.query(
      `
        SELECT e.id, e.title
        FROM events e
        WHERE e.id = $1
          AND e.status = 'published'
          ${ownership}
        FOR UPDATE
      `,
      lockParams,
    );

    if (!events[0]) {
      return null;
    }

    const { rows: attendees } = await client.query(
      `
        SELECT
          r.user_id,
          a.status AS previous_status
        FROM event_rsvps r
        LEFT JOIN event_attendance a
          ON a.event_id = r.event_id
         AND a.user_id = r.user_id
        WHERE r.event_id = $1
          AND r.user_id = $2
          AND (
            r.status = 'going'
            OR a.id IS NOT NULL
          )
        FOR UPDATE OF r
      `,
      [id, attendeeId],
    );

    if (!attendees[0]) {
      return null;
    }

    const previousStatus = attendees[0].previous_status;

    if (status === "not_marked" && !previousStatus) {
      return null;
    }

    let attendanceResult;

    if (status === "not_marked") {
      await client.query(
        `
          DELETE FROM event_attendance
          WHERE event_id = $1
            AND user_id = $2
        `,
        [id, attendeeId],
      );

      attendanceResult = {
        event_id: id,
        user_id: attendeeId,
        status: "not_marked",
        marked_by: actorId,
      };
    } else {
      const { rows: updated } = await client.query(
        `
          INSERT INTO event_attendance
            (event_id, user_id, status, marked_by, marked_at)
          VALUES ($1, $2, $3, $4, now())
          ON CONFLICT (event_id, user_id)
          DO UPDATE SET
            status = EXCLUDED.status,
            marked_by = EXCLUDED.marked_by,
            marked_at = now()
          RETURNING id, event_id, user_id, status, marked_by, marked_at
        `,
        [id, attendeeId, status, actorId],
      );

      attendanceResult = updated[0];
    }

    await client.query(
      `
        INSERT INTO audit_logs
          (
            actor_user_id,
            actor_email,
            action,
            target_type,
            target_id,
            metadata,
            ip_address,
            user_agent
          )
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
      `,
      [
        actorId,
        actorEmail,
        AUDIT_ACTIONS.EVENT_ATTENDANCE_MARK,
        "event",
        id,
        JSON.stringify({
          eventId: id,
          attendeeUserId: attendeeId,
          previousStatus,
          newStatus: status,
        }),
        ipAddress,
        userAgent,
      ],
    );

    return attendanceResult;
  });
}