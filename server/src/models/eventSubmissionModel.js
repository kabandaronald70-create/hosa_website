import { query, withTransaction } from "../config/db.js";

const SUBMISSION_COLUMNS = `
  id,
  submitted_by,
  title,
  description,
  venue,
  district,
  latitude,
  longitude,
  starts_at,
  ends_at,
  timezone,
  registration_deadline,
  capacity,
  publisher_type,
  publisher_name,
  contact_phone,
  contact_email,
  status,
  reviewed_by,
  reviewed_at,
  rejection_reason,
  approved_event_id,
  submitted_at,
  created_at,
  updated_at
`;

function requireValue(value, name) {
  if (value === undefined || value === null || value === "") {
    throw new TypeError(`${name} is required.`);
  }
}

function submissionValues(fields) {
  return [
    fields.title,
    fields.description ?? "",
    fields.venue ?? null,
    fields.district ?? null,
    fields.latitude ?? null,
    fields.longitude ?? null,
    fields.starts_at,
    fields.ends_at ?? null,
    fields.timezone ?? "Africa/Kampala",
    fields.registration_deadline ?? null,
    fields.capacity ?? null,
    fields.publisher_type,
    fields.publisher_name,
    fields.contact_phone,
    fields.contact_email ?? null,
  ];
}

const INSERT_FIELDS = `
  title,
  description,
  venue,
  district,
  latitude,
  longitude,
  starts_at,
  ends_at,
  timezone,
  registration_deadline,
  capacity,
  publisher_type,
  publisher_name,
  contact_phone,
  contact_email
`;

/**
 * List submissions belonging to one member.
 */
export async function listMyEventSubmissions(userId) {
  requireValue(userId, "User ID");

  const { rows } = await query(
    `SELECT ${SUBMISSION_COLUMNS}
       FROM event_submissions
      WHERE submitted_by = $1
      ORDER BY updated_at DESC, id DESC`,
    [userId],
  );

  return rows;
}

/**
 * Retrieve one submission belonging to its owner, including its files
 * and immutable review history.
 */
export async function getMyEventSubmission(submissionId, userId) {
  requireValue(submissionId, "Submission ID");
  requireValue(userId, "User ID");

  const { rows } = await query(
    `SELECT ${SUBMISSION_COLUMNS}
       FROM event_submissions
      WHERE id = $1
        AND submitted_by = $2
      LIMIT 1`,
    [submissionId, userId],
  );

  const submission = rows[0];

  if (!submission) return null;

  const [documentsResult, historyResult] = await Promise.all([
    query(
      `SELECT
         id,
         submission_id,
         uploaded_by,
         document_type,
         original_filename,
         mime_type,
         file_size_bytes,
         created_at
       FROM event_submission_documents
       WHERE submission_id = $1
       ORDER BY created_at ASC, id ASC`,
      [submissionId],
    ),
    query(
      `SELECT
         id,
         submission_id,
         reviewer_email,
         action,
         previous_status,
         new_status,
         comments,
         created_at
       FROM event_submission_reviews
       WHERE submission_id = $1
       ORDER BY created_at ASC, id ASC`,
      [submissionId],
    ),
  ]);

  return {
    ...submission,
    documents: documentsResult.rows,
    history: historyResult.rows,
  };
}

/**
 * Create a member-owned draft.
 */
export async function createEventSubmissionDraft(fields, userId) {
  requireValue(userId, "User ID");
  requireValue(fields?.title, "Event title");
  requireValue(fields?.starts_at, "Event start");
  requireValue(fields?.publisher_type, "Publisher type");
  requireValue(fields?.publisher_name, "Publisher name");
  requireValue(fields?.contact_phone, "Contact phone");

  const { rows } = await query(
    `INSERT INTO event_submissions (
       submitted_by,
       ${INSERT_FIELDS}
     )
     VALUES (
       $1,
       $2, $3, $4, $5, $6, $7, $8, $9,
       $10, $11, $12, $13, $14, $15, $16
     )
     RETURNING ${SUBMISSION_COLUMNS}`,
    [userId, ...submissionValues(fields)],
  );

  return rows[0];
}

/**
 * Update an owned draft only. Submitted or reviewed submissions
 * cannot be edited through this operation.
 */
