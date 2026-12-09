import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { AUDIT_ACTIONS } from "../src/services/auditActions.js";

const mocks = {
  getPublishedEventSupportingDocument: vi.fn(),
  getEventSubmissionSupportingDocumentForReviewer: vi.fn(),
  createEventSubmissionSignedUrl: vi.fn(),
  sanitizeEventSubmissionFilename: vi.fn(),
  auditLog: vi.fn(),
};

let downloadPublishedEventSupportingDocument;
let downloadEventSubmissionSupportingDocumentForReviewer;

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const SUBMISSION_ID = "44444444-4444-4444-8444-444444444444";
const REVIEWER_USER_ID = "33333333-3333-4333-8333-333333333333";
const STORAGE_PATH = `${DOCUMENT_ID}/supporting-document.pdf`;
const SIGNED_URL = "https://example.com/private-event-document";

const reviewerDocument = {
  id: DOCUMENT_ID,
  submission_id: SUBMISSION_ID,
  original_filename: "Event programme.pdf",
  storage_path: STORAGE_PATH,
  mime_type: "application/pdf",
  file_size_bytes: 1024,
};

const publishedDocument = {
  id: DOCUMENT_ID,
  original_filename: "Event programme.pdf",
  storage_path: STORAGE_PATH,
  mime_type: "application/pdf",
  file_size_bytes: 1024,
  event_id: EVENT_ID,
  event_slug: "hosa-annual-meeting",
};

beforeAll(async () => {
  vi.doMock("../src/models/eventModel.js", () => ({
    getPublishedEventSupportingDocument:
      mocks.getPublishedEventSupportingDocument,
  }));

  vi.doMock("../src/models/eventSubmissionModel.js", () => ({
    getEventSubmissionSupportingDocumentForReviewer:
      mocks.getEventSubmissionSupportingDocumentForReviewer,
  }));

  vi.doMock("../src/services/eventSubmissionFileService.js", () => ({
    createEventSubmissionSignedUrl:
      mocks.createEventSubmissionSignedUrl,
    sanitizeEventSubmissionFilename:
      mocks.sanitizeEventSubmissionFilename,
  }));

  vi.doMock("../src/services/auditService.js", () => ({
    auditLog: mocks.auditLog,
  }));

  ({
    downloadPublishedEventSupportingDocument,
    downloadEventSubmissionSupportingDocumentForReviewer,
  } = await import(
    "../src/controllers/eventSubmissionDocumentController.js"
  ));
});

function createMocks({
  status = "active",
  membershipApproved = true,
  slug = "hosa-annual-meeting",
  documentId = DOCUMENT_ID,
} = {}) {
  const req = {
    params: { slug, documentId },
    user: {
      id: "33333333-3333-4333-8333-333333333333",
      status,
      membership_approved_at: membershipApproved
        ? new Date("2026-01-01")
        : null,
    },
  };

  const res = {
    status: vi.fn().mockReturnThis(),
    type: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    redirect: vi.fn().mockReturnThis(),
  };

  return { req, res, next: vi.fn() };
}

function createReviewerMocks({
  submissionId = SUBMISSION_ID,
  documentId = DOCUMENT_ID,
} = {}) {
  const req = {
    params: { id: submissionId, documentId },
    user: { id: REVIEWER_USER_ID },
  };

  const res = {
    status: vi.fn().mockReturnThis(),
    type: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    redirect: vi.fn().mockReturnThis(),
  };

  return { req, res, next: vi.fn() };
}

