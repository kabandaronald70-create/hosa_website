import { query } from "../config/db.js";

export async function getProfileByUserId(userId) {
  const { rows } = await query(
    `SELECT
        mp.*,
        u.email AS account_email,
        u.username AS account_username,

        (
          SELECT json_build_object(
            'admission_year', sr.admission_year,
            'completion_year', sr.completion_year,
            'expected_completion_year', sr.expected_completion_year,
            'last_class_attended', sr.last_class_attended,
            'last_class_explanation', sr.last_class_explanation,
            'school_house', sr.school_house,
            'school_house_other', sr.school_house_other,
            'examination_level', sr.examination_level,
            'examination_level_other', sr.examination_level_other,
            'examination_year', sr.examination_year,
            'examination_index_number', sr.examination_index_number,
            'former_teacher', sr.former_teacher,
            'school_status', sr.school_status
          )
          FROM school_records sr
          WHERE sr.user_id = mp.user_id
        ) AS school_record,

        COALESCE(
          (
            SELECT json_agg(mi.interest ORDER BY mi.interest)
            FROM member_interests mi
            WHERE mi.user_id = mp.user_id
          ),
          '[]'::json
        ) AS selected_interests

      FROM member_profiles mp
      JOIN users u ON u.id = mp.user_id
      WHERE mp.user_id = $1
      LIMIT 1`,
    [userId],
  );

  return rows[0] || null;
}
export async function getPublicAvatarProfileByUserId(userId) {
  const { rows } = await query(
    `SELECT mp.user_id, mp.avatar_path
       FROM member_profiles mp
       JOIN users u ON u.id = mp.user_id
      WHERE mp.user_id = $1
        AND mp.public_visibility = TRUE
        AND u.membership_approved_at IS NOT NULL
        AND u.status = 'active'
      LIMIT 1`,
    [userId],
  );

  return rows[0] || null;
}

/**
 * Update a member's profile. Ownership is enforced by user_id = $1.
 * The caller supplies only the fields it wants to change.
 */
export async function updateProfile(userId, fields) {
  const allowed = [
    "first_name",
    "last_name",
    "display_name",
    "graduation_year",
    "biography",
    "profession",
    "organization",
    "district",
    "country_code",
    "phone",
    "preferred_contact",
    "skills",
    "interests",
    "career_history",
    "mentor_opt_in",
    "public_visibility",
    "email_privacy",
    "phone_privacy",
    "district_privacy",
  ];

  const sets = [];
  const values = [];
  let i = 1;
  for (const key of allowed) {
    if (key in fields) {
      sets.push(`${key} = $${i++}`);
      values.push(fields[key]);
    }
  }

  if (sets.length === 0) return getProfileByUserId(userId);

  values.push(userId);
  const { rows } = await query(
    `UPDATE member_profiles
        SET ${sets.join(", ")}
      WHERE user_id = $${i}
      RETURNING *`,
    values,
  );
  return rows[0] || null;
}

/**
 * Return a 0–100 profile completion score with a short label per missing field.
 * This lives in the model so both the dashboard and admin can use it.
 */
export function profileCompletion(profile) {
  const checks = [
    ["first_name", profile?.first_name],
    ["last_name", profile?.last_name],
    ["graduation_year", profile?.graduation_year],
    ["biography", profile?.biography && profile.biography.length >= 40],
    ["profession", profile?.profession],
    ["district", profile?.district],
    ["country_code", profile?.country_code],
  ];
  const filled = checks.filter(([, v]) => Boolean(v)).length;
  const pct = Math.round((filled / checks.length) * 100);
  const missing = checks.filter(([, v]) => !v).map(([k]) => k);
  return { pct, missing };
}

export async function setAvatarPath(userId, objectKey) {
  const { rows } = await query(
    `UPDATE member_profiles
        SET avatar_path = $1
      WHERE user_id = $2
      RETURNING user_id, avatar_path`,
    [objectKey, userId],
  );
  return rows[0] || null;
}

export async function clearAvatarPath(userId) {
  const { rows } = await query(
    `UPDATE member_profiles
        SET avatar_path = NULL
      WHERE user_id = $1
      RETURNING user_id`,
    [userId],
  );
  return rows[0] || null;
}

// Replace an avatar inside the caller's transaction.
// Returns the previous path so its storage object can be removed after commit.
export async function replaceAvatarPath(userId, objectKey, { client } = {}) {
  if (!client || typeof client.query !== "function") {
    throw new TypeError(
      "replaceAvatarPath requires a transaction client.",
    );
  }

  const { rows: previousRows } = await client.query(
    `SELECT avatar_path
       FROM member_profiles
      WHERE user_id = $1
      FOR UPDATE`,
    [userId],
  );

  if (!previousRows[0]) {
    return null;
  }

  const previousPath = previousRows[0].avatar_path || null;

  const { rows } = await client.query(
    `UPDATE member_profiles
        SET avatar_path = $1
      WHERE user_id = $2
      RETURNING user_id, avatar_path`,
    [objectKey, userId],
  );

  if (!rows[0]) {
    return null;
  }

  return {
    ...rows[0],
    previous_avatar_path: previousPath,
  };
}