export async function updateEventSubmissionDraft(
  submissionId,
  userId,
  fields,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(userId, "User ID");
  requireValue(fields?.title, "Event title");
  requireValue(fields?.starts_at, "Event start");
  requireValue(fields?.publisher_type, "Publisher type");
  requireValue(fields?.publisher_name, "Publisher name");
  requireValue(fields?.contact_phone, "Contact phone");

  const values = submissionValues(fields);

  const { rows } = await query(
    `UPDATE event_submissions
        SET title = $1,
            description = $2,
            venue = $3,
            district = $4,
            latitude = $5,
            longitude = $6,
            starts_at = $7,
            ends_at = $8,
            timezone = $9,
            registration_deadline = $10,
            capacity = $11,
            publisher_type = $12,
            publisher_name = $13,
            contact_phone = $14,
            contact_email = $15
      WHERE id = $16
        AND submitted_by = $17
        AND status IN ('draft', 'changes_requested')
      RETURNING ${SUBMISSION_COLUMNS}`,
    [...values, submissionId, userId],
  );

  return rows[0] ?? null;
}

/**
 * Append a submission history entry inside the caller's transaction.
 */
async function insertSubmissionHistory(client, {
  submissionId,
  reviewerUserId = null,
  reviewerEmail = null,
  action,
  previousStatus,
  newStatus,
  comments = null,
}) {
  await client.query(
    `INSERT INTO event_submission_reviews (
       submission_id,
       reviewer_user_id,
       reviewer_email,
       action,
       previous_status,
       new_status,
       comments
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      submissionId,
      reviewerUserId,
      reviewerEmail,
      action,
      previousStatus,
      newStatus,
      comments,
    ],
  );
}

/**
 * Submit a draft for review.
 */
export async function submitEventSubmission(submissionId, userId) {
  requireValue(submissionId, "Submission ID");
  requireValue(userId, "User ID");

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id, status
         FROM event_submissions
        WHERE id = $1
          AND submitted_by = $2
        FOR UPDATE`,
      [submissionId, userId],
    );

    const submission = rows[0];

    if (!submission) return null;

    if (submission.status !== "draft") {
      return {
        error: "INVALID_STATUS",
        status: submission.status,
      };
    }

    const updated = await client.query(
      `UPDATE event_submissions
          SET status = 'submitted',
              submitted_at = now(),
              reviewed_by = NULL,
              reviewed_at = NULL,
              rejection_reason = NULL
        WHERE id = $1
        RETURNING ${SUBMISSION_COLUMNS}`,
      [submissionId],
    );

    await insertSubmissionHistory(client, {
      submissionId,
      action: "submitted",
      previousStatus: "draft",
      newStatus: "submitted",
    });

    return updated.rows[0];
  });
}

/**
 * Resubmit a submission after changes were requested.
 * This begins a new review cycle.
 */
export async function resubmitEventSubmission(
  submissionId,
  userId,
  comments = null,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(userId, "User ID");

  const normalizedComments =
    typeof comments === "string" ? comments.trim() : null;

  if (normalizedComments && normalizedComments.length > 3000) {
    throw new RangeError("Resubmission comments must not exceed 3,000 characters.");
  }

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id, status
         FROM event_submissions
        WHERE id = $1
          AND submitted_by = $2
        FOR UPDATE`,
      [submissionId, userId],
    );

    const submission = rows[0];

    if (!submission) return null;

    if (submission.status !== "changes_requested") {
      return {
        error: "INVALID_STATUS",
        status: submission.status,
      };
    }

    const updated = await client.query(
      `UPDATE event_submissions
          SET status = 'resubmitted',
              submitted_at = now(),
              reviewed_by = NULL,
              reviewed_at = NULL,
              rejection_reason = NULL
        WHERE id = $1
        RETURNING ${SUBMISSION_COLUMNS}`,
      [submissionId],
    );

    await insertSubmissionHistory(client, {
      submissionId,
      action: "resubmitted",
      previousStatus: "changes_requested",
      newStatus: "resubmitted",
      comments: normalizedComments,
    });

    return updated.rows[0];
  });
}
// -----------------------------------------------------------------------------
// Atomic event approval and immediate publication
// -----------------------------------------------------------------------------

function publicationSlugBase(title) {
  return (
    String(title)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "event"
  );
}

async function insertApprovalHistory(
  client,
  {
    submissionId,
    eventId,
    reviewerUserId,
    reviewerEmail,
    action,
    previousStatus,
    newStatus,
  },
) {
  await client.query(
    `INSERT INTO event_submission_reviews (
       submission_id,
       related_event_id,
       reviewer_user_id,
       reviewer_email,
       action,
       previous_status,
       new_status
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      submissionId,
      eventId,
      reviewerUserId,
      reviewerEmail,
      action,
      previousStatus,
      newStatus,
    ],
  );
}

/**
 * Approve a submission and publish its event in the same transaction.
 *
 * There is deliberately no separate publishing action or additional
 * office approval. Any eligible reviewer can complete this transaction.
 */