describe("Published event supporting document controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getPublishedEventSupportingDocument.mockResolvedValue(
      publishedDocument,
    );

    mocks.getEventSubmissionSupportingDocumentForReviewer.mockResolvedValue(
      reviewerDocument,
    );

    mocks.sanitizeEventSubmissionFilename.mockReturnValue(
      "Event programme.pdf",
    );

    mocks.createEventSubmissionSignedUrl.mockResolvedValue(SIGNED_URL);
    mocks.auditLog.mockResolvedValue(undefined);
  });

  it("authorizes an active approved member and redirects to a signed download URL", async () => {
    const { req, res, next } = createMocks();

    await downloadPublishedEventSupportingDocument(req, res, next);

    expect(
      mocks.getPublishedEventSupportingDocument,
    ).toHaveBeenCalledWith("hosa-annual-meeting", DOCUMENT_ID);

    expect(
      mocks.sanitizeEventSubmissionFilename,
    ).toHaveBeenCalledWith("Event programme.pdf");

    expect(
      mocks.createEventSubmissionSignedUrl,
    ).toHaveBeenCalledWith(
      STORAGE_PATH,
      "Event programme.pdf",
    );

    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        req,
        action: AUDIT_ACTIONS.EVENT_SUPPORTING_DOCUMENT_DOWNLOAD,
        targetType: "event_submission_document",
        targetId: DOCUMENT_ID,
        metadata: {
          eventId: EVENT_ID,
          eventSlug: "hosa-annual-meeting",
          mimeType: "application/pdf",
        },
      }),
    );

    expect(res.set).toHaveBeenCalledWith({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });

    expect(res.redirect).toHaveBeenCalledWith(302, SIGNED_URL);
    expect(next).not.toHaveBeenCalled();
  });

  it("denies a member whose account is not active", async () => {
    const { req, res, next } = createMocks({
      status: "suspended",
    });

    await downloadPublishedEventSupportingDocument(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.type).toHaveBeenCalledWith("text/plain");
    expect(res.send).toHaveBeenCalledWith("Access denied.");
    expect(mocks.getPublishedEventSupportingDocument).not.toHaveBeenCalled();
    expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("denies a member whose membership has not been approved", async () => {
    const { req, res, next } = createMocks({
      membershipApproved: false,
    });

    await downloadPublishedEventSupportingDocument(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.getPublishedEventSupportingDocument).not.toHaveBeenCalled();
    expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects a malformed document UUID before querying the model", async () => {
    const { req, res, next } = createMocks({
      documentId: "not-a-uuid",
    });

    await downloadPublishedEventSupportingDocument(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith("Document not found.");
    expect(mocks.getPublishedEventSupportingDocument).not.toHaveBeenCalled();
    expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an empty event slug before querying the model", async () => {
    const { req, res, next } = createMocks({
      slug: "   ",
    });

    await downloadPublishedEventSupportingDocument(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.getPublishedEventSupportingDocument).not.toHaveBeenCalled();
    expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("returns not found when the document is not attached to a published event", async () => {
    mocks.getPublishedEventSupportingDocument.mockResolvedValueOnce(null);

    const { req, res, next } = createMocks();

    await downloadPublishedEventSupportingDocument(req, res, next);

    expect(mocks.getPublishedEventSupportingDocument).toHaveBeenCalledWith(
      "hosa-annual-meeting",
      DOCUMENT_ID,
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith("Document not found.");
    expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("passes signed URL generation errors to Express error handling", async () => {
    const error = new Error("Storage unavailable");
    mocks.createEventSubmissionSignedUrl.mockRejectedValueOnce(error);

    const { req, res, next } = createMocks();

    await downloadPublishedEventSupportingDocument(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("passes model lookup errors to Express error handling", async () => {
    const error = new Error("Database unavailable");
    mocks.getPublishedEventSupportingDocument.mockRejectedValueOnce(error);

    const { req, res, next } = createMocks();

    await downloadPublishedEventSupportingDocument(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
  });
});
describe("Reviewer event submission supporting document controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getEventSubmissionSupportingDocumentForReviewer.mockResolvedValue(
      reviewerDocument,
    );

    mocks.sanitizeEventSubmissionFilename.mockReturnValue(
      "Event programme.pdf",
    );

    mocks.createEventSubmissionSignedUrl.mockResolvedValue(SIGNED_URL);
    mocks.auditLog.mockResolvedValue(undefined);
  });

  it("authorizes an eligible reviewer and redirects to a signed download URL", async () => {
    const { req, res, next } = createReviewerMocks();

    await downloadEventSubmissionSupportingDocumentForReviewer(
      req,
      res,
      next,
    );

    expect(
      mocks.getEventSubmissionSupportingDocumentForReviewer,
    ).toHaveBeenCalledWith(
      SUBMISSION_ID,
      DOCUMENT_ID,
      REVIEWER_USER_ID,
    );

    expect(
      mocks.sanitizeEventSubmissionFilename,
    ).toHaveBeenCalledWith("Event programme.pdf");

    expect(
      mocks.createEventSubmissionSignedUrl,
    ).toHaveBeenCalledWith(STORAGE_PATH, "Event programme.pdf");

    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        req,
        action: AUDIT_ACTIONS.EVENT_SUBMISSION_REVIEW_DOCUMENT_DOWNLOAD,
        targetType: "event_submission_document",
        targetId: DOCUMENT_ID,
        metadata: {
          submissionId: SUBMISSION_ID,
          mimeType: "application/pdf",
        },
      }),
    );

    expect(res.set).toHaveBeenCalledWith({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });

    expect(res.redirect).toHaveBeenCalledWith(302, SIGNED_URL);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects malformed submission or document UUIDs before querying the model", async () => {
    for (const params of [
      { submissionId: "not-a-uuid", documentId: DOCUMENT_ID },
      { submissionId: SUBMISSION_ID, documentId: "not-a-uuid" },
    ]) {
      const { req, res, next } = createReviewerMocks({
        submissionId: params.submissionId,
        documentId: params.documentId,
      });

      await downloadEventSubmissionSupportingDocumentForReviewer(
        req,
        res,
        next,
      );

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.send).toHaveBeenCalledWith("Document not found.");
      expect(
        mocks.getEventSubmissionSupportingDocumentForReviewer,
      ).not.toHaveBeenCalled();
      expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("denies a user who is not an eligible reviewer", async () => {
    mocks.getEventSubmissionSupportingDocumentForReviewer.mockResolvedValueOnce({
      error: "REVIEWER_NOT_AUTHORIZED",
    });

    const { req, res, next } = createReviewerMocks();

    await downloadEventSubmissionSupportingDocumentForReviewer(
      req,
      res,
      next,
    );

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.send).toHaveBeenCalledWith("Access denied.");
    expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("returns not found when the document is unavailable to the reviewer", async () => {
    mocks.getEventSubmissionSupportingDocumentForReviewer.mockResolvedValueOnce(
      null,
    );

    const { req, res, next } = createReviewerMocks();

    await downloadEventSubmissionSupportingDocumentForReviewer(
      req,
      res,
      next,
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith("Document not found.");
    expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("passes model lookup errors to Express error handling", async () => {
    const error = new Error("Database unavailable");

    mocks.getEventSubmissionSupportingDocumentForReviewer.mockRejectedValueOnce(
      error,
    );

    const { req, res, next } = createReviewerMocks();

    await downloadEventSubmissionSupportingDocumentForReviewer(
      req,
      res,
      next,
    );

    expect(next).toHaveBeenCalledWith(error);
    expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
  });

  it("passes signed URL generation errors to Express error handling", async () => {
    const error = new Error("Storage unavailable");
    mocks.createEventSubmissionSignedUrl.mockRejectedValueOnce(error);

    const { req, res, next } = createReviewerMocks();

    await downloadEventSubmissionSupportingDocumentForReviewer(
      req,
      res,
      next,
    );

    expect(next).toHaveBeenCalledWith(error);
    expect(res.redirect).not.toHaveBeenCalled();
  });
});