import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addEventSubmissionDocument: vi.fn(),
  addEventSubmissionDocumentWithUploadToken: vi.fn(),
  createEventSubmissionUploadToken: vi.fn(),
  createEventSubmissionSignedUpload: vi.fn(),
  verifyEventSubmissionSignedUpload: vi.fn(),
  createEventSubmissionDraft: vi.fn(),
  getMyEventSubmission: vi.fn(),
  getMyEventSubmissionDocument: vi.fn(),
  listMyEventSubmissions: vi.fn(),
  removeEventSubmissionDocument: vi.fn(),
  resubmitEventSubmission: vi.fn(),
  submitEventSubmission: vi.fn(),
  updateEventSubmissionDraft: vi.fn(),
  safeParse: vi.fn(),
  flattenZodError: vi.fn(),
  normalizeEventSubmissionFields: vi.fn(),
  cleanupEventSubmissionFile: vi.fn(),
  createEventSubmissionSignedUrl: vi.fn(),
  sanitizeEventSubmissionFilename: vi.fn(),
  uploadEventSubmissionFile: vi.fn(),
  auditLog: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("../src/models/eventSubmissionModel.js", () => ({
  addEventSubmissionDocument: mocks.addEventSubmissionDocument,
  addEventSubmissionDocumentWithUploadToken: mocks.addEventSubmissionDocumentWithUploadToken,
  createEventSubmissionUploadToken: mocks.createEventSubmissionUploadToken,
  createEventSubmissionDraft: mocks.createEventSubmissionDraft,
  getMyEventSubmission: mocks.getMyEventSubmission,
  getMyEventSubmissionDocument: mocks.getMyEventSubmissionDocument,
  listMyEventSubmissions: mocks.listMyEventSubmissions,
  removeEventSubmissionDocument: mocks.removeEventSubmissionDocument,
  resubmitEventSubmission: mocks.resubmitEventSubmission,
  submitEventSubmission: mocks.submitEventSubmission,
  updateEventSubmissionDraft: mocks.updateEventSubmissionDraft,
}));

vi.mock("../src/validators/eventSubmissionValidators.js", () => ({
  eventSubmissionSchema: { safeParse: mocks.safeParse },
  flattenZodError: mocks.flattenZodError,
  normalizeEventSubmissionFields: mocks.normalizeEventSubmissionFields,
}));

vi.mock("../src/services/eventSubmissionFileService.js", () => ({
  cleanupEventSubmissionFile: mocks.cleanupEventSubmissionFile,
  createEventSubmissionSignedUrl: mocks.createEventSubmissionSignedUrl,
  createEventSubmissionSignedUpload: mocks.createEventSubmissionSignedUpload,
  verifyEventSubmissionSignedUpload: mocks.verifyEventSubmissionSignedUpload,
  sanitizeEventSubmissionFilename: mocks.sanitizeEventSubmissionFilename,
  uploadEventSubmissionFile: mocks.uploadEventSubmissionFile,
}));

vi.mock("../src/services/auditService.js", () => ({
  auditLog: mocks.auditLog,
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: { error: mocks.loggerError },
}));

import {
  createMemberEventSubmission,
  createMemberEventSubmissionDirect,
  updateMemberEventSubmissionDirect,
  signMemberEventSubmissionUpload,
  completeMemberEventSubmissionUpload,
  downloadMemberEventSubmissionDocument,
  removeMemberEventSubmissionDocument,
  resubmitMemberEventSubmission,
  showEditMemberEventSubmission,
  showMemberEventSubmission,
  showNewEventSubmissionForm,
  submitMemberEventSubmission,
  updateMemberEventSubmission,
  uploadMemberEventSubmissionDocuments,
} from "../src/controllers/memberEventSubmissionController.js";

import { AUDIT_ACTIONS } from "../src/services/auditActions.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const SUBMISSION_ID = "22222222-2222-4222-8222-222222222222";
const DOCUMENT_ID = "33333333-3333-4333-8333-333333333333";
const STORAGE_PATH = `${SUBMISSION_ID}/${DOCUMENT_ID}.pdf`;
const SIGNED_URL = "https://example.com/private-event-document";

const VALID_FIELDS = {
  title: "HOSA Annual Meeting",
  starts_at: "2027-01-15T10:00",
  publisher_type: "organisation",
  publisher_name: "HOSA",
  contact_phone: "+256700000000",
};

const NORMALIZED_FIELDS = {
  title: "HOSA Annual Meeting",
  starts_at: "2027-01-15T07:00:00.000Z",
  timezone: "Africa/Kampala",
};

function request({ body = {}, params = {}, files = {} } = {}) {
  return {
    body,
    params: { id: SUBMISSION_ID, documentId: DOCUMENT_ID, ...params },
    files,
    user: { id: USER_ID, email: "member@example.com" },
    flash: vi.fn(),
  };
}

function response() {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
    render: vi.fn(),
    redirect: vi.fn(),
    type: vi.fn(),
    send: vi.fn(),
    set: vi.fn(),
  };

  for (const method of ["status", "type", "send", "set", "redirect", "json"]) {
    res[method].mockReturnValue(res);
  }

  return res;
}

function submission(overrides = {}) {
  return {
    id: SUBMISSION_ID,
    submitted_by: USER_ID,
    title: "HOSA Annual Meeting",
    status: "draft",
    timezone: "Africa/Kampala",
    starts_at: "2027-01-15T07:00:00.000Z",
    ends_at: null,
    registration_deadline: null,
    capacity: null,
    latitude: null,
    longitude: null,
    description: "",
    venue: "",
    district: "",
    contact_email: "",
    documents: [],
    history: [],
    ...overrides,
  };
}

function file(overrides = {}) {
  return {
    buffer: Buffer.from("test file"),
    originalname: "programme.pdf",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();

  mocks.safeParse.mockReturnValue({
    success: true,
    data: VALID_FIELDS,
  });

  mocks.flattenZodError.mockReturnValue({
    fieldErrors: { title: "Required" },
    formErrors: [],
  });

  mocks.normalizeEventSubmissionFields.mockReturnValue(NORMALIZED_FIELDS);
  mocks.createEventSubmissionDraft.mockResolvedValue({ id: SUBMISSION_ID });
  mocks.getMyEventSubmission.mockResolvedValue(submission());
  mocks.updateEventSubmissionDraft.mockResolvedValue({ id: SUBMISSION_ID });
  mocks.submitEventSubmission.mockResolvedValue({
    id: SUBMISSION_ID,
    status: "submitted",
  });
  mocks.resubmitEventSubmission.mockResolvedValue({
    id: SUBMISSION_ID,
    status: "resubmitted",
  });
  mocks.addEventSubmissionDocument.mockResolvedValue({
    document: { id: DOCUMENT_ID },
    replacedStoragePath: null,
  });
  mocks.createEventSubmissionUploadToken.mockResolvedValue({
    nonce: "44444444-4444-4444-8444-444444444444",
  });
  mocks.createEventSubmissionSignedUpload.mockResolvedValue({
    signedUrl: "https://storage.example/signed-upload",
    manifest: "signed-upload-manifest",
    nonce: "44444444-4444-4444-8444-444444444444",
    expiresAt: 1893456000,
    expiresIn: 600,
  });
  mocks.verifyEventSubmissionSignedUpload.mockResolvedValue({
    storagePath: STORAGE_PATH,
    nonce: "44444444-4444-4444-8444-444444444444",
    originalName: "programme.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: 1024,
    documentType: "supporting_document",
  });
  mocks.addEventSubmissionDocumentWithUploadToken.mockResolvedValue({
    document: { id: DOCUMENT_ID },
    replacedStoragePath: null,
  });
  mocks.uploadEventSubmissionFile.mockResolvedValue({
    storagePath: STORAGE_PATH,
    originalName: "programme.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: 1024,
    documentType: "supporting_document",
  });
  mocks.cleanupEventSubmissionFile.mockResolvedValue(undefined);
  mocks.removeEventSubmissionDocument.mockResolvedValue({
    id: DOCUMENT_ID,
    storage_path: STORAGE_PATH,
  });
  mocks.getMyEventSubmissionDocument.mockResolvedValue({
    id: DOCUMENT_ID,
    original_filename: "programme.pdf",
    storage_path: STORAGE_PATH,
    document_type: "supporting_document",
    mime_type: "application/pdf",
    file_size_bytes: 1024,
  });
  mocks.sanitizeEventSubmissionFilename.mockReturnValue("programme.pdf");
  mocks.createEventSubmissionSignedUrl.mockResolvedValue(SIGNED_URL);
  mocks.auditLog.mockResolvedValue(undefined);
});