export async function approveAndPublishEventSubmission(
  submissionId,
  reviewerUserId,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(reviewerUserId, "Reviewer user ID");

  return withTransaction(async (client) => {
    const reviewer = await assertEventSubmissionReviewer(
      client,
      reviewerUserId,
    );

    if (!reviewer) {
      return { error: "REVIEWER_NOT_AUTHORIZED" };
    }

    const submission = await lockSubmissionForReview(
      client,
      submissionId,
      reviewerUserId,
    );

    if (!submission) return null;
    if (submission.error) return submission;
    if (await hasReviewerDecidedInCurrentCycle(
      client,
      submissionId,
      reviewerUserId,
    )) {
      return { error: "REVIEWER_ALREADY_DECIDED" };
    }

    if (
      !["submitted", "under_review", "resubmitted"].includes(
        submission.status,
      )
    ) {
      return {
        error: "INVALID_STATUS",
        status: submission.status,
      };
    }

    const { rows: submissionRows } = await client.query(
      `SELECT ${SUBMISSION_COLUMNS}
         FROM event_submissions
        WHERE id = $1`,
      [submissionId],
    );

    const fullSubmission = submissionRows[0];

    if (!fullSubmission) return null;

    const { rows: posterRows } = await client.query(
      `SELECT storage_path
         FROM event_submission_documents
        WHERE submission_id = $1
          AND document_type = 'poster'
        LIMIT 1`,
      [submissionId],
    );

    const posterStoragePath = posterRows[0]?.storage_path ?? null;

    const baseSlug = publicationSlugBase(fullSubmission.title);

    // Serialize approval slug generation. ON CONFLICT also protects
    // against concurrent event creation through the existing admin flow.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext($1))`,
      [`hosa-event-slug:${baseSlug}`],
    );

    let createdEvent = null;

    for (let suffix = 1; suffix <= 50; suffix += 1) {
      const slug =
        suffix === 1 ? baseSlug : `${baseSlug}-${suffix}`;

      const { rows } = await client.query(
        `INSERT INTO events (
           slug,
           title,
           description,
           starts_at,
           ends_at,
           timezone,
           venue,
           district,
           latitude,
           longitude,
           capacity,
           registration_deadline,
           status,
           published_at,
           created_by,
           poster_storage_path,
           publisher_type,
           publisher_name,
           contact_phone,
           contact_email
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
           $11, $12, 'published', now(), $13, $14, $15,
           $16, $17, $18
         )
         ON CONFLICT (slug) DO NOTHING
         RETURNING id, slug, title, status, starts_at, published_at`,
        [
          slug,
          fullSubmission.title,
          fullSubmission.description,
          fullSubmission.starts_at,
          fullSubmission.ends_at,
          fullSubmission.timezone,
          fullSubmission.venue,
          fullSubmission.district,
          fullSubmission.latitude,
          fullSubmission.longitude,
          fullSubmission.capacity,
          fullSubmission.registration_deadline,
          fullSubmission.submitted_by,
          posterStoragePath,
          fullSubmission.publisher_type,
          fullSubmission.publisher_name,
          fullSubmission.contact_phone,
          fullSubmission.contact_email,
        ],
      );

      if (rows[0]) {
        createdEvent = rows[0];
        break;
      }
    }

    if (!createdEvent) {
      const error = new Error(
        "Could not generate a unique event slug for publication.",
      );
      error.code = "EVENT_SLUG_EXHAUSTED";
      throw error;
    }

    const { rows: updatedRows } = await client.query(
      `UPDATE event_submissions
          SET status = 'published',
              approved_event_id = $2,
              reviewed_by = $3,
              reviewed_at = now(),
              rejection_reason = NULL
        WHERE id = $1
        RETURNING ${SUBMISSION_COLUMNS}`,
      [
        submissionId,
        createdEvent.id,
        reviewerUserId,
      ],
    );

    const updatedSubmission = updatedRows[0];

    if (!updatedSubmission) {
      throw new Error(
        "The approved event was created but its submission could not be updated.",
      );
    }

    await insertApprovalHistory(client, {
      submissionId,
      eventId: createdEvent.id,
      reviewerUserId,
      reviewerEmail: reviewer.email,
      action: "approved",
      previousStatus: submission.status,
      newStatus: "approved",
    });

    await insertApprovalHistory(client, {
      submissionId,
      eventId: createdEvent.id,
      reviewerUserId,
      reviewerEmail: reviewer.email,
      action: "published",
      previousStatus: "approved",
      newStatus: "published",
    });

    return {
      submission: updatedSubmission,
      event: createdEvent,
    };
  });
}
// -----------------------------------------------------------------------------
// Reviewer authorization and shared review queue
// -----------------------------------------------------------------------------

/**
 * Verify reviewer eligibility using the active transaction connection.
 */
