import { withTransaction } from "../config/db.js";

const PROFILE_FIELDS = {
  first_name: "first_name",
  other_name: "other_name",
  last_name: "last_name",
  profession: "profession",
  organization: "organization",
  district: "district",
  country_code: "country_code",
  biography: "biography",
  skills: "skills",
  career_history: "career_history",
  phone: "phone",
  whatsapp_phone: "whatsapp_phone",
  preferred_contact: "preferred_contact",
  email_privacy: "email_privacy",
  phone_privacy: "phone_privacy",
  district_privacy: "district_privacy",
  mentor_opt_in: "mentor_opt_in",
  public_visibility: "public_visibility",
  nationality: "nationality",
  region: "region",
  town_city: "town_city",
  employment_status: "employment_status",
  highest_education: "highest_education",
  specialization: "specialization",
  seeking_mentorship: "seeking_mentorship",
  volunteer_opt_in: "volunteer_opt_in",
  school_project_support: "school_project_support",
  business_owner: "business_owner",
  business_name: "business_name",
  business_category: "business_category",
  business_description: "business_description",
  business_website: "business_website",
};

const SCHOOL_FIELDS = [
  "admission_year",
  "completion_year",
  "expected_completion_year",
  "last_class_attended",
  "last_class_explanation",
  "school_house",
  "school_house_other",
  "examination_level",
  "examination_level_other",
  "examination_year",
  "examination_index_number",
  "former_teacher",
  "school_status",
];

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function normalizeProfileData(data) {
  const normalized = { ...data };

  if (normalized.town_city === "Other") {
    normalized.town_city = normalized.town_city_other?.trim() || null;
  }

  if (normalized.nationality === "Other") {
    normalized.nationality = normalized.nationality_other?.trim() || null;
  }

  return normalized;
}

function getProfileUpdates(data) {
  const normalized = normalizeProfileData(data);
  const updates = {};

  for (const [input, column] of Object.entries(PROFILE_FIELDS)) {
    if (hasOwn(normalized, input) && normalized[input] !== undefined) {
      updates[column] = normalized[input];
    }
  }

  // Explicitly disabling business ownership clears business details.
  // Omitting business_owner leaves existing business information untouched.
  if (
    hasOwn(normalized, "business_owner") &&
    normalized.business_owner === false
  ) {
    updates.business_name = null;
    updates.business_category = null;
    updates.business_description = null;
    updates.business_website = null;
  }

  return updates;
}

async function updateMemberProfile(client, userId, data) {
  const updates = getProfileUpdates(data);
  const entries = Object.entries(updates);

  if (entries.length === 0) {
    return;
  }

  const assignments = entries.map(
    ([column], index) => `"${column}" = $${index + 1}`,
  );

  const values = entries.map(([, value]) => value);

  // Build display_name from submitted values and preserve omitted name fields.
  if (
    ["first_name", "other_name", "last_name"].some((field) =>
      hasOwn(updates, field),
    )
  ) {
    const nameExpressions = ["first_name", "other_name", "last_name"].map(
      (field) => {
        if (hasOwn(updates, field)) {
          const parameterIndex =
            entries.findIndex(([column]) => column === field) + 1;
          return `NULLIF($${parameterIndex}, '')`;
        }

        return `NULLIF("${field}", '')`;
      },
    );

    assignments.push(
      `display_name = CONCAT_WS(' ', ${nameExpressions.join(", ")})`,
    );
  }

  values.push(userId);

  const result = await client.query(
    `
      UPDATE member_profiles
      SET ${assignments.join(", ")},
          updated_at = NOW()
      WHERE user_id = $${values.length}
    `,
    values,
  );

  if (result.rowCount === 0) {
    const error = new Error("Member profile was not found.");
    error.status = 404;
    error.code = "PROFILE_NOT_FOUND";
    throw error;
  }
}

async function updateSchoolRecord(client, userId, data) {
  // Unknown or omitted school status must never reclassify legacy records.
  if (
    !hasOwn(data, "school_status") ||
    !["old_student", "current_student"].includes(data.school_status)
  ) {
    return;
  }

  const existingResult = await client.query(
    `
      SELECT ${SCHOOL_FIELDS.map((field) => `"${field}"`).join(", ")}
      FROM school_records
      WHERE user_id = $1
      FOR UPDATE
    `,
    [userId],
  );

  const existing = existingResult.rows[0] || {};
  const school = {};

  // Omitted values preserve existing data. Explicit null values clear it.
  for (const field of SCHOOL_FIELDS) {
    school[field] =
      hasOwn(data, field) && data[field] !== undefined
        ? data[field]
        : existing[field] ?? null;
  }

  school.school_status = data.school_status;

  if (school.school_status === "old_student") {
    school.expected_completion_year = null;
  } else {
    school.completion_year = null;
  }

  // Remove conditional details that no longer apply to the selected option.
  if (!["other", "not_sure"].includes(school.last_class_attended)) {
    school.last_class_explanation = null;
  }

  if (school.school_house !== "Other") {
    school.school_house_other = null;
  }

  if (school.examination_level !== "other") {
    school.examination_level_other = null;
  }

  const columns = ["user_id", ...SCHOOL_FIELDS];
  const values = [userId, ...SCHOOL_FIELDS.map((field) => school[field])];
  const placeholders = values.map((_, index) => `$${index + 1}`);
  const updates = SCHOOL_FIELDS.map(
    (field) => `"${field}" = EXCLUDED."${field}"`,
  );

  await client.query(
    `
      INSERT INTO school_records (${columns.map((column) => `"${column}"`).join(", ")})
      VALUES (${placeholders.join(", ")})
      ON CONFLICT (user_id)
      DO UPDATE SET
        ${updates.join(", ")},
        updated_at = NOW()
    `,
    values,
  );

  const graduationYear =
    school.school_status === "old_student"
      ? school.completion_year
      : null;

  await client.query(
    `
      UPDATE member_profiles
      SET graduation_year = $1,
          updated_at = NOW()
      WHERE user_id = $2
    `,
    [graduationYear, userId],
  );
}

async function updateMemberInterests(client, userId, data) {
  // Do not erase interests when the field was not submitted.
  if (!hasOwn(data, "interests") || data.interests === undefined) {
    return;
  }

  await client.query(
    "DELETE FROM member_interests WHERE user_id = $1",
    [userId],
  );

  const interests = [...new Set(data.interests || [])];

  for (const interest of interests) {
    await client.query(
      `
        INSERT INTO member_interests (user_id, interest)
        VALUES ($1, $2)
        ON CONFLICT (user_id, interest) DO NOTHING
      `,
      [userId, interest],
    );
  }
}

export async function saveMemberProfile(userId, data) {
  if (!userId) {
    throw new Error("A member user ID is required.");
  }

  return withTransaction(async (client) => {
    await updateMemberProfile(client, userId, data);
    await updateSchoolRecord(client, userId, data);
    await updateMemberInterests(client, userId, data);

    return { ok: true };
  });
}