describe("Member event submission controller", () => {
  it("renders the new submission form", () => {
    const res = response();

    showNewEventSubmissionForm(request(), res);

    expect(res.render).toHaveBeenCalledWith(
      "submissions/event-form",
      expect.objectContaining({
        isEditing: false,
        layout: "layouts/app",
      }),
    );
  });

  it("renders validation errors without creating a draft", async () => {
    const req = request({ body: { title: "" } });
    const res = response();

    mocks.safeParse.mockReturnValue({
      success: false,
      error: { issues: [] },
    });

    await createMemberEventSubmission(req, res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.render).toHaveBeenCalledWith(
      "submissions/event-form",
      expect.objectContaining({
        fieldErrors: { title: "Required" },
      }),
    );
    expect(mocks.createEventSubmissionDraft).not.toHaveBeenCalled();
  });

  it("creates a draft and redirects to its detail page", async () => {
    const req = request({ body: VALID_FIELDS });
    const res = response();
    const next = vi.fn();

    await createMemberEventSubmission(req, res, next);

    expect(mocks.createEventSubmissionDraft).toHaveBeenCalledWith(
      NORMALIZED_FIELDS,
      USER_ID,
    );
    expect(res.redirect).toHaveBeenCalledWith(
      `/dashboard/event-submissions/${SUBMISSION_ID}`,
    );
    expect(req.flash).toHaveBeenCalledWith(
      "success",
      expect.stringMatching(/draft has been created/i),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("cleans up an uploaded file when the three-document limit is reached", async () => {
    const req = request({
      body: VALID_FIELDS,
      files: { supporting_documents: [file()] },
    });
    const res = response();

    mocks.addEventSubmissionDocument.mockResolvedValue({
      error: "DOCUMENT_LIMIT_REACHED",
    });

    await createMemberEventSubmission(req, res, vi.fn());

    expect(mocks.cleanupEventSubmissionFile).toHaveBeenCalledWith(STORAGE_PATH);
    expect(res.redirect).toHaveBeenCalledWith(
      `/dashboard/event-submissions/${SUBMISSION_ID}/edit`,
    );
    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringMatching(/no more than three supporting documents/i),
    );
  });

  it("cleans up the previous poster after a successful replacement", async () => {
    const oldPath = `${SUBMISSION_ID}/old-poster.png`;
    const req = request({
      body: VALID_FIELDS,
      files: { poster: [file({ originalname: "poster.png" })] },
    });
    const res = response();

    mocks.addEventSubmissionDocument.mockResolvedValue({
      document: { id: DOCUMENT_ID },
      replacedStoragePath: oldPath,
    });

    await createMemberEventSubmission(req, res, vi.fn());

    expect(mocks.cleanupEventSubmissionFile).toHaveBeenCalledWith(oldPath);
    expect(res.redirect).toHaveBeenCalledWith(
      `/dashboard/event-submissions/${SUBMISSION_ID}`,
    );
  });

  it("passes draft creation errors to the error handler", async () => {
    const req = request({ body: VALID_FIELDS });
    const res = response();
    const next = vi.fn();
    const error = new Error("Database unavailable");

    mocks.createEventSubmissionDraft.mockRejectedValue(error);

    await createMemberEventSubmission(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(mocks.loggerError).toHaveBeenCalledOnce();
  });

  it("shows an owned submission and enables editing for a draft", async () => {
    const res = response();

    await showMemberEventSubmission(request(), res, vi.fn());

    expect(mocks.getMyEventSubmission).toHaveBeenCalledWith(
      SUBMISSION_ID,
      USER_ID,
    );
    expect(res.render).toHaveBeenCalledWith(
      "submissions/event-detail",
      expect.objectContaining({
        canEdit: true,
        submission: expect.objectContaining({ status: "draft" }),
      }),
    );
  });

  it("returns 404 for an invalid submission ID", async () => {
    const res = response();

    await showMemberEventSubmission(
      request({ params: { id: "invalid-id" } }),
      res,
      vi.fn(),
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.getMyEventSubmission).not.toHaveBeenCalled();
  });

  it("does not expose a submission that is not owned by the member", async () => {
    const res = response();
    mocks.getMyEventSubmission.mockResolvedValue(null);

    await showMemberEventSubmission(request(), res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.render).toHaveBeenCalledWith(
      "public/500",
      expect.objectContaining({ statusCode: 404 }),
    );
  });

  it("prevents editing a submission that is no longer editable", async () => {
    const req = request();
    const res = response();

    mocks.getMyEventSubmission.mockResolvedValue(
      submission({ status: "submitted" }),
    );

    await showEditMemberEventSubmission(req, res, vi.fn());

    expect(res.redirect).toHaveBeenCalledWith(
      `/dashboard/event-submissions/${SUBMISSION_ID}`,
    );
    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringMatching(/can no longer be edited/i),
    );
  });

  it("preserves local datetime values when update validation fails", async () => {
    const req = request({
      body: { ...VALID_FIELDS, starts_at: "2027-01-15T10:00" },
    });
    const res = response();

    mocks.safeParse.mockReturnValue({
      success: false,
      error: { issues: [] },
    });

    await updateMemberEventSubmission(req, res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.render).toHaveBeenCalledWith(
      "submissions/event-form",
      expect.objectContaining({
        isEditing: true,
        values: expect.objectContaining({
          starts_at: "2027-01-15T10:00",
        }),
      }),
    );
    expect(mocks.updateEventSubmissionDraft).not.toHaveBeenCalled();
  });

  it("updates an editable submission", async () => {
    const req = request({ body: VALID_FIELDS });
    const res = response();

    await updateMemberEventSubmission(req, res, vi.fn());

    expect(mocks.updateEventSubmissionDraft).toHaveBeenCalledWith(
      SUBMISSION_ID,
      USER_ID,
      NORMALIZED_FIELDS,
    );
    expect(res.redirect).toHaveBeenCalledWith(
      `/dashboard/event-submissions/${SUBMISSION_ID}`,
    );
  });

  it("submits a draft for review", async () => {
    const req = request();
    const res = response();

    await submitMemberEventSubmission(req, res, vi.fn());

    expect(mocks.submitEventSubmission).toHaveBeenCalledWith(
      SUBMISSION_ID,
      USER_ID,
    );
    expect(res.redirect).toHaveBeenCalledWith(
      `/dashboard/event-submissions/${SUBMISSION_ID}`,
    );
  });

  it("rejects invalid submission IDs before submitting", async () => {
    const res = response();

    await submitMemberEventSubmission(
      request({ params: { id: "invalid-id" } }),
      res,
      vi.fn(),
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.submitEventSubmission).not.toHaveBeenCalled();
  });

  it("trims resubmission comments and converts empty comments to null", async () => {
    const req = request({
      body: { comments: "   Corrections completed.   " },
    });
    const res = response();

    await resubmitMemberEventSubmission(req, res, vi.fn());

    expect(mocks.resubmitEventSubmission).toHaveBeenCalledWith(
      SUBMISSION_ID,
      USER_ID,
      "Corrections completed.",
    );

    mocks.resubmitEventSubmission.mockClear();

    await resubmitMemberEventSubmission(
      request({ body: { comments: "   " } }),
      response(),
      vi.fn(),
    );

    expect(mocks.resubmitEventSubmission).toHaveBeenCalledWith(
      SUBMISSION_ID,
      USER_ID,
      null,
    );
  });

  it("rejects resubmission comments longer than 3,000 characters", async () => {
    const req = request({ body: { comments: "x".repeat(3001) } });
    const res = response();

    await resubmitMemberEventSubmission(req, res, vi.fn());

    expect(mocks.resubmitEventSubmission).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith(
      `/dashboard/event-submissions/${SUBMISSION_ID}`,
    );
    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringMatching(/3,000 characters/i),
    );
  });

  it("handles the document limit during a separate attachment upload", async () => {
    const req = request({
      files: { supporting_documents: [file()] },
    });
    const res = response();

    mocks.addEventSubmissionDocument.mockResolvedValue({
      error: "DOCUMENT_LIMIT_REACHED",
    });

    await uploadMemberEventSubmissionDocuments(req, res, vi.fn());

    expect(mocks.cleanupEventSubmissionFile).toHaveBeenCalledWith(STORAGE_PATH);
    expect(res.redirect).toHaveBeenCalledWith(
      `/dashboard/event-submissions/${SUBMISSION_ID}/edit`,
    );
  });

  it("asks the member to select a file when no attachment was uploaded", async () => {
    const req = request();
    const res = response();

    await uploadMemberEventSubmissionDocuments(req, res, vi.fn());

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringMatching(/select a poster or supporting document/i),
    );
  });

  it("removes an attachment and cleans up its private storage object", async () => {
    const req = request();
    const res = response();

    await removeMemberEventSubmissionDocument(req, res, vi.fn());

    expect(mocks.removeEventSubmissionDocument).toHaveBeenCalledWith(
      SUBMISSION_ID,
      DOCUMENT_ID,
      USER_ID,
    );
    expect(mocks.cleanupEventSubmissionFile).toHaveBeenCalledWith(STORAGE_PATH);
    expect(res.redirect).toHaveBeenCalledWith(
      `/dashboard/event-submissions/${SUBMISSION_ID}/edit`,
    );
  });

  it("does not delete storage when the model reports an invalid state", async () => {
    const req = request();
    const res = response();

    mocks.removeEventSubmissionDocument.mockResolvedValue({
      error: "INVALID_STATUS",
    });

    await removeMemberEventSubmissionDocument(req, res, vi.fn());

    expect(mocks.cleanupEventSubmissionFile).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith(
      `/dashboard/event-submissions/${SUBMISSION_ID}/edit`,
    );
  });

  it("creates an authorized signed download URL and records an audit event", async () => {
    const req = request();
    const res = response();

    await downloadMemberEventSubmissionDocument(req, res, vi.fn());

    expect(mocks.getMyEventSubmissionDocument).toHaveBeenCalledWith(
      SUBMISSION_ID,
      DOCUMENT_ID,
      USER_ID,
    );
    expect(mocks.createEventSubmissionSignedUrl).toHaveBeenCalledWith(
      STORAGE_PATH,
      "programme.pdf",
    );
    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        req,
        action: AUDIT_ACTIONS.EVENT_SUBMISSION_MEMBER_DOCUMENT_DOWNLOAD,
        targetType: "event_submission_document",
        targetId: DOCUMENT_ID,
        metadata: {
          submissionId: SUBMISSION_ID,
          documentType: "supporting_document",
          mimeType: "application/pdf",
          fileSizeBytes: 1024,
        },
      }),
    );
    expect(res.set).toHaveBeenCalledWith({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    expect(res.redirect).toHaveBeenCalledWith(302, SIGNED_URL);
  });

  it("does not create a signed URL when ownership authorization fails", async () => {
    const res = response();
    mocks.getMyEventSubmissionDocument.mockResolvedValue(null);

    await downloadMemberEventSubmissionDocument(request(), res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.createEventSubmissionSignedUrl).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
  });

  it("passes download errors to the error handler", async () => {
    const next = vi.fn();
    const error = new Error("Storage unavailable");

    mocks.createEventSubmissionSignedUrl.mockRejectedValue(error);

    await downloadMemberEventSubmissionDocument(
      request(),
      response(),
      next,
    );

    expect(next).toHaveBeenCalledWith(error);
  });
  describe("Direct event submission uploads", () => {
    it("creates a draft and returns its ID as JSON", async () => {
      const req = request({ body: VALID_FIELDS });
      const res = response();

      await createMemberEventSubmissionDirect(req, res);

      expect(mocks.createEventSubmissionDraft).toHaveBeenCalledWith(
        NORMALIZED_FIELDS,
        USER_ID,
      );
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        submission: { id: SUBMISSION_ID },
      });
    });

    it("returns validation errors without creating a draft", async () => {
      const req = request();
      const res = response();

      mocks.safeParse.mockReturnValue({
        success: false,
        error: { issues: [] },
      });

      await createMemberEventSubmissionDirect(req, res);

      expect(mocks.createEventSubmissionDraft).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalled();
    });

    it("updates an owned editable draft", async () => {
      const req = request({ body: VALID_FIELDS });
      const res = response();

      await updateMemberEventSubmissionDirect(req, res);

      expect(mocks.getMyEventSubmission).toHaveBeenCalledWith(
        SUBMISSION_ID,
        USER_ID,
      );
      expect(mocks.updateEventSubmissionDraft).toHaveBeenCalledWith(
        SUBMISSION_ID,
        USER_ID,
        NORMALIZED_FIELDS,
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        submission: { id: SUBMISSION_ID },
      });
    });

    it("does not update a submission that the member does not own", async () => {
      const req = request({ body: VALID_FIELDS });
      const res = response();

      mocks.getMyEventSubmission.mockResolvedValue(null);

      await updateMemberEventSubmissionDirect(req, res);

      expect(mocks.updateEventSubmissionDraft).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it("creates a signed upload and registers its one-time token", async () => {
      const req = request({
        body: {
          originalName: "programme.pdf",
          documentType: "supporting_document",
          fileSizeBytes: 1024,
        },
      });
      const res = response();

      await signMemberEventSubmissionUpload(req, res);

      expect(mocks.createEventSubmissionSignedUpload).toHaveBeenCalledWith({
        submissionId: SUBMISSION_ID,
        userId: USER_ID,
        originalName: "programme.pdf",
        documentType: "supporting_document",
        fileSizeBytes: 1024,
      });

      expect(mocks.createEventSubmissionUploadToken).toHaveBeenCalledWith(
        expect.objectContaining({
          nonce: "44444444-4444-4444-8444-444444444444",
          submissionId: SUBMISSION_ID,
          userId: USER_ID,
        }),
      );

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          signedUrl: "https://storage.example/signed-upload",
          manifest: "signed-upload-manifest",
          expiresIn: 600,
        }),
      );
    });

    it("rejects invalid upload metadata before issuing a signed URL", async () => {
      const req = request({
        body: {
          originalName: "",
          documentType: "unknown",
          fileSizeBytes: -1,
        },
      });
      const res = response();

      await signMemberEventSubmissionUpload(req, res);

      expect(mocks.createEventSubmissionSignedUpload).not.toHaveBeenCalled();
      expect(mocks.createEventSubmissionUploadToken).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(400);
    });

    it("does not return a signed URL if token registration fails", async () => {
      const req = request({
        body: {
          originalName: "programme.pdf",
          documentType: "supporting_document",
          fileSizeBytes: 1024,
        },
      });
      const res = response();

      mocks.createEventSubmissionUploadToken.mockResolvedValue({
        error: "INVALID_STATUS",
      });

      await signMemberEventSubmissionUpload(req, res);

      expect(mocks.createEventSubmissionSignedUpload).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).not.toHaveBeenCalledWith(
        expect.objectContaining({ signedUrl: expect.any(String) }),
      );
    });

    it("verifies an uploaded object and attaches it using its one-time token", async () => {
      const req = request({
        body: { manifest: "signed-upload-manifest" },
      });
      const res = response();

      await completeMemberEventSubmissionUpload(req, res);

      expect(mocks.verifyEventSubmissionSignedUpload).toHaveBeenCalledWith({
        manifest: "signed-upload-manifest",
        submissionId: SUBMISSION_ID,
        userId: USER_ID,
      });

      expect(mocks.addEventSubmissionDocumentWithUploadToken).toHaveBeenCalledWith(
        SUBMISSION_ID,
        USER_ID,
        {
          storagePath: STORAGE_PATH,
          originalName: "programme.pdf",
          mimeType: "application/pdf",
          fileSizeBytes: 1024,
          documentType: "supporting_document",
        },
        "44444444-4444-4444-8444-444444444444",
      );

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        document: { id: DOCUMENT_ID },
      });
    });

    it("cleans up the verified object when the one-time token is invalid", async () => {
      const req = request({
        body: { manifest: "signed-upload-manifest" },
      });
      const res = response();

      mocks.addEventSubmissionDocumentWithUploadToken.mockResolvedValue({
        error: "UPLOAD_TOKEN_INVALID",
      });

      await completeMemberEventSubmissionUpload(req, res);

      expect(mocks.cleanupEventSubmissionFile).toHaveBeenCalledWith(
        STORAGE_PATH,
      );
      expect(res.status).toHaveBeenCalled();
    });

    it("does not trust or clean up a client-supplied storage path when verification fails", async () => {
      const req = request({
        body: {
          manifest: "invalid-manifest",
          storagePath: "another-member/private-file.pdf",
        },
      });
      const res = response();

      mocks.verifyEventSubmissionSignedUpload.mockRejectedValue(
        Object.assign(new Error("Invalid manifest"), {
          status: 400,
          code: "INVALID_UPLOAD_MANIFEST",
        }),
      );

      await completeMemberEventSubmissionUpload(req, res);

      expect(mocks.addEventSubmissionDocumentWithUploadToken).not.toHaveBeenCalled();
      expect(mocks.cleanupEventSubmissionFile).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(400);
    });

    it("does not complete an upload when the submission is no longer editable", async () => {
      const req = request({
        body: { manifest: "signed-upload-manifest" },
      });
      const res = response();

      mocks.getMyEventSubmission.mockResolvedValue(
        submission({ status: "submitted" }),
      );

      await completeMemberEventSubmissionUpload(req, res);

      expect(mocks.verifyEventSubmissionSignedUpload).not.toHaveBeenCalled();
      expect(mocks.addEventSubmissionDocumentWithUploadToken).not.toHaveBeenCalled();
    });
  });
});