async function assertEventSubmissionReviewer(client, userId) {
  const { rows } = await client.query(
    `SELECT u.email
       FROM users u
      WHERE u.id = $1
        AND u.status = 'active'
        AND (
          EXISTS (
            SELECT 1
              FROM user_roles ur
              JOIN roles r ON r.id = ur.role_id
             WHERE ur.user_id = u.id
               AND r.name = 'super_admin'
          )
          OR EXISTS (
            SELECT 1
              FROM leadership_roles lr
             WHERE lr.user_id = u.id
               AND lr.status = 'active'
               AND lr.category = 'Executive Committee'
               AND lr.office_title IN ('Chairperson', 'Publicity')
               AND (lr.term_start IS NULL OR lr.term_start <= CURRENT_DATE)
               AND (lr.term_end IS NULL OR lr.term_end >= CURRENT_DATE)
          )
        )
      LIMIT 1`,
    [userId],
  );

  return rows[0] ?? null;
}

/**
 * Lock a submission and ensure the reviewer is not its submitter.
 */
async function lockSubmissionForReview(client, submissionId, reviewerUserId) {
  const { rows } = await client.query(
    `SELECT id, submitted_by, status
       FROM event_submissions
      WHERE id = $1
      FOR UPDATE`,
    [submissionId],
  );

  const submission = rows[0];

  if (!submission) return null;

  if (submission.submitted_by === reviewerUserId) {
    return { error: "CANNOT_REVIEW_OWN_SUBMISSION" };
  }

  return submission;
}

/**
 * Check whether this reviewer has already made a substantive decision
 * since the most recent resubmission. Starting a review does not count.
 */
async function hasReviewerDecidedInCurrentCycle(
  client,
  submissionId,
  reviewerUserId,
) {
  const { rows } = await client.query(
    `SELECT EXISTS (
       SELECT 1
         FROM event_submission_reviews decision
        WHERE decision.submission_id = $1
          AND decision.reviewer_user_id = $2
          AND decision.action IN (
            'changes_requested',
            'approved',
            'rejected'
          )
          AND NOT EXISTS (
            SELECT 1
              FROM event_submission_reviews cycle
             WHERE cycle.submission_id = decision.submission_id
               AND cycle.action = 'resubmitted'
               AND (cycle.created_at, cycle.id) >
                   (decision.created_at, decision.id)
          )
     ) AS already_decided`,
    [submissionId, reviewerUserId],
  );

  return rows[0]?.already_decided === true;
}

/**
 * Start reviewing a submission.
 *
 * This is deliberately non-exclusive: another authorized reviewer
 * can still access and act on the same under-review submission.
 */
export async function startEventSubmissionReview(submissionId, reviewerUserId) {
  requireValue(submissionId, "Submission ID");
  requireValue(reviewerUserId, "Reviewer user ID");

  return withTransaction(async (client) => {
    const reviewer = await assertEventSubmissionReviewer(
      client,
      reviewerUserId,
    );

    if (!reviewer) return { error: "REVIEWER_NOT_AUTHORIZED" };

    const submission = await lockSubmissionForReview(
      client,
      submissionId,
      reviewerUserId,
    );

    if (!submission) return null;
    if (submission.error) return submission;
    if (await hasReviewerDecidedInCurrentCycle(
      client,
      submissionId,
      reviewerUserId,
    )) {
      return { error: "REVIEWER_ALREADY_DECIDED" };
    }

    if (!["submitted", "resubmitted", "under_review"].includes(submission.status)) {
      return {
        error: "INVALID_STATUS",
        status: submission.status,
      };
    }

    const updated = await client.query(
      `UPDATE event_submissions
          SET status = 'under_review'
        WHERE id = $1
        RETURNING ${SUBMISSION_COLUMNS}`,
      [submissionId],
    );

    await insertSubmissionHistory(client, {
      submissionId,
      reviewerUserId,
      reviewerEmail: reviewer.email,
      action: "started_review",
      previousStatus: submission.status,
      newStatus: "under_review",
    });

    return updated.rows[0];
  });
}

/**
 * Request changes with mandatory reviewer feedback.
 */
