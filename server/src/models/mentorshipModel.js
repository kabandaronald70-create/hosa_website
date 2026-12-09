import { query, withTransaction } from "../config/db.js";

export async function getMentorPublicById(mentorId) {
  const { rows } = await query(
    `SELECT mp.user_id, mp.display_name, mp.first_name, mp.last_name,
            mp.mentor_field, mp.public_visibility
       FROM member_profiles mp
       JOIN users u ON u.id = mp.user_id
      WHERE mp.user_id = $1
        AND u.membership_approved_at IS NOT NULL
        AND u.status = 'active'
        AND mp.mentor_opt_in = TRUE
        AND mp.public_visibility = TRUE
      LIMIT 1`,
    [mentorId],
  );
  return rows[0] || null;
}

export async function createRequest({
  requesterId,
  mentorId,
  fieldOfInterest,
  goals,
}) {
  if (requesterId === mentorId) {
    const err = new Error("You cannot request mentorship from yourself.");
    err.status = 400;
    throw err;
  }

  // Preserve an early, user-friendly duplicate-request response.
  const { rows: existing } = await query(
    `SELECT id FROM mentorship_requests
      WHERE requester_user_id = $1
        AND mentor_user_id = $2
        AND status IN ('pending','accepted')
      LIMIT 1`,
    [requesterId, mentorId],
  );

  if (existing.length > 0) {
    const err = new Error("You already have an open request with this mentor.");
    err.status = 409;
    throw err;
  }

  try {
    // Recheck eligibility as part of the insert to avoid stale form checks.
    const { rows } = await query(
      `INSERT INTO mentorship_requests
         (requester_user_id, mentor_user_id, field_of_interest, goals, status)
       SELECT $1, mp.user_id, $3, $4, 'pending'
         FROM member_profiles mp
         JOIN users u ON u.id = mp.user_id
        WHERE mp.user_id = $2
          AND mp.mentor_opt_in = TRUE
          AND mp.public_visibility = TRUE
          AND u.membership_approved_at IS NOT NULL
          AND u.status = 'active'
       RETURNING id, status, created_at`,
      [requesterId, mentorId, fieldOfInterest, goals],
    );

    if (rows.length === 0) {
      const err = new Error("This mentor is no longer available for mentorship requests.");
      err.status = 400;
      throw err;
    }

    return rows[0];
  } catch (err) {
    if (
      err.code === "23505" &&
      err.constraint === "mentorship_requests_one_open_pair_idx"
    ) {
      const duplicateError = new Error(
        "You already have an open request with this mentor.",
      );
      duplicateError.status = 409;
      throw duplicateError;
    }

    throw err;
  }
}
export async function getRequestById(id) {
  const { rows } = await query(
    `SELECT id, requester_user_id, mentor_user_id, field_of_interest,
            goals, status, created_at, updated_at,
            declined_at, cancelled_at, completed_at
       FROM mentorship_requests
      WHERE id = $1
      LIMIT 1`,
    [id],
  );
  return rows[0] || null;
}

export async function setRequestStatus({ id, nextStatus, actorId }) {
  const allowed = ["accepted", "declined", "cancelled", "completed"];

  if (!allowed.includes(nextStatus)) {
    const err = new Error(`Invalid mentorship status: ${nextStatus}`);
    err.status = 400;
    throw err;
  }

  let ownershipCondition;
  let statusCondition;
  let stamp = "";

  switch (nextStatus) {
    case "accepted":
    case "declined":
      ownershipCondition = "mentor_user_id = $3";
      statusCondition = "status = 'pending'";
      if (nextStatus === "declined") stamp = ", declined_at = now()";
      break;

    case "cancelled":
      ownershipCondition = "requester_user_id = $3";
      statusCondition = "status IN ('pending', 'accepted')";
      stamp = ", cancelled_at = now()";
      break;

    case "completed":
      ownershipCondition =
        "(requester_user_id = $3 OR mentor_user_id = $3)";
      statusCondition = "status = 'accepted'";
      stamp = ", completed_at = now()";
      break;
  }

  const { rows } = await query(
    `UPDATE mentorship_requests
        SET status = $1,
            updated_at = now()
            ${stamp}
      WHERE id = $2
        AND ${statusCondition}
        AND ${ownershipCondition}
      RETURNING id, status, requester_user_id, mentor_user_id`,
    [nextStatus, id, actorId],
  );

  return rows[0] || null;
}
export async function listMyRequests(userId) {
  const [sent, received] = await Promise.all([
    query(
      `SELECT mr.id, mr.field_of_interest, mr.goals, mr.status, mr.created_at,
              COALESCE(
                mp.display_name,
                NULLIF(BTRIM(CONCAT_WS(' ', mp.first_name, mp.last_name)), ''),
                'Former mentor'
              ) AS display_name,
              mp.first_name, mp.last_name
         FROM mentorship_requests mr
         LEFT JOIN member_profiles mp ON mp.user_id = mr.mentor_user_id
        WHERE mr.requester_user_id = $1
        ORDER BY mr.created_at DESC
        LIMIT 50`,
      [userId],
    ),
    query(
      `SELECT mr.id, mr.field_of_interest, mr.goals, mr.status, mr.created_at,
              mp.display_name, mp.first_name, mp.last_name
         FROM mentorship_requests mr
         JOIN member_profiles mp ON mp.user_id = mr.requester_user_id
        WHERE mr.mentor_user_id = $1
        ORDER BY mr.created_at DESC
        LIMIT 50`,
      [userId],
    ),
  ]);
  return { sent: sent.rows, received: received.rows };
}
