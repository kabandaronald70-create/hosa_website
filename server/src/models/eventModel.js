import { query } from "../config/db.js";

export async function listPublishedEvents({
  from,
  to,
  page = 1,
  limit = 24,
} = {}) {
  const where = [`status = 'published'`];
  const values = [];
  let i = 1;

  if (from) {
    where.push(`starts_at >= $${i}`);
    values.push(new Date(from).toISOString());
    i += 1;
  }
  if (to) {
    where.push(`starts_at <= $${i}`);
    values.push(new Date(to).toISOString());
    i += 1;
  }

  const offset = (page - 1) * limit;

  const { rows: countRows } = await query(
    `SELECT COUNT(*)::int AS total FROM events WHERE ${where.join(" AND ")}`,
    values,
  );

  const { rows } = await query(
    `SELECT id, external_ref, slug, title, description,
            starts_at, ends_at, timezone,
            venue, district, latitude, longitude, event_type,
            capacity, registration_deadline, accessibility, status,
            poster_storage_path, publisher_type, publisher_name, contact_phone, contact_email, published_at, created_at
       FROM events
      WHERE ${where.join(" AND ")}
      ORDER BY starts_at ASC
      LIMIT $${i} OFFSET $${i + 1}`,
    [...values, limit, offset],
  );

  return { rows, total: countRows[0].total, page, limit };
}

export async function getEventBySlug(slug) {
  const { rows } = await query(
    `SELECT id, external_ref, slug, title, description,
            starts_at, ends_at, timezone,
            venue, district, latitude, longitude, event_type,
            capacity, registration_deadline, accessibility, status,
            poster_storage_path, publisher_type, publisher_name, contact_phone, contact_email, published_at, created_at
       FROM events
      WHERE slug = $1 AND status = 'published'
      LIMIT 1`,
    [slug],
  );
  return rows[0] || null;
}

// List only safe metadata for supporting documents attached to a
// published event. Storage paths are deliberately excluded.
export async function listPublishedEventSupportingDocuments(eventSlug) {
  const { rows } = await query(
    `SELECT d.id,
            d.original_filename,
            d.mime_type,
            d.file_size_bytes,
            d.created_at
       FROM events e
       JOIN event_submissions s
         ON s.approved_event_id = e.id
       JOIN event_submission_documents d
         ON d.submission_id = s.id
      WHERE e.slug = $1
        AND e.status = 'published'
        AND d.document_type = 'supporting_document'
      ORDER BY d.created_at ASC, d.id ASC`,
    [eventSlug],
  );

  return rows;
}

// Retrieve the private storage path only after matching the document
// to the requested published event. The controller must still enforce
// active-member authorization before generating a signed URL.
export async function getPublishedEventSupportingDocument(
  eventSlug,
  documentId,
) {
  const { rows } = await query(
    `SELECT d.id,
            d.original_filename,
            d.storage_path,
            d.mime_type,
            d.file_size_bytes,
            e.id AS event_id,
            e.slug AS event_slug
       FROM events e
       JOIN event_submissions s
         ON s.approved_event_id = e.id
       JOIN event_submission_documents d
         ON d.submission_id = s.id
      WHERE e.slug = $1
        AND e.status = 'published'
        AND d.id = $2
        AND d.document_type = 'supporting_document'
      LIMIT 1`,
    [eventSlug, documentId],
  );

  return rows[0] || null;
}