export async function requestEventSubmissionChanges(
  submissionId,
  reviewerUserId,
  comments,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(reviewerUserId, "Reviewer user ID");

  const feedback = String(comments ?? "").trim();

  if (!feedback) {
    throw new TypeError("Review feedback is required.");
  }

  if (feedback.length > 3000) {
    throw new TypeError("Review feedback must not exceed 3,000 characters.");
  }

  return withTransaction(async (client) => {
    const reviewer = await assertEventSubmissionReviewer(
      client,
      reviewerUserId,
    );

    if (!reviewer) return { error: "REVIEWER_NOT_AUTHORIZED" };

    const submission = await lockSubmissionForReview(
      client,
      submissionId,
      reviewerUserId,
    );

    if (!submission) return null;
    if (submission.error) return submission;
    if (await hasReviewerDecidedInCurrentCycle(
      client,
      submissionId,
      reviewerUserId,
    )) {
      return { error: "REVIEWER_ALREADY_DECIDED" };
    }

    if (!["submitted", "under_review", "resubmitted"].includes(submission.status)) {
      return {
        error: "INVALID_STATUS",
        status: submission.status,
      };
    }

    const updated = await client.query(
      `UPDATE event_submissions
          SET status = 'changes_requested',
              reviewed_by = $2,
              reviewed_at = now(),
              rejection_reason = NULL
        WHERE id = $1
        RETURNING ${SUBMISSION_COLUMNS}`,
      [submissionId, reviewerUserId],
    );

    await insertSubmissionHistory(client, {
      submissionId,
      reviewerUserId,
      reviewerEmail: reviewer.email,
      action: "changes_requested",
      previousStatus: submission.status,
      newStatus: "changes_requested",
      comments: feedback,
    });

    return updated.rows[0];
  });
}

/**
 * Reject a submission with a mandatory reason.
 * Rejected submissions are terminal.
 */
export async function rejectEventSubmission(
  submissionId,
  reviewerUserId,
  reason,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(reviewerUserId, "Reviewer user ID");

  const rejectionReason = String(reason ?? "").trim();

  if (!rejectionReason) {
    throw new TypeError("A rejection reason is required.");
  }

  if (rejectionReason.length > 3000) {
    throw new TypeError("Rejection reason must not exceed 3,000 characters.");
  }

  return withTransaction(async (client) => {
    const reviewer = await assertEventSubmissionReviewer(
      client,
      reviewerUserId,
    );

    if (!reviewer) return { error: "REVIEWER_NOT_AUTHORIZED" };

    const submission = await lockSubmissionForReview(
      client,
      submissionId,
      reviewerUserId,
    );

    if (!submission) return null;
    if (submission.error) return submission;
    if (await hasReviewerDecidedInCurrentCycle(
      client,
      submissionId,
      reviewerUserId,
    )) {
      return { error: "REVIEWER_ALREADY_DECIDED" };
    }

    if (!["submitted", "under_review", "resubmitted"].includes(submission.status)) {
      return {
        error: "INVALID_STATUS",
        status: submission.status,
      };
    }

    const updated = await client.query(
      `UPDATE event_submissions
          SET status = 'rejected',
              reviewed_by = $2,
              reviewed_at = now(),
              rejection_reason = $3
        WHERE id = $1
        RETURNING ${SUBMISSION_COLUMNS}`,
      [submissionId, reviewerUserId, rejectionReason],
    );

    await insertSubmissionHistory(client, {
      submissionId,
      reviewerUserId,
      reviewerEmail: reviewer.email,
      action: "rejected",
      previousStatus: submission.status,
      newStatus: "rejected",
      comments: rejectionReason,
    });

    return updated.rows[0];
  });
}
/**
 * Check whether a user currently holds one of the three authorized
 * event-review offices.
 *
 * Authorization is checked against the database rather than trusting
 * session role or appointment data.
 */
export async function isEligibleEventSubmissionReviewer(userId) {
  requireValue(userId, "Reviewer user ID");

  const { rows } = await query(
    `SELECT EXISTS (
       SELECT 1
         FROM users u
        WHERE u.id = $1
          AND u.status = 'active'
          AND (
            EXISTS (
              SELECT 1
                FROM user_roles ur
                JOIN roles r ON r.id = ur.role_id
               WHERE ur.user_id = u.id
                 AND r.name = 'super_admin'
            )
            OR EXISTS (
              SELECT 1
                FROM leadership_roles lr
               WHERE lr.user_id = u.id
                 AND lr.status = 'active'
                 AND lr.category = 'Executive Committee'
                 AND lr.office_title IN ('Chairperson', 'Publicity')
                 AND (
                   lr.term_start IS NULL
                   OR lr.term_start <= CURRENT_DATE
                 )
                 AND (
                   lr.term_end IS NULL
                   OR lr.term_end >= CURRENT_DATE
                 )
            )
          )
     ) AS eligible`,
    [userId],
  );

  return rows[0]?.eligible === true;
}

/**
 * Return submissions available to an eligible reviewer.
 *
 * Starting a review does not reserve a submission for one office.
 * A reviewer who has already made a substantive decision during the
 * current review cycle is excluded from that submission until it is
 * resubmitted, at which point the cycle resets.
 */
