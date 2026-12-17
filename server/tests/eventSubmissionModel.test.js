import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const client = {
    query: vi.fn(),
  };

  return {
    query: vi.fn(),
    client,
    withTransaction: vi.fn(async (callback) => callback(client)),
  };
});

vi.mock("../src/config/db.js", () => ({
  query: db.query,
  withTransaction: db.withTransaction,
}));

import {
  listMyEventSubmissions,
  getMyEventSubmission,
  createEventSubmissionDraft,
  updateEventSubmissionDraft,
  submitEventSubmission,
  resubmitEventSubmission,
  isEligibleEventSubmissionReviewer,
  listEventSubmissionReviewQueue,
  getEventSubmissionForReviewer,
  getEventSubmissionSupportingDocumentForReviewer,
  getMyEventSubmissionDocument,
  startEventSubmissionReview,
  requestEventSubmissionChanges,
  rejectEventSubmission,
  approveAndPublishEventSubmission,
  addEventSubmissionDocument,
  removeEventSubmissionDocument,
} from "../src/models/eventSubmissionModel.js";

const fields = {
  title: "Annual HOSA Reunion",
  description: "An alumni gathering.",
  venue: "Highway Secondary School",
  district: "Kassanda",
  latitude: 0.5,
  longitude: 31.2,
  starts_at: "2027-01-15T09:00:00.000Z",
  ends_at: "2027-01-15T17:00:00.000Z",
  timezone: "Africa/Kampala",
  registration_deadline: "2027-01-10T21:00:00.000Z",
  capacity: 200,
  publisher_type: "organisation",
  publisher_name: "Highway Old Students' Association",
  contact_phone: "+256700000000",
  contact_email: "events@example.org",
};

