import { query } from "../config/db.js";
import { UGANDA_DISTRICTS } from "../constants/registrationOptions.js";

const PUBLIC_FIELDS = `
  mp.user_id,
  mp.seed_ref,
  mp.first_name,
  mp.other_name,
  mp.last_name,
  mp.display_name,
  mp.graduation_year,
  sr.school_status,
  sr.completion_year,
  sr.expected_completion_year,
  COALESCE(
    CASE
      WHEN sr.school_status = 'current_student'
        THEN sr.expected_completion_year
      WHEN sr.school_status = 'old_student'
        THEN sr.completion_year
      ELSE NULL
    END,
    mp.graduation_year
  ) AS directory_year,
  mp.country_code,
  mp.district,
  mp.district_privacy,
  mp.profession,
  mp.organization,
  mp.biography,
  mp.mentor_opt_in,
  mp.mentor_field,
  mp.preferred_contact,
  mp.phone,
  mp.phone_privacy,
  mp.email_privacy,
  mp.avatar_path,
  mp.verified_at,
  u.email AS account_email
`;

const PUBLIC_MEMBER_JOINS = `
  FROM member_profiles mp
  JOIN users u ON u.id = mp.user_id
  LEFT JOIN school_records sr ON sr.user_id = mp.user_id
`;

const ELIGIBLE_MEMBER = `
  mp.public_visibility = TRUE
  AND u.membership_approved_at IS NOT NULL
  AND u.status = 'active'
`;

/**
 * Only approved, active members qualify for member-only information.
 */
export function applyMemberPrivacy(member, viewer) {
  if (!member) return null;

  const isApprovedMember =
    viewer?.status === "active" && viewer?.membership_approved_at != null;

  const hiddenFrom = (tier) =>
    tier !== "public" &&
    (tier !== "members" || !isApprovedMember);

  const sanitized = { ...member };

  if (sanitized.district && hiddenFrom(sanitized.district_privacy)) {
    sanitized.district = null;
  }

  if (sanitized.phone && hiddenFrom(sanitized.phone_privacy)) {
    sanitized.phone = null;
  }

  if (sanitized.account_email && hiddenFrom(sanitized.email_privacy)) {
    sanitized.account_email = null;
  }

  if (!sanitized.mentor_opt_in) {
    sanitized.mentor_field = null;
  }

  return sanitized;
}

/**
 * Public directory listing.
 * Only approved, active members who opted into directory visibility appear.
 */
export async function listPublicMembers({
  q,
  year,
  region,
  district,
  profession,
  mentorOnly,
  sort = "name-asc",
  page = 1,
  limit = 24,
}) {
  const where = [ELIGIBLE_MEMBER];
  const values = [];
  let i = 1;

  if (q) {
    where.push(`
      (
        mp.first_name ILIKE $${i}
        OR mp.other_name ILIKE $${i}
        OR mp.last_name ILIKE $${i}
        OR mp.display_name ILIKE $${i}
        OR CONCAT_WS(
          ' ',
          mp.first_name,
          mp.other_name,
          mp.last_name
        ) ILIKE $${i}
      )
    `);

    values.push(`%${q}%`);
    i += 1;
  }

  if (year !== undefined && year !== null && year !== "") {
    const selectedYear = Number(year);

    if (
      Number.isInteger(selectedYear) &&
      selectedYear >= 2001 &&
      selectedYear <= 2050
    ) {
      where.push(`
      COALESCE(
        CASE
          WHEN sr.school_status = 'current_student'
            THEN sr.expected_completion_year
          WHEN sr.school_status = 'old_student'
            THEN sr.completion_year
          ELSE NULL
        END,
        mp.graduation_year
      ) = $${i}
    `);

      values.push(selectedYear);
      i += 1;
    }
  }

  if (
    region &&
    ["Eastern", "Central", "Western", "Northern"].includes(region)
  ) {
    where.push(`mp.region = $${i}`);
    values.push(region);
    i += 1;
  }

  if (district && UGANDA_DISTRICTS.includes(district)) {
    where.push(`mp.district = $${i}`);
    values.push(district);
    i += 1;
  }

  if (profession) {
    where.push(`mp.profession = $${i}`);
    values.push(profession);
    i += 1;
  }

  if (mentorOnly) {
    where.push(`mp.mentor_opt_in = TRUE`);
  }

  const orderBy = (() => {
    switch (sort) {
      case "name-desc":
        return "mp.last_name DESC, mp.first_name DESC";

      case "year-asc":
        return "directory_year ASC NULLS LAST, mp.last_name ASC";

      case "year-desc":
        return "directory_year DESC NULLS LAST, mp.last_name ASC";

      case "name-asc":
      default:
        return "mp.last_name ASC, mp.first_name ASC";
    }
  })();

  const offset = (page - 1) * limit;

  const { rows: countRows } = await query(
    `SELECT COUNT(*)::int AS total
       ${PUBLIC_MEMBER_JOINS}
      WHERE ${where.join(" AND ")}`,
    values,
  );

  const total = countRows[0].total;

  const { rows } = await query(
    `SELECT ${PUBLIC_FIELDS}
       ${PUBLIC_MEMBER_JOINS}
      WHERE ${where.join(" AND ")}
      ORDER BY ${orderBy}
      LIMIT $${i} OFFSET $${i + 1}`,
    [...values, limit, offset],
  );

  return {
    rows,
    total,
    page,
    limit,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
}

/**
 * Retrieve one publicly visible, approved and active member.
 */
export async function getPublicMemberBySeedRefOrId(idOrSeedRef) {
  const { rows } = await query(
    `SELECT ${PUBLIC_FIELDS}
       ${PUBLIC_MEMBER_JOINS}
      WHERE ${ELIGIBLE_MEMBER}
        AND (
          mp.seed_ref = $1
          OR mp.user_id::text = $1
        )
      LIMIT 1`,
    [idOrSeedRef],
  );

  return rows[0] || null;
}

/**
 * Filter options must only originate from eligible directory members.
 */
export async function getDistinctDistricts() {
  const { rows } = await query(
    `SELECT DISTINCT mp.district
       ${PUBLIC_MEMBER_JOINS}
      WHERE ${ELIGIBLE_MEMBER}
        AND mp.district IS NOT NULL
        AND BTRIM(mp.district) <> ''
      ORDER BY mp.district ASC`,
  );

  return rows.map((row) => row.district);
}

export async function getDistinctProfessions() {
  const { rows } = await query(
    `SELECT DISTINCT mp.profession
       ${PUBLIC_MEMBER_JOINS}
      WHERE ${ELIGIBLE_MEMBER}
        AND mp.profession IS NOT NULL
        AND BTRIM(mp.profession) <> ''
      ORDER BY mp.profession ASC`,
  );

  return rows.map((row) => row.profession);
}