export async function listEventSubmissionReviewQueue(reviewerUserId) {
  requireValue(reviewerUserId, "Reviewer user ID");

  const eligible = await isEligibleEventSubmissionReviewer(reviewerUserId);

  if (!eligible) {
    return {
      error: "REVIEWER_NOT_AUTHORIZED",
      submissions: [],
    };
  }

  const { rows } = await query(
    `SELECT
       es.id,
       es.submitted_by,
       es.title,
       es.description,
       es.venue,
       es.district,
       es.starts_at,
       es.ends_at,
       es.timezone,
       es.registration_deadline,
       es.capacity,
       es.publisher_type,
       es.publisher_name,
       es.status,
       es.submitted_at,
       es.updated_at,
       submitter.email AS submitter_email,
       latest_cycle.resubmitted_at
     FROM event_submissions es
     LEFT JOIN users submitter
       ON submitter.id = es.submitted_by
     LEFT JOIN LATERAL (
       SELECT r.created_at AS resubmitted_at
         FROM event_submission_reviews r
        WHERE r.submission_id = es.id
          AND r.action = 'resubmitted'
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT 1
     ) latest_cycle ON TRUE
     WHERE es.status IN ('submitted', 'under_review', 'resubmitted')
       AND es.submitted_by IS DISTINCT FROM $1
       AND NOT EXISTS (
         SELECT 1
           FROM event_submission_reviews decision
          WHERE decision.submission_id = es.id
            AND decision.reviewer_user_id = $1
            AND decision.action IN (
              'changes_requested',
              'approved',
              'rejected'
            )
            AND (
              latest_cycle.resubmitted_at IS NULL
              OR (decision.created_at, decision.id) >
                 (
                   latest_cycle.resubmitted_at,
                   (
                     SELECT cycle.id
                       FROM event_submission_reviews cycle
                      WHERE cycle.submission_id = es.id
                        AND cycle.action = 'resubmitted'
                      ORDER BY cycle.created_at DESC, cycle.id DESC
                      LIMIT 1
                   )
                 )
            )
       )
     ORDER BY es.submitted_at ASC NULLS LAST, es.created_at ASC`,
    [reviewerUserId],
  );

  return {
    error: null,
    submissions: rows,
  };
}

/**
 * Retrieve a submission for an authorized reviewer, including its
 * supporting-document metadata and immutable review history.
 *
 * This function deliberately does not return storage paths.
 */
export async function getEventSubmissionForReviewer(
  submissionId,
  reviewerUserId,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(reviewerUserId, "Reviewer user ID");

  const eligible = await isEligibleEventSubmissionReviewer(reviewerUserId);

  if (!eligible) {
    return {
      error: "REVIEWER_NOT_AUTHORIZED",
    };
  }

  const { rows } = await query(
    `SELECT ${SUBMISSION_COLUMNS}
       FROM event_submissions
      WHERE id = $1
      LIMIT 1`,
    [submissionId],
  );

  const submission = rows[0];

  if (!submission || submission.submitted_by === reviewerUserId) {
    return null;
  }

  const [documentsResult, historyResult] = await Promise.all([
    query(
      `SELECT
         id,
         submission_id,
         uploaded_by,
         document_type,
         original_filename,
         mime_type,
         file_size_bytes,
         created_at
       FROM event_submission_documents
       WHERE submission_id = $1
       ORDER BY created_at ASC, id ASC`,
      [submissionId],
    ),
    query(
      `SELECT
         id,
         submission_id,
         reviewer_user_id,
         reviewer_email,
         action,
         previous_status,
         new_status,
         comments,
         created_at
       FROM event_submission_reviews
       WHERE submission_id = $1
       ORDER BY created_at ASC, id ASC`,
      [submissionId],
    ),
  ]);

  return {
    ...submission,
    documents: documentsResult.rows,
    history: historyResult.rows,
  };
}

/**
 * Return one supporting document for an eligible reviewer.
 * The submission and document IDs must match, the reviewer cannot
 * inspect their own submission, and drafts/rejected submissions
 * are never accessible through this reviewer download route.
 */
export async function getEventSubmissionSupportingDocumentForReviewer(
  submissionId,
  documentId,
  reviewerUserId,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(documentId, "Document ID");
  requireValue(reviewerUserId, "Reviewer user ID");

  const eligible = await isEligibleEventSubmissionReviewer(reviewerUserId);

  if (!eligible) {
    return {
      error: "REVIEWER_NOT_AUTHORIZED",
    };
  }

  const { rows } = await query(
    `SELECT
       d.id,
       d.submission_id,
       d.original_filename,
       d.mime_type,
       d.file_size_bytes,
       d.storage_path
     FROM event_submissions es
     JOIN event_submission_documents d
       ON d.submission_id = es.id
     WHERE es.id = $1
       AND d.id = $2
       AND es.submitted_by <> $3
       AND es.status IN (
         'submitted',
         'under_review',
         'changes_requested',
         'resubmitted'
       )
       AND d.document_type = 'supporting_document'
     LIMIT 1`,
    [submissionId, documentId, reviewerUserId],
  );

  return rows[0] || null;
}