describe("Event submission member model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.query.mockResolvedValue({ rows: [] });
    db.client.query.mockResolvedValue({ rows: [] });
    db.withTransaction.mockImplementation(
      async (callback) => callback(db.client),
    );
  });

  it("lists only submissions belonging to the requested member", async () => {
    const submissions = [{ id: "submission-1", status: "draft" }];
    db.query.mockResolvedValue({ rows: submissions });

    await expect(
      listMyEventSubmissions("member-1"),
    ).resolves.toEqual(submissions);

    const [sql, params] = db.query.mock.calls[0];

    expect(params).toEqual(["member-1"]);
    expect(sql).toContain("WHERE submitted_by = $1");
    expect(sql).toContain("ORDER BY updated_at DESC");
  });

  it("rejects listing submissions without a user ID", async () => {
    await expect(listMyEventSubmissions(null))
      .rejects.toThrow("User ID is required.");

    expect(db.query).not.toHaveBeenCalled();
  });

  it("returns null when a submission does not belong to the member", async () => {
    await expect(
      getMyEventSubmission("submission-1", "member-1"),
    ).resolves.toBeNull();

    expect(db.query).toHaveBeenCalledTimes(1);

    const [sql, params] = db.query.mock.calls[0];

    expect(params).toEqual(["submission-1", "member-1"]);
    expect(sql).toContain("submitted_by = $2");
  });

  it("retrieves an owned submission with documents and review history", async () => {
    const submission = { id: "submission-1", status: "changes_requested" };
    const documents = [{ id: "document-1", document_type: "poster" }];
    const history = [{ id: "review-1", action: "changes_requested" }];

    db.query
      .mockResolvedValueOnce({ rows: [submission] })
      .mockResolvedValueOnce({ rows: documents })
      .mockResolvedValueOnce({ rows: history });

    await expect(
      getMyEventSubmission("submission-1", "member-1"),
    ).resolves.toEqual({
      ...submission,
      documents,
      history,
    });

    expect(db.query).toHaveBeenCalledTimes(3);
    expect(db.query.mock.calls[1][0]).toContain(
      "FROM event_submission_documents",
    );
    expect(db.query.mock.calls[2][0]).toContain(
      "FROM event_submission_reviews",
    );
  });

  it("creates a draft with the member as submitter", async () => {
    const created = { id: "submission-1", status: "draft" };
    db.query.mockResolvedValue({ rows: [created] });

    await expect(
      createEventSubmissionDraft(fields, "member-1"),
    ).resolves.toEqual(created);

    const [sql, params] = db.query.mock.calls[0];

    expect(sql).toContain("INSERT INTO event_submissions");
    expect(sql).toContain("submitted_by");
    expect(params).toEqual(["member-1", ...Object.values(fields)]);
  });

  it("rejects creating a draft without required event fields", async () => {
    await expect(
      createEventSubmissionDraft({}, "member-1"),
    ).rejects.toThrow("Event title is required.");

    expect(db.query).not.toHaveBeenCalled();
  });

  it("updates only an owned draft or changes-requested submission", async () => {
    const updated = { id: "submission-1", status: "draft" };
    db.query.mockResolvedValue({ rows: [updated] });

    await expect(
      updateEventSubmissionDraft("submission-1", "member-1", fields),
    ).resolves.toEqual(updated);

    const [sql, params] = db.query.mock.calls[0];

    expect(sql).toContain("submitted_by = $17");
    expect(sql).toContain("status IN ('draft', 'changes_requested')");
    expect(params.slice(-2)).toEqual(["submission-1", "member-1"]);
  });

  it("returns null when the member cannot update the submission", async () => {
    db.query.mockResolvedValue({ rows: [] });

    await expect(
      updateEventSubmissionDraft("submission-1", "member-2", fields),
    ).resolves.toBeNull();
  });

  it("submits an owned draft and records its history transactionally", async () => {
    db.client.query
      .mockResolvedValueOnce({
        rows: [{ id: "submission-1", status: "draft" }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "submission-1", status: "submitted" }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const result = await submitEventSubmission(
      "submission-1",
      "member-1",
    );

    expect(result).toEqual({
      id: "submission-1",
      status: "submitted",
    });

    expect(db.withTransaction).toHaveBeenCalledTimes(1);
    expect(db.client.query).toHaveBeenCalledTimes(3);
    expect(db.client.query.mock.calls[0][0]).toContain("FOR UPDATE");
    expect(db.client.query.mock.calls[1][0]).toContain(
      "status = 'submitted'",
    );
    expect(db.client.query.mock.calls[2][0]).toContain(
      "INSERT INTO event_submission_reviews",
    );

    const historyParams = db.client.query.mock.calls[2][1];
    expect(historyParams).toEqual([
      "submission-1",
      null,
      null,
      "submitted",
      "draft",
      "submitted",
      null,
    ]);
  });

  it("does not submit a submission that is not a draft", async () => {
    db.client.query.mockResolvedValueOnce({
      rows: [{ id: "submission-1", status: "under_review" }],
    });

    await expect(
      submitEventSubmission("submission-1", "member-1"),
    ).resolves.toEqual({
      error: "INVALID_STATUS",
      status: "under_review",
    });

    expect(db.client.query).toHaveBeenCalledTimes(1);
  });

  it("returns null when the member does not own the submission being submitted", async () => {
    db.client.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      submitEventSubmission("submission-1", "member-2"),
    ).resolves.toBeNull();

    expect(db.client.query).toHaveBeenCalledTimes(1);
  });

  it("resubmits a changes-requested submission and records the new cycle", async () => {
    db.client.query
      .mockResolvedValueOnce({
        rows: [{ id: "submission-1", status: "changes_requested" }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "submission-1", status: "resubmitted" }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const result = await resubmitEventSubmission(
      "submission-1",
      "member-1",
      "I have updated the event details.",
    );

    expect(result).toEqual({
      id: "submission-1",
      status: "resubmitted",
    });

    expect(db.client.query).toHaveBeenCalledTimes(3);
    expect(db.client.query.mock.calls[1][0]).toContain(
      "status = 'resubmitted'",
    );

    expect(db.client.query.mock.calls[2][1]).toEqual([
      "submission-1",
      null,
      null,
      "resubmitted",
      "changes_requested",
      "resubmitted",
      "I have updated the event details.",
    ]);
  });

  it("does not resubmit a submission outside the changes-requested state", async () => {
    db.client.query.mockResolvedValueOnce({
      rows: [{ id: "submission-1", status: "rejected" }],
    });

    await expect(
      resubmitEventSubmission("submission-1", "member-1"),
    ).resolves.toEqual({
      error: "INVALID_STATUS",
      status: "rejected",
    });

    expect(db.client.query).toHaveBeenCalledTimes(1);
  });

  it("rejects resubmission comments exceeding the database limit", async () => {
    await expect(
      resubmitEventSubmission(
        "submission-1",
        "member-1",
        "x".repeat(3001),
      ),
    ).rejects.toThrow(
      "Resubmission comments must not exceed 3,000 characters.",
    );

    expect(db.withTransaction).not.toHaveBeenCalled();
  });
});

describe("Event submission reviewer model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.query.mockResolvedValue({ rows: [] });
  });

  it("checks active super-admin and executive appointments in the database", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ eligible: true }] });

    await expect(
      isEligibleEventSubmissionReviewer("reviewer-1"),
    ).resolves.toBe(true);

    const [sql, params] = db.query.mock.calls[0];

    expect(params).toEqual(["reviewer-1"]);
    expect(sql).toContain("u.status = 'active'");
    expect(sql).toContain("user_roles");
    expect(sql).toContain("roles");
    expect(sql).toContain("r.name = 'super_admin'");
    expect(sql).toContain("leadership_roles");
    expect(sql).toContain("'Chairperson'");
    expect(sql).toContain("'Publicity'");
    expect(sql).toContain("lr.category = 'Executive Committee'");
    expect(sql).toContain("lr.term_start <= CURRENT_DATE");
    expect(sql).toContain("lr.term_end >= CURRENT_DATE");
  });

  it("rejects reviewer authorization checks without a user ID", async () => {
    await expect(
      isEligibleEventSubmissionReviewer(null),
    ).rejects.toThrow("Reviewer user ID is required.");

    expect(db.query).not.toHaveBeenCalled();
  });

  it("does not return the review queue to an unauthorized user", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ eligible: false }] });

    await expect(
      listEventSubmissionReviewQueue("member-1"),
    ).resolves.toEqual({
      error: "REVIEWER_NOT_AUTHORIZED",
      submissions: [],
    });

    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it("lists the shared review queue for an eligible reviewer", async () => {
    const submissions = [
      { id: "submission-1", status: "submitted" },
      { id: "submission-2", status: "under_review" },
    ];

    db.query
      .mockResolvedValueOnce({ rows: [{ eligible: true }] })
      .mockResolvedValueOnce({ rows: submissions });

    await expect(
      listEventSubmissionReviewQueue("reviewer-1"),
    ).resolves.toEqual({
      error: null,
      submissions,
    });

    const [sql, params] = db.query.mock.calls[1];

    expect(params).toEqual(["reviewer-1"]);
    expect(sql).toContain(
      "es.status IN ('submitted', 'under_review', 'resubmitted')",
    );
    expect(sql).toContain("es.submitted_by IS DISTINCT FROM $1");
    expect(sql).toContain("event_submission_reviews");
    expect(sql).toContain("latest_cycle.resubmitted_at");
    expect(sql).toContain("'changes_requested'");
    expect(sql).toContain("'approved'");
    expect(sql).toContain("'rejected'");
    expect(sql).toContain("decision.reviewer_user_id = $1");
    expect(sql).toContain("decision.created_at, decision.id");
    expect(sql).not.toContain("started_review");
  });

  it("rejects listing the review queue without a reviewer ID", async () => {
    await expect(
      listEventSubmissionReviewQueue(null),
    ).rejects.toThrow("Reviewer user ID is required.");

    expect(db.query).not.toHaveBeenCalled();
  });

  it("does not return reviewer details to unauthorized users", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ eligible: false }] });

    await expect(
      getEventSubmissionForReviewer("submission-1", "member-1"),
    ).resolves.toEqual({
      error: "REVIEWER_NOT_AUTHORIZED",
    });

    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it("does not allow a reviewer to inspect their own submission", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ eligible: true }] })
      .mockResolvedValueOnce({
        rows: [{
          id: "submission-1",
          submitted_by: "reviewer-1",
          status: "submitted",
        }],
      });

    await expect(
      getEventSubmissionForReviewer("submission-1", "reviewer-1"),
    ).resolves.toBeNull();

    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it("retrieves reviewer details without exposing storage paths", async () => {
    const submission = {
      id: "submission-1",
      submitted_by: "member-1",
      status: "under_review",
    };
    const documents = [{
      id: "document-1",
      document_type: "supporting_document",
      original_filename: "event-plan.pdf",
    }];
    const history = [{
      id: "review-1",
      action: "started_review",
      reviewer_user_id: "reviewer-1",
    }];

    db.query
      .mockResolvedValueOnce({ rows: [{ eligible: true }] })
      .mockResolvedValueOnce({ rows: [submission] })
      .mockResolvedValueOnce({ rows: documents })
      .mockResolvedValueOnce({ rows: history });

    await expect(
      getEventSubmissionForReviewer("submission-1", "reviewer-1"),
    ).resolves.toEqual({
      ...submission,
      documents,
      history,
    });

    expect(db.query).toHaveBeenCalledTimes(4);
    expect(db.query.mock.calls[2][0]).toContain(
      "FROM event_submission_documents",
    );
    expect(db.query.mock.calls[2][0]).not.toContain("storage_path");
    expect(db.query.mock.calls[3][0]).toContain(
      "FROM event_submission_reviews",
    );
  });

  it("returns a supporting document only after reviewer and ownership checks", async () => {
    const document = {
      id: "document-1",
      submission_id: "submission-1",
      original_filename: "event-plan.pdf",
      mime_type: "application/pdf",
      file_size_bytes: 2048,
      storage_path: "private/submission-1/document-1",
    };

    db.query
      .mockResolvedValueOnce({ rows: [{ eligible: true }] })
      .mockResolvedValueOnce({ rows: [document] });

    await expect(
      getEventSubmissionSupportingDocumentForReviewer(
        "submission-1",
        "document-1",
        "reviewer-1",
      ),
    ).resolves.toEqual(document);

    expect(db.query).toHaveBeenCalledTimes(2);

    const [sql, params] = db.query.mock.calls[1];

    expect(params).toEqual([
      "submission-1",
      "document-1",
      "reviewer-1",
    ]);
    expect(sql).toContain("JOIN event_submission_documents");
    expect(sql).toContain("d.id = $2");
    expect(sql).toContain("es.submitted_by <> $3");
    expect(sql).toContain("d.document_type = 'supporting_document'");
    expect(sql).toContain("d.storage_path");
    expect(sql).toContain("'submitted'");
    expect(sql).toContain("'under_review'");
    expect(sql).toContain("'changes_requested'");
    expect(sql).toContain("'resubmitted'");
  });

  it("does not retrieve reviewer documents for unauthorized users", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ eligible: false }] });

    await expect(
      getEventSubmissionSupportingDocumentForReviewer(
        "submission-1",
        "document-1",
        "member-1",
      ),
    ).resolves.toEqual({
      error: "REVIEWER_NOT_AUTHORIZED",
    });

    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it("returns null when the document does not belong to the submission", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ eligible: true }] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      getEventSubmissionSupportingDocumentForReviewer(
        "submission-1",
        "document-from-another-submission",
        "reviewer-1",
      ),
    ).resolves.toBeNull();
  });

  it("requires submission, document and reviewer IDs for document access", async () => {
    await expect(
      getEventSubmissionSupportingDocumentForReviewer(
        null,
        "document-1",
        "reviewer-1",
      ),
    ).rejects.toThrow("Submission ID is required.");

    await expect(
      getEventSubmissionSupportingDocumentForReviewer(
        "submission-1",
        null,
        "reviewer-1",
      ),
    ).rejects.toThrow("Document ID is required.");

    await expect(
      getEventSubmissionSupportingDocumentForReviewer(
        "submission-1",
        "document-1",
        null,
      ),
    ).rejects.toThrow("Reviewer user ID is required.");

    expect(db.query).not.toHaveBeenCalled();
  });

  it("requires both submission ID and reviewer ID for reviewer detail", async () => {
    await expect(
      getEventSubmissionForReviewer(null, "reviewer-1"),
    ).rejects.toThrow("Submission ID is required.");

    await expect(
      getEventSubmissionForReviewer("submission-1", null),
    ).rejects.toThrow("Reviewer user ID is required.");

    expect(db.query).not.toHaveBeenCalled();
  });
});

