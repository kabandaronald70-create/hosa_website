export function serializeMember(row) {
  const first = row.first_name || "";
  const other = row.other_name || "";
  const last = row.last_name || "";

  const name = (
    row.display_name || [first, other, last].filter(Boolean).join(" ")
  ).trim();

  return {
    id: row.seed_ref || row.user_id,
    userId: row.user_id,
    name,
    classYear: row.directory_year ?? row.graduation_year ?? null,
    schoolStatus: row.school_status || null,
    country: row.country_code || null,
    district: row.district || null,
    profession: row.profession || null,
    organization: row.organization || null,
    bio: row.biography || null,
    mentor: row.mentor_opt_in === true,
    mentorField: row.mentor_opt_in === true ? row.mentor_field || "" : "",
    avatar: row.avatar_path ? `/dashboard/avatar/${row.user_id}` : "",
    verified: row.verified_at != null,
  };
}

export function serializeEvent(row) {
  return {
    id: row.slug,
    slug: row.slug,
    externalRef: row.external_ref,
    title: row.title,
    date: row.starts_at ? row.starts_at.toISOString().slice(0, 10) : null,
    venue: row.venue,
    district: row.district,
    latitude: row.latitude ? Number(row.latitude) : null,
    longitude: row.longitude ? Number(row.longitude) : null,
    description: row.description,
    type: row.event_type || "",
    rsvp: false, // overridden per-user by the RSVP endpoint in a later phase
  };
}

export function serializeOpportunity(row) {
  return {
    id: row.slug, // ← Use slug as the ID
    slug: row.slug,
    externalRef: row.external_ref,
    title: row.title,
    category: row.category || "",
    description: row.description,
    organization: row.employer || row.organization || "",
    employer: row.employer || row.organization || "",
    location: row.location,
    applicationUrl: row.application_url,
    url: row.application_url,
    deadline: row.deadline,
    // ...
  };
}

export function serializeStory(row) {
  return {
    id: row.external_ref || row.slug,
    title: row.title,
    author: row.author_name || "",
    authorId: row.author_ref || "",
    classYear: row.class_year,
    category: row.category || "",
    excerpt: row.excerpt || "",
    body: row.body,
    date: row.story_date
      ? row.story_date instanceof Date
        ? row.story_date.toISOString().slice(0, 10)
        : String(row.story_date)
      : null,
  };
}