/**
 * Return one document belonging to an editable submission owned by the
 * requesting member. Storage paths are returned only after authorization.
 */
export async function getMyEventSubmissionDocument(
  submissionId,
  documentId,
  userId,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(documentId, "Document ID");
  requireValue(userId, "User ID");

  const { rows } = await query(
    `SELECT
       d.id,
       d.submission_id,
       d.document_type,
       d.original_filename,
       d.mime_type,
       d.file_size_bytes,
       d.storage_path
     FROM event_submissions es
     JOIN event_submission_documents d
       ON d.submission_id = es.id
     WHERE es.id = $1
       AND d.id = $2
       AND es.submitted_by = $3
       AND es.status IN ('draft', 'changes_requested')
     LIMIT 1`,
    [submissionId, documentId, userId],
  );

  return rows[0] || null;
}
/**
 * Persist uploaded document metadata for an owned editable submission.
 * The submission row lock serializes uploads and protects the document
 * count check. Poster replacement is performed in the same transaction.
 */
export async function addEventSubmissionDocument(
  submissionId,
  userId,
  metadata,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(userId, "User ID");
  requireValue(metadata?.storagePath, "Storage path");
  requireValue(metadata?.originalName, "Original filename");
  requireValue(metadata?.mimeType, "MIME type");
  requireValue(metadata?.fileSizeBytes, "File size");

  if (!["poster", "supporting_document"].includes(metadata.documentType)) {
    throw new TypeError("Invalid event submission document type.");
  }

  return withTransaction(async (client) => {
    const { rows: submissionRows } = await client.query(
      `SELECT id, status
         FROM event_submissions
        WHERE id = $1
          AND submitted_by = $2
        FOR UPDATE`,
      [submissionId, userId],
    );

    const submission = submissionRows[0];

    if (!submission) return null;

    if (!["draft", "changes_requested"].includes(submission.status)) {
      return {
        error: "INVALID_STATUS",
        status: submission.status,
      };
    }

    let replacedStoragePath = null;

    if (metadata.documentType === "supporting_document") {
      const { rows: countRows } = await client.query(
        `SELECT COUNT(*)::INTEGER AS document_count
           FROM event_submission_documents
          WHERE submission_id = $1
            AND document_type = 'supporting_document'`,
        [submissionId],
      );

      if (countRows[0].document_count >= 3) {
        return {
          error: "DOCUMENT_LIMIT_REACHED",
        };
      }
    } else {
      const { rows: existingPosterRows } = await client.query(
        `DELETE FROM event_submission_documents
          WHERE submission_id = $1
            AND document_type = 'poster'
        RETURNING storage_path`,
        [submissionId],
      );

      replacedStoragePath = existingPosterRows[0]?.storage_path ?? null;
    }

    const { rows } = await client.query(
      `INSERT INTO event_submission_documents (
         submission_id,
         uploaded_by,
         document_type,
         original_filename,
         storage_path,
         mime_type,
         file_size_bytes
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING
         id,
         submission_id,
         uploaded_by,
         document_type,
         original_filename,
         mime_type,
         file_size_bytes,
         created_at`,
      [
        submissionId,
        userId,
        metadata.documentType,
        metadata.originalName,
        metadata.storagePath,
        metadata.mimeType,
        metadata.fileSizeBytes,
      ],
    );

    return {
      document: rows[0],
      replacedStoragePath,
    };
  });
}

/**
 * Register a one-time authorization token for a direct browser upload.
 * The submission lock prevents issuing tokens for submissions that are
 * no longer editable.
 */
export async function createEventSubmissionUploadToken({
  nonce,
  submissionId,
  userId,
  expiresAt,
}) {
  requireValue(nonce, "Upload token nonce");
  requireValue(submissionId, "Submission ID");
  requireValue(userId, "User ID");
  requireValue(expiresAt, "Upload token expiry");

  const expiry = new Date(expiresAt);

  if (Number.isNaN(expiry.getTime()) || expiry <= new Date()) {
    throw new TypeError("Invalid event submission upload token expiry.");
  }

  return withTransaction(async (client) => {
    const { rows: submissionRows } = await client.query(
      `SELECT id, status
         FROM event_submissions
        WHERE id = $1
          AND submitted_by = $2
        FOR UPDATE`,
      [submissionId, userId],
    );

    const submission = submissionRows[0];

    if (!submission) return null;

    if (!["draft", "changes_requested"].includes(submission.status)) {
      return {
        error: "INVALID_STATUS",
        status: submission.status,
      };
    }

    const { rows } = await client.query(
      `INSERT INTO event_submission_upload_tokens (
         nonce,
         submission_id,
         user_id,
         expires_at
       )
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (nonce) DO NOTHING
       RETURNING nonce, expires_at`,
      [nonce, submissionId, userId, expiry],
    );

    return rows[0] ?? null;
  });
}