describe("Event submission review actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    db.query.mockResolvedValue({ rows: [] });
    db.client.query.mockResolvedValue({ rows: [] });

    db.withTransaction.mockImplementation(
      async (callback) => callback(db.client),
    );
  });

  it("records a non-exclusive review start", async () => {
    const updated = {
      id: "submission-1",
      status: "under_review",
    };

    db.client.query
      .mockResolvedValueOnce({
        rows: [{ email: "reviewer@example.org" }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "submission-1",
          submitted_by: "member-1",
          status: "submitted",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ already_decided: false }] })
      .mockResolvedValueOnce({ rows: [updated] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      startEventSubmissionReview("submission-1", "reviewer-1"),
    ).resolves.toEqual(updated);

    expect(db.client.query).toHaveBeenCalledTimes(5);

    const [authSql, authParams] = db.client.query.mock.calls[0];
    expect(authParams).toEqual(["reviewer-1"]);
    expect(authSql).toContain("user_roles");
    expect(authSql).toContain("leadership_roles");

    const [lockSql] = db.client.query.mock.calls[1];
    expect(lockSql).toContain("FOR UPDATE");

    const [updateSql, updateParams] = db.client.query.mock.calls[3];
    expect(updateSql).toContain("SET status = 'under_review'");
    expect(updateParams).toEqual(["submission-1"]);

    const [historySql, historyParams] = db.client.query.mock.calls[4];
    expect(historySql).toContain("INSERT INTO event_submission_reviews");
    expect(historyParams).toEqual([
      "submission-1",
      "reviewer-1",
      "reviewer@example.org",
      "started_review",
      "submitted",
      "under_review",
      null,
    ]);
  });

  it("allows another authorized reviewer to start an already-under-review submission", async () => {
    db.client.query
      .mockResolvedValueOnce({
        rows: [{ email: "chair@example.org" }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "submission-1",
          submitted_by: "member-1",
          status: "under_review",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ already_decided: false }] })
      .mockResolvedValueOnce({
        rows: [{ id: "submission-1", status: "under_review" }],
      })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      startEventSubmissionReview("submission-1", "chairperson-1"),
    ).resolves.toEqual({
      id: "submission-1",
      status: "under_review",
    });

    expect(db.client.query).toHaveBeenCalledTimes(5);
    expect(db.client.query.mock.calls[4][1][3]).toBe("started_review");
    expect(db.client.query.mock.calls[4][1][4]).toBe("under_review");
  });

  it("does not start a review for an unauthorized user", async () => {
    db.client.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      startEventSubmissionReview("submission-1", "member-1"),
    ).resolves.toEqual({
      error: "REVIEWER_NOT_AUTHORIZED",
    });

    expect(db.client.query).toHaveBeenCalledTimes(1);
  });

  it("prevents a reviewer from starting their own submission", async () => {
    db.client.query
      .mockResolvedValueOnce({
        rows: [{ email: "reviewer@example.org" }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "submission-1",
          submitted_by: "reviewer-1",
          status: "submitted",
        }],
      });

    await expect(
      startEventSubmissionReview("submission-1", "reviewer-1"),
    ).resolves.toEqual({
      error: "CANNOT_REVIEW_OWN_SUBMISSION",
    });

    expect(db.client.query).toHaveBeenCalledTimes(2);
  });

  it("does not start a review for a terminal submission", async () => {
    db.client.query
      .mockResolvedValueOnce({
        rows: [{ email: "reviewer@example.org" }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "submission-1",
          submitted_by: "member-1",
          status: "rejected",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ already_decided: false }] });

    await expect(
      startEventSubmissionReview("submission-1", "reviewer-1"),
    ).resolves.toEqual({
      error: "INVALID_STATUS",
      status: "rejected",
    });

    expect(db.client.query).toHaveBeenCalledTimes(3);
  });

  it("requires non-empty feedback before requesting changes", async () => {
    await expect(
      requestEventSubmissionChanges("submission-1", "reviewer-1", "   "),
    ).rejects.toThrow("Review feedback is required.");

    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it("rejects review feedback exceeding 3000 characters", async () => {
    await expect(
      requestEventSubmissionChanges(
        "submission-1",
        "reviewer-1",
        "x".repeat(3001),
      ),
    ).rejects.toThrow(
      "Review feedback must not exceed 3,000 characters.",
    );

    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it("requests changes and records reviewer feedback", async () => {
    const updated = {
      id: "submission-1",
      status: "changes_requested",
    };

    db.client.query
      .mockResolvedValueOnce({
        rows: [{ email: "publicity@example.org" }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "submission-1",
          submitted_by: "member-1",
          status: "under_review",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ already_decided: false }] })
      .mockResolvedValueOnce({ rows: [updated] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      requestEventSubmissionChanges(
        "submission-1",
        "reviewer-1",
        "Please clarify the event venue.",
      ),
    ).resolves.toEqual(updated);

    const [updateSql, updateParams] = db.client.query.mock.calls[3];
    expect(updateSql).toContain("status = 'changes_requested'");
    expect(updateSql).toContain("reviewed_by = $2");
    expect(updateParams).toEqual(["submission-1", "reviewer-1"]);

    const [historySql, historyParams] = db.client.query.mock.calls[4];
    expect(historySql).toContain("INSERT INTO event_submission_reviews");
    expect(historyParams).toEqual([
      "submission-1",
      "reviewer-1",
      "publicity@example.org",
      "changes_requested",
      "under_review",
      "changes_requested",
      "Please clarify the event venue.",
    ]);
  });

  it("does not request changes for a rejected submission", async () => {
    db.client.query
      .mockResolvedValueOnce({
        rows: [{ email: "reviewer@example.org" }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "submission-1",
          submitted_by: "member-1",
          status: "rejected",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ already_decided: false }] });

    await expect(
      requestEventSubmissionChanges(
        "submission-1",
        "reviewer-1",
        "Please revise the details.",
      ),
    ).resolves.toEqual({
      error: "INVALID_STATUS",
      status: "rejected",
    });

    expect(db.client.query).toHaveBeenCalledTimes(3);
  });

  it("requires a rejection reason", async () => {
    await expect(
      rejectEventSubmission("submission-1", "reviewer-1", " "),
    ).rejects.toThrow("A rejection reason is required.");

    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it("rejects reasons exceeding 3000 characters", async () => {
    await expect(
      rejectEventSubmission(
        "submission-1",
        "reviewer-1",
        "x".repeat(3001),
      ),
    ).rejects.toThrow(
      "Rejection reason must not exceed 3,000 characters.",
    );

    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it("rejects a submission and records the mandatory reason", async () => {
    const updated = {
      id: "submission-1",
      status: "rejected",
      rejection_reason: "The proposed venue is unsuitable.",
    };

    db.client.query
      .mockResolvedValueOnce({
        rows: [{ email: "chair@example.org" }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "submission-1",
          submitted_by: "member-1",
          status: "under_review",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ already_decided: false }] })
      .mockResolvedValueOnce({ rows: [updated] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      rejectEventSubmission(
        "submission-1",
        "reviewer-1",
        "The proposed venue is unsuitable.",
      ),
    ).resolves.toEqual(updated);

    const [updateSql, updateParams] = db.client.query.mock.calls[3];
    expect(updateSql).toContain("status = 'rejected'");
    expect(updateSql).toContain("rejection_reason = $3");
    expect(updateParams).toEqual([
      "submission-1",
      "reviewer-1",
      "The proposed venue is unsuitable.",
    ]);

    const [historySql, historyParams] = db.client.query.mock.calls[4];
    expect(historySql).toContain("INSERT INTO event_submission_reviews");
    expect(historyParams).toEqual([
      "submission-1",
      "reviewer-1",
      "chair@example.org",
      "rejected",
      "under_review",
      "rejected",
      "The proposed venue is unsuitable.",
    ]);
  });

  it("does not reject an already rejected submission again", async () => {
    db.client.query
      .mockResolvedValueOnce({
        rows: [{ email: "reviewer@example.org" }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "submission-1",
          submitted_by: "member-1",
          status: "rejected",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ already_decided: false }] });

    await expect(
      rejectEventSubmission(
        "submission-1",
        "reviewer-1",
        "Another rejection reason.",
      ),
    ).resolves.toEqual({
      error: "INVALID_STATUS",
      status: "rejected",
    });

    expect(db.client.query).toHaveBeenCalledTimes(3);
  });

  it("prevents a reviewer from taking a second substantive action in the same cycle", async () => {
    const actions = [
      () => startEventSubmissionReview("submission-1", "reviewer-1"),
      () => requestEventSubmissionChanges(
        "submission-1",
        "reviewer-1",
        "Please revise the venue.",
      ),
      () => rejectEventSubmission(
        "submission-1",
        "reviewer-1",
        "The proposed venue is unsuitable.",
      ),
    ];

    for (const action of actions) {
      db.client.query.mockReset();
      db.client.query
        .mockResolvedValueOnce({
          rows: [{ email: "reviewer@example.org" }],
        })
        .mockResolvedValueOnce({
          rows: [{
            id: "submission-1",
            submitted_by: "member-1",
            status: "under_review",
          }],
        })
        .mockResolvedValueOnce({ rows: [{ already_decided: true }] });

      await expect(action()).resolves.toEqual({
        error: "REVIEWER_ALREADY_DECIDED",
      });

      expect(db.client.query).toHaveBeenCalledTimes(3);
      expect(db.client.query.mock.calls[2][0]).toContain(
        "event_submission_reviews",
      );
      expect(
        db.client.query.mock.calls.some(([sql]) =>
          sql.includes("UPDATE event_submissions"),
        ),
      ).toBe(false);
    }
  });
  it("rejects unauthorized reviewers before changing a submission", async () => {
    db.client.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      rejectEventSubmission(
        "submission-1",
        "member-1",
        "A rejection reason.",
      ),
    ).resolves.toEqual({
      error: "REVIEWER_NOT_AUTHORIZED",
    });

    expect(db.client.query).toHaveBeenCalledTimes(1);
  });

  it("requires submission and reviewer IDs for review actions", async () => {
    await expect(
      startEventSubmissionReview(null, "reviewer-1"),
    ).rejects.toThrow("Submission ID is required.");

    await expect(
      requestEventSubmissionChanges(
        "submission-1",
        null,
        "Feedback",
      ),
    ).rejects.toThrow("Reviewer user ID is required.");

    await expect(
      rejectEventSubmission("submission-1", null, "Reason"),
    ).rejects.toThrow("Reviewer user ID is required.");

    expect(db.withTransaction).not.toHaveBeenCalled();
  });
});


describe("Event submission approval and publication", () => {
  const reviewerId = "reviewer-1";
  const submissionId = "submission-1";
  const eventId = "event-1";

  const submission = {
    id: submissionId,
    submitted_by: "member-1",
    status: "under_review",
    title: "Annual HOSA Reunion",
    description: "An alumni gathering.",
    starts_at: "2027-01-15T09:00:00.000Z",
    ends_at: "2027-01-15T17:00:00.000Z",
    timezone: "Africa/Kampala",
    venue: "Highway Secondary School",
    district: "Kassanda",
    latitude: 0.5,
    longitude: 31.2,
    capacity: 200,
    registration_deadline: "2027-01-10T21:00:00.000Z",
    publisher_type: "organisation",
    publisher_name: "Highway Old Students' Association",
    contact_phone: "+256700000000",
    contact_email: "events@example.org",
  };

  const event = {
    id: eventId,
    slug: "annual-hosa-reunion",
    title: submission.title,
    status: "published",
    starts_at: submission.starts_at,
    published_at: "2026-12-01T00:00:00.000Z",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    db.client.query.mockReset();
    db.withTransaction.mockImplementation(
      async (callback) => callback(db.client),
    );
  });

  function queueSuccessfulApproval({
    poster = "submission-1/poster.jpg",
    slugCollision = false,
    failSecondHistory = false,
  } = {}) {
    db.client.query
      .mockResolvedValueOnce({ rows: [{ email: "reviewer@example.org" }] })
      .mockResolvedValueOnce({
        rows: [{
          id: submissionId,
          submitted_by: submission.submitted_by,
          status: submission.status,
        }],
      })
      .mockResolvedValueOnce({ rows: [{ already_decided: false }] })
      .mockResolvedValueOnce({ rows: [submission] })
      .mockResolvedValueOnce({
        rows: poster ? [{ storage_path: poster }] : [],
      })
      .mockResolvedValueOnce({ rows: [] });

    if (slugCollision) {
      db.client.query.mockResolvedValueOnce({ rows: [] });
    }

    db.client.query.mockResolvedValueOnce({ rows: [event] })
      .mockResolvedValueOnce({
        rows: [{
          ...submission,
          status: "published",
          approved_event_id: eventId,
          reviewed_by: reviewerId,
        }],
      })
      .mockResolvedValueOnce({ rows: [] });

    if (failSecondHistory) {
      db.client.query.mockRejectedValueOnce(
        new Error("History insert failed."),
      );
    } else {
      db.client.query.mockResolvedValueOnce({ rows: [] });
    }
  }

  it("rejects an unauthorized reviewer before locking the submission", async () => {
    db.client.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      approveAndPublishEventSubmission(submissionId, "member-1"),
    ).resolves.toEqual({
      error: "REVIEWER_NOT_AUTHORIZED",
    });

    expect(db.client.query).toHaveBeenCalledTimes(1);
    expect(db.client.query.mock.calls[0][0]).toContain("leadership_roles");
  });

  it("prevents a submitter from approving their own submission", async () => {
    db.client.query
      .mockResolvedValueOnce({ rows: [{ email: "reviewer@example.org" }] })
      .mockResolvedValueOnce({
        rows: [{
          id: submissionId,
          submitted_by: reviewerId,
          status: "submitted",
        }],
      });

    await expect(
      approveAndPublishEventSubmission(submissionId, reviewerId),
    ).resolves.toEqual({
      error: "CANNOT_REVIEW_OWN_SUBMISSION",
    });

    expect(db.client.query).toHaveBeenCalledTimes(2);
  });

  it("prevents a reviewer who already decided in this cycle from approving", async () => {
    db.client.query
      .mockResolvedValueOnce({ rows: [{ email: "reviewer@example.org" }] })
      .mockResolvedValueOnce({
        rows: [{
          id: submissionId,
          submitted_by: "member-1",
          status: "under_review",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ already_decided: true }] });

    await expect(
      approveAndPublishEventSubmission(submissionId, reviewerId),
    ).resolves.toEqual({
      error: "REVIEWER_ALREADY_DECIDED",
    });

    expect(db.client.query).toHaveBeenCalledTimes(3);
    expect(db.client.query.mock.calls[2][0]).toContain(
      "event_submission_reviews",
    );
    expect(
      db.client.query.mock.calls.some(([sql]) =>
        sql.includes("INSERT INTO events"),
      ),
    ).toBe(false);
  });
  it("does not publish a submission in an invalid status", async () => {
    db.client.query
      .mockResolvedValueOnce({ rows: [{ email: "reviewer@example.org" }] })
      .mockResolvedValueOnce({
        rows: [{
          id: submissionId,
          submitted_by: "member-1",
          status: "rejected",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ already_decided: false }] });

    await expect(
      approveAndPublishEventSubmission(submissionId, reviewerId),
    ).resolves.toEqual({
      error: "INVALID_STATUS",
      status: "rejected",
    });

    expect(db.client.query).toHaveBeenCalledTimes(3);
  });

  it("creates and immediately publishes the event with approval and publication history", async () => {
    queueSuccessfulApproval();

    const result = await approveAndPublishEventSubmission(
      submissionId,
      reviewerId,
    );

    expect(result).toEqual({
      submission: expect.objectContaining({
        status: "published",
        approved_event_id: eventId,
        reviewed_by: reviewerId,
      }),
      event,
    });

    expect(db.withTransaction).toHaveBeenCalledTimes(1);

    const calls = db.client.query.mock.calls;

    expect(calls[0][0]).toContain("u.status = 'active'");
    expect(calls[1][0]).toContain("FOR UPDATE");
    expect(calls[4][0]).toContain("document_type = 'poster'");
    expect(calls[5][0]).toContain("pg_advisory_xact_lock");

    const eventInsert = calls.find(([sql]) =>
      sql.includes("INSERT INTO events"),
    );

    expect(eventInsert[0]).toContain("'published'");
    expect(eventInsert[0]).toContain("poster_storage_path");
    expect(eventInsert[1]).toContain("submission-1/poster.jpg");
    expect(eventInsert[1]).toContain("member-1");

    const historyCalls = calls.filter(([sql]) =>
      sql.includes("INSERT INTO event_submission_reviews"),
    );

    expect(historyCalls).toHaveLength(2);
    expect(historyCalls[0][1]).toEqual([
      submissionId,
      eventId,
      reviewerId,
      "reviewer@example.org",
      "approved",
      "under_review",
      "approved",
    ]);
    expect(historyCalls[1][1]).toEqual([
      submissionId,
      eventId,
      reviewerId,
      "reviewer@example.org",
      "published",
      "approved",
      "published",
    ]);
  });

  it("tries another slug when the original slug already exists", async () => {
    queueSuccessfulApproval({ slugCollision: true });

    await approveAndPublishEventSubmission(submissionId, reviewerId);

    const eventInserts = db.client.query.mock.calls.filter(([sql]) =>
      sql.includes("INSERT INTO events"),
    );

    expect(eventInserts).toHaveLength(2);
    expect(eventInserts[0][1][0]).toBe("annual-hosa-reunion");
    expect(eventInserts[1][1][0]).toBe("annual-hosa-reunion-2");
  });

  it("rolls back the transaction if publication history insertion fails", async () => {
    queueSuccessfulApproval({ failSecondHistory: true });

    await expect(
      approveAndPublishEventSubmission(submissionId, reviewerId),
    ).rejects.toThrow("History insert failed.");

    expect(db.withTransaction).toHaveBeenCalledTimes(1);

    const historyCalls = db.client.query.mock.calls.filter(([sql]) =>
      sql.includes("INSERT INTO event_submission_reviews"),
    );

    expect(historyCalls).toHaveLength(2);
  });

  it("requires both submission and reviewer IDs", async () => {
    await expect(
      approveAndPublishEventSubmission(null, reviewerId),
    ).rejects.toThrow("Submission ID is required.");

    await expect(
      approveAndPublishEventSubmission(submissionId, null),
    ).rejects.toThrow("Reviewer user ID is required.");

    expect(db.withTransaction).not.toHaveBeenCalled();
  });
});



describe("Event submission document metadata", () => {
  const submissionId = "submission-1";
  const userId = "member-1";
  const supportingDocument = {
    documentType: "supporting_document",
    originalName: "programme.pdf",
    storagePath: "submission-1/document-1.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: 1024,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    db.client.query.mockReset();
    db.withTransaction.mockImplementation(
      async (callback) => callback(db.client),
    );
  });

  it("adds supporting-document metadata for an owned draft", async () => {
    const document = {
      id: "document-1",
      submission_id: submissionId,
      document_type: "supporting_document",
    };

    db.client.query
      .mockResolvedValueOnce({ rows: [{ id: submissionId, status: "draft" }] })
      .mockResolvedValueOnce({ rows: [{ document_count: 2 }] })
      .mockResolvedValueOnce({ rows: [document] });

    await expect(
      addEventSubmissionDocument(submissionId, userId, supportingDocument),
    ).resolves.toEqual({
      document,
      replacedStoragePath: null,
    });

    expect(db.client.query).toHaveBeenCalledTimes(3);
    expect(db.client.query.mock.calls[0][0]).toContain("FOR UPDATE");
    expect(db.client.query.mock.calls[0][1]).toEqual([submissionId, userId]);
    expect(db.client.query.mock.calls[1][0]).toContain(
      "document_type = 'supporting_document'",
    );
    expect(db.client.query.mock.calls[2][0]).toContain(
      "INSERT INTO event_submission_documents",
    );
    expect(db.client.query.mock.calls[2][1]).toEqual([
      submissionId,
      userId,
      "supporting_document",
      "programme.pdf",
      "submission-1/document-1.pdf",
      "application/pdf",
      1024,
    ]);
  });

  it("refuses a fourth supporting document", async () => {
    db.client.query
      .mockResolvedValueOnce({ rows: [{ id: submissionId, status: "draft" }] })
      .mockResolvedValueOnce({ rows: [{ document_count: 3 }] });

    await expect(
      addEventSubmissionDocument(submissionId, userId, supportingDocument),
    ).resolves.toEqual({
      error: "DOCUMENT_LIMIT_REACHED",
    });

    expect(db.client.query).toHaveBeenCalledTimes(2);
    expect(db.client.query.mock.calls.some(([sql]) =>
      sql.includes("INSERT INTO event_submission_documents"),
    )).toBe(false);
  });

  it("does not add a document when the submission is not owned by the member", async () => {
    db.client.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      addEventSubmissionDocument(submissionId, userId, supportingDocument),
    ).resolves.toBeNull();

    expect(db.client.query).toHaveBeenCalledTimes(1);
  });

  it("rejects uploads to a submission that is no longer editable", async () => {
    db.client.query.mockResolvedValueOnce({
      rows: [{ id: submissionId, status: "submitted" }],
    });

    await expect(
      addEventSubmissionDocument(submissionId, userId, supportingDocument),
    ).resolves.toEqual({
      error: "INVALID_STATUS",
      status: "submitted",
    });

    expect(db.client.query).toHaveBeenCalledTimes(1);
  });

  it("replaces the existing poster metadata inside the transaction", async () => {
    const poster = {
      documentType: "poster",
      originalName: "reunion.webp",
      storagePath: "submission-1/new-poster.webp",
      mimeType: "image/webp",
      fileSizeBytes: 2048,
    };
    const document = {
      id: "poster-2",
      document_type: "poster",
    };

    db.client.query
      .mockResolvedValueOnce({ rows: [{ id: submissionId, status: "draft" }] })
      .mockResolvedValueOnce({
        rows: [{ storage_path: "submission-1/old-poster.png" }],
      })
      .mockResolvedValueOnce({ rows: [document] });

    await expect(
      addEventSubmissionDocument(submissionId, userId, poster),
    ).resolves.toEqual({
      document,
      replacedStoragePath: "submission-1/old-poster.png",
    });

    expect(db.client.query).toHaveBeenCalledTimes(3);
    expect(db.client.query.mock.calls[1][0]).toContain("DELETE FROM event_submission_documents");
    expect(db.client.query.mock.calls[1][0]).toContain(
      "document_type = 'poster'",
    );
    expect(db.client.query.mock.calls[2][0]).toContain(
      "INSERT INTO event_submission_documents",
    );
  });

  it("removes an owned attachment and returns its storage path", async () => {
    const removed = {
      id: "document-1",
      storage_path: "submission-1/document-1.pdf",
      document_type: "supporting_document",
    };

    db.client.query
      .mockResolvedValueOnce({ rows: [{ id: submissionId, status: "changes_requested" }] })
      .mockResolvedValueOnce({ rows: [removed] });

    await expect(
      removeEventSubmissionDocument(submissionId, "document-1", userId),
    ).resolves.toEqual(removed);

    expect(db.client.query).toHaveBeenCalledTimes(2);
    expect(db.client.query.mock.calls[0][0]).toContain("FOR UPDATE");
    expect(db.client.query.mock.calls[1][0]).toContain(
      "DELETE FROM event_submission_documents",
    );
    expect(db.client.query.mock.calls[1][1]).toEqual([
      "document-1",
      submissionId,
    ]);
  });

  it("does not remove a document when the submission is not owned by the member", async () => {
    db.client.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      removeEventSubmissionDocument(submissionId, "document-1", userId),
    ).resolves.toBeNull();

    expect(db.client.query).toHaveBeenCalledTimes(1);
  });

  it("does not remove documents from a submitted submission", async () => {
    db.client.query.mockResolvedValueOnce({
      rows: [{ id: submissionId, status: "submitted" }],
    });

    await expect(
      removeEventSubmissionDocument(submissionId, "document-1", userId),
    ).resolves.toEqual({
      error: "INVALID_STATUS",
      status: "submitted",
    });

    expect(db.client.query).toHaveBeenCalledTimes(1);
  });
});