/**
 * Consume a one-time upload token and attach its verified file metadata.
 * Token consumption and document insertion are atomic.
 */
export async function addEventSubmissionDocumentWithUploadToken(
  submissionId,
  userId,
  metadata,
  nonce,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(userId, "User ID");
  requireValue(nonce, "Upload token nonce");
  requireValue(metadata?.storagePath, "Storage path");
  requireValue(metadata?.originalName, "Original filename");
  requireValue(metadata?.mimeType, "MIME type");
  requireValue(metadata?.fileSizeBytes, "File size");

  if (!["poster", "supporting_document"].includes(metadata.documentType)) {
    throw new TypeError("Invalid event submission document type.");
  }

  return withTransaction(async (client) => {
    const { rows: submissionRows } = await client.query(
      `SELECT id, status
         FROM event_submissions
        WHERE id = $1
          AND submitted_by = $2
        FOR UPDATE`,
      [submissionId, userId],
    );

    const submission = submissionRows[0];

    if (!submission) return null;

    if (!["draft", "changes_requested"].includes(submission.status)) {
      return {
        error: "INVALID_STATUS",
        status: submission.status,
      };
    }

    if (metadata.documentType === "supporting_document") {
      const { rows: countRows } = await client.query(
        `SELECT COUNT(*)::INTEGER AS document_count
           FROM event_submission_documents
          WHERE submission_id = $1
            AND document_type = 'supporting_document'`,
        [submissionId],
      );

      if (countRows[0].document_count >= 3) {
        return {
          error: "DOCUMENT_LIMIT_REACHED",
        };
      }
    }

    const { rows: tokenRows } = await client.query(
      `UPDATE event_submission_upload_tokens
          SET consumed_at = NOW()
        WHERE nonce = $1
          AND submission_id = $2
          AND user_id = $3
          AND consumed_at IS NULL
          AND expires_at > NOW()
      RETURNING nonce`,
      [nonce, submissionId, userId],
    );

    if (!tokenRows[0]) {
      return {
        error: "UPLOAD_TOKEN_INVALID",
      };
    }

    let replacedStoragePath = null;

    if (metadata.documentType === "poster") {
      const { rows: existingPosterRows } = await client.query(
        `DELETE FROM event_submission_documents
          WHERE submission_id = $1
            AND document_type = 'poster'
        RETURNING storage_path`,
        [submissionId],
      );

      replacedStoragePath = existingPosterRows[0]?.storage_path ?? null;
    }

    const { rows } = await client.query(
      `INSERT INTO event_submission_documents (
         submission_id,
         uploaded_by,
         document_type,
         original_filename,
         storage_path,
         mime_type,
         file_size_bytes
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING
         id,
         submission_id,
         uploaded_by,
         document_type,
         original_filename,
         mime_type,
         file_size_bytes,
         created_at`,
      [
        submissionId,
        userId,
        metadata.documentType,
        metadata.originalName,
        metadata.storagePath,
        metadata.mimeType,
        metadata.fileSizeBytes,
      ],
    );

    return {
      document: rows[0],
      replacedStoragePath,
    };
  });
}
/**
 * Remove an attachment from an owned editable submission.
 * Returns the private storage path so the caller can clean up the object
 * after the database transaction commits.
 */
export async function removeEventSubmissionDocument(
  submissionId,
  documentId,
  userId,
) {
  requireValue(submissionId, "Submission ID");
  requireValue(documentId, "Document ID");
  requireValue(userId, "User ID");

  return withTransaction(async (client) => {
    const { rows: submissionRows } = await client.query(
      `SELECT id, status
         FROM event_submissions
        WHERE id = $1
          AND submitted_by = $2
        FOR UPDATE`,
      [submissionId, userId],
    );

    const submission = submissionRows[0];

    if (!submission) return null;

    if (!["draft", "changes_requested"].includes(submission.status)) {
      return {
        error: "INVALID_STATUS",
        status: submission.status,
      };
    }

    const { rows } = await client.query(
      `DELETE FROM event_submission_documents
        WHERE id = $1
          AND submission_id = $2
      RETURNING id, storage_path, document_type`,
      [documentId, submissionId],
    );

    return rows[0] ?? null;
  });
}