describe("Event submission owner document retrieval", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns a document belonging to the member's editable draft", async () => {
    const document = {
      id: "document-1",
      submission_id: "submission-1",
      document_type: "supporting_document",
      original_filename: "programme.pdf",
      mime_type: "application/pdf",
      file_size_bytes: 1024,
      storage_path: "submission-1/document-1.pdf",
    };

    db.query.mockResolvedValueOnce({ rows: [document] });

    await expect(
      getMyEventSubmissionDocument(
        "submission-1",
        "document-1",
        "member-1",
      ),
    ).resolves.toEqual(document);

    expect(db.query).toHaveBeenCalledTimes(1);

    const [sql, params] = db.query.mock.calls[0];

    expect(sql).toContain("d.submission_id = es.id");
    expect(sql).toContain("es.submitted_by = $3");
    expect(sql).toContain("d.id = $2");
    expect(sql).toContain("d.storage_path");
    expect(sql).toContain("'draft'");
    expect(sql).toContain("'changes_requested'");
    expect(params).toEqual([
      "submission-1",
      "document-1",
      "member-1",
    ]);
  });

  it("does not retrieve another member's document", async () => {
    db.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      getMyEventSubmissionDocument(
        "submission-1",
        "document-1",
        "different-member",
      ),
    ).resolves.toBeNull();

    expect(db.query.mock.calls[0][0]).toContain(
      "es.submitted_by = $3",
    );
  });

  it("does not retrieve documents from submitted or reviewed submissions", async () => {
    db.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      getMyEventSubmissionDocument(
        "submission-1",
        "document-1",
        "member-1",
      ),
    ).resolves.toBeNull();

    const sql = db.query.mock.calls[0][0];
    expect(sql).toContain("es.status IN ('draft', 'changes_requested')");
  });

  it("does not retrieve a document belonging to another submission", async () => {
    db.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      getMyEventSubmissionDocument(
        "submission-1",
        "document-from-another-submission",
        "member-1",
      ),
    ).resolves.toBeNull();

    expect(db.query.mock.calls[0][0]).toContain(
      "d.submission_id = es.id",
    );
  });

  it("requires submission, document and member IDs", async () => {
    await expect(
      getMyEventSubmissionDocument(null, "document-1", "member-1"),
    ).rejects.toThrow("Submission ID is required.");

    await expect(
      getMyEventSubmissionDocument("submission-1", null, "member-1"),
    ).rejects.toThrow("Document ID is required.");

    await expect(
      getMyEventSubmissionDocument("submission-1", "document-1", null),
    ).rejects.toThrow("User ID is required.");

    expect(db.query).not.toHaveBeenCalled();
  });
});
