import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = {
  getDocumentById: vi.fn(),
  canAccessDocument: vi.fn((document, permissions = {}) => {
    if (!document) return false;
    if (permissions.isSuperAdmin) return true;

    switch (document.access_level) {
      case "super_admin_only":
        return false;
      case "leadership_only":
        return Boolean(permissions.hasCurrentLeadership);
      case "approved_members":
        return Boolean(permissions.isApprovedMember);
      default:
        return false;
    }
  }),
  listDocuments: vi.fn(),
  createDocument: vi.fn(),
  deleteDocument: vi.fn(),
  updateDocumentAccessLevel: vi.fn(),
  storageCreateSignedUrl: vi.fn(),
  storageFrom: vi.fn(),
  createDirectUploadAuthorization: vi.fn(),
  verifyDirectUpload: vi.fn(),
  bindAndConsumeDirectUploadAuthorization: vi.fn(),
  withTransaction: vi.fn(),
  transactionClient: {
    query: vi.fn(),
  },
  auditLog: vi.fn(),
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
  loggerInfo: vi.fn(),
};

let viewDocumentFile;
let downloadDocumentFile;
let createDocumentUploadAuthorization;
let handleUpload;
let DOCUMENT_ACCESS_LEVELS;
let document;

beforeAll(async () => {
  vi.doMock("../src/models/documentModel.js", () => ({
    DOCUMENT_ACCESS_LEVELS: {
      SUPER_ADMIN_ONLY: "super_admin_only",
      LEADERSHIP_ONLY: "leadership_only",
      APPROVED_MEMBERS: "approved_members",
    },
    getDocumentById: mocks.getDocumentById,
    canAccessDocument: mocks.canAccessDocument,
    listDocuments: mocks.listDocuments,
    createDocument: mocks.createDocument,
    deleteDocument: mocks.deleteDocument,
    updateDocumentAccessLevel: mocks.updateDocumentAccessLevel,
  }));

  vi.doMock("../src/config/supabase.js", () => ({
    supabase: {
      storage: {
        from: mocks.storageFrom,
      },
    },
  }));

  vi.doMock("../src/config/env.js", () => ({
    env: {
      supabase: {
        documentBucket: "hosa-documents",
      },
    },
  }));

  vi.doMock("../src/config/db.js", () => ({
    withTransaction: mocks.withTransaction,
  }));

  vi.doMock("../src/services/directUploadService.js", () => ({
    createDirectUploadAuthorization:
      mocks.createDirectUploadAuthorization,
    verifyDirectUpload: mocks.verifyDirectUpload,
  }));

  vi.doMock("../src/models/directUploadAuthorizationModel.js", () => ({
    bindAndConsumeDirectUploadAuthorization:
      mocks.bindAndConsumeDirectUploadAuthorization,
  }));

  vi.doMock("../src/services/auditService.js", () => ({
    auditLog: mocks.auditLog,
  }));

  vi.doMock("../src/utils/logger.js", () => ({
    logger: {
      error: mocks.loggerError,
      warn: mocks.loggerWarn,
      info: mocks.loggerInfo,
    },
  }));

  ({
    viewDocumentFile,
    downloadDocumentFile,
    createDocumentUploadAuthorization,
    handleUpload,
  } = await import("../src/controllers/documentController.js"));

  ({ DOCUMENT_ACCESS_LEVELS } = await import(
    "../src/models/documentModel.js"
  ));

  document = {
    id: "document-123",
    title: "HOSA Constitution",
    file_name: "HOSA Constitution.pdf",
    file_path: "documents/hosa-constitution.pdf",
    access_level: DOCUMENT_ACCESS_LEVELS.APPROVED_MEMBERS,
  };
});

function createMocks({
  userRoles = [],
  membershipApproved = false,
  leadershipRoles = [],
} = {}) {
  const req = {
    params: { id: "document-123" },
    userRoles,
    leadershipRoles,
    user: {
      id: "user-123",
      membership_approved_at: membershipApproved
        ? new Date("2026-01-01")
        : null,
    },
  };

  const res = {
    status: vi.fn().mockReturnThis(),
    type: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    redirect: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };

  return { req, res, next: vi.fn() };
}

describe("Document Controller Access and Downloads", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.storageFrom.mockReturnValue({
      createSignedUrl: mocks.storageCreateSignedUrl,
    });

    mocks.storageCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: "https://storage.example.test/signed-document",
      },
      error: null,
    });
  });

  it("allows a super admin to access a super-admin-only PDF using an inline signed URL", async () => {
    const { req, res, next } = createMocks({
      userRoles: ["super_admin"],
    });

    mocks.getDocumentById.mockResolvedValueOnce({
      ...document,
      access_level: DOCUMENT_ACCESS_LEVELS.SUPER_ADMIN_ONLY,
    });

    await viewDocumentFile(req, res, next);

    expect(mocks.getDocumentById).toHaveBeenCalledWith("document-123");
    expect(mocks.storageFrom).toHaveBeenCalledWith("hosa-documents");
    expect(mocks.storageCreateSignedUrl).toHaveBeenCalledWith(
      document.file_path,
      60,
      {},
    );
    expect(res.set).toHaveBeenCalledWith(
      "Cache-Control",
      "private, no-store",
    );
    expect(res.redirect).toHaveBeenCalledWith(
      302,
      "https://storage.example.test/signed-document",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("forces Word documents to download instead of displaying inline", async () => {
    const { req, res, next } = createMocks({
      userRoles: ["super_admin"],
    });

    mocks.getDocumentById.mockResolvedValueOnce({
      ...document,
      file_name: "HOSA Constitution.docx",
    });

    await viewDocumentFile(req, res, next);

    expect(mocks.storageCreateSignedUrl).toHaveBeenCalledWith(
      document.file_path,
      60,
      { download: "HOSA Constitution.docx" },
    );
    expect(res.redirect).toHaveBeenCalledWith(
      302,
      "https://storage.example.test/signed-document",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("allows current leadership without membership approval", async () => {
    const { req, res, next } = createMocks({
      leadershipRoles: ["Chairperson"],
    });

    mocks.getDocumentById.mockResolvedValueOnce({
      ...document,
      access_level: DOCUMENT_ACCESS_LEVELS.LEADERSHIP_ONLY,
    });

    await downloadDocumentFile(req, res, next);

    expect(mocks.storageCreateSignedUrl).toHaveBeenCalledWith(
      document.file_path,
      60,
      { download: "HOSA Constitution.pdf" },
    );
    expect(res.redirect).toHaveBeenCalledWith(
      302,
      "https://storage.example.test/signed-document",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("allows approved members to access approved-member documents", async () => {
    const { req, res, next } = createMocks({
      membershipApproved: true,
    });

    mocks.getDocumentById.mockResolvedValueOnce(document);

    await downloadDocumentFile(req, res, next);

    expect(mocks.storageCreateSignedUrl).toHaveBeenCalledOnce();
    expect(res.redirect).toHaveBeenCalledWith(
      302,
      "https://storage.example.test/signed-document",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("denies unapproved members before accessing private storage", async () => {
    const { req, res, next } = createMocks();

    mocks.getDocumentById.mockResolvedValueOnce(document);

    await downloadDocumentFile(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.type).toHaveBeenCalledWith("text/plain");
    expect(res.send).toHaveBeenCalledWith(
      "You are not authorized to access this document.",
    );
    expect(mocks.storageCreateSignedUrl).not.toHaveBeenCalled();
    expect(mocks.storageFrom).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("denies approved members access to super-admin-only documents", async () => {
    const { req, res, next } = createMocks({
      membershipApproved: true,
    });

    mocks.getDocumentById.mockResolvedValueOnce({
      ...document,
      access_level: DOCUMENT_ACCESS_LEVELS.SUPER_ADMIN_ONLY,
    });

    await viewDocumentFile(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.storageCreateSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("denies ordinary members access to leadership-only documents", async () => {
    const { req, res, next } = createMocks({
      membershipApproved: true,
    });

    mocks.getDocumentById.mockResolvedValueOnce({
      ...document,
      access_level: DOCUMENT_ACCESS_LEVELS.LEADERSHIP_ONLY,
    });

    await downloadDocumentFile(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.storageCreateSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when the document does not exist", async () => {
    const { req, res, next } = createMocks({
      userRoles: ["super_admin"],
    });

    mocks.getDocumentById.mockResolvedValueOnce(null);

    await downloadDocumentFile(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.type).toHaveBeenCalledWith("text/plain");
    expect(res.send).toHaveBeenCalledWith("Document not found.");
    expect(mocks.storageCreateSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when the document has no storage file path", async () => {
    const { req, res, next } = createMocks({
      userRoles: ["super_admin"],
    });

    mocks.getDocumentById.mockResolvedValueOnce({
      ...document,
      file_path: null,
    });

    await downloadDocumentFile(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.storageCreateSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("passes document lookup errors to the error handler", async () => {
    const { req, res, next } = createMocks();
    const error = new Error("Database unavailable");

    mocks.getDocumentById.mockRejectedValueOnce(error);

    await downloadDocumentFile(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(mocks.storageCreateSignedUrl).not.toHaveBeenCalled();
  });

  it("passes signed URL creation errors to the error handler", async () => {
    const { req, res, next } = createMocks({
      userRoles: ["super_admin"],
    });

    mocks.getDocumentById.mockResolvedValueOnce({
      ...document,
      access_level: DOCUMENT_ACCESS_LEVELS.SUPER_ADMIN_ONLY,
    });

    mocks.storageCreateSignedUrl.mockResolvedValueOnce({
      data: null,
      error: { message: "Storage unavailable" },
    });

    await downloadDocumentFile(req, res, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Document signed URL creation failed: Storage unavailable",
      }),
    );
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("does not redirect when storage returns no signed URL", async () => {
    const { req, res, next } = createMocks({
      userRoles: ["super_admin"],
    });

    mocks.getDocumentById.mockResolvedValueOnce({
      ...document,
      access_level: DOCUMENT_ACCESS_LEVELS.SUPER_ADMIN_ONLY,
    });

    mocks.storageCreateSignedUrl.mockResolvedValueOnce({
      data: {},
      error: null,
    });

    await downloadDocumentFile(req, res, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Document signed URL creation failed: No URL returned.",
      }),
    );
    expect(res.redirect).not.toHaveBeenCalled();
  });
});
describe("Document Controller Direct Upload", () => {
  function createUploadMocks() {
    const req = {
      body: {
        title: "HOSA Constitution",
        description: "Official constitution",
        access_level: "approved_members",
        upload_nonce: "upload-nonce-123",
      },
      user: { id: "user-123" },
      flash: vi.fn(),
    };

    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
      redirect: vi.fn().mockReturnThis(),
    };

    return { req, res, next: vi.fn() };
  }

  beforeEach(() => {
    vi.clearAllMocks();

    mocks.createDirectUploadAuthorization.mockResolvedValue({
      nonce: "upload-nonce-123",
      signedUrl: "https://storage.example.test/upload",
      token: "upload-token",
    });

    mocks.verifyDirectUpload.mockResolvedValue({
      nonce: "upload-nonce-123",
      originalName: "constitution.pdf",
      storagePath: "documents/generated-uuid.pdf",
      bucketId: "hosa-documents",
    });

    mocks.withTransaction.mockImplementation(async (callback) =>
      callback(mocks.transactionClient),
    );

    mocks.createDocument.mockResolvedValue({
      id: "document-123",
      title: "HOSA Constitution",
      access_level: "approved_members",
    });

    mocks.bindAndConsumeDirectUploadAuthorization.mockResolvedValue(true);
    mocks.auditLog.mockResolvedValue(undefined);
  });

  describe("createDocumentUploadAuthorization", () => {
    it("creates a document upload authorization", async () => {
      const { req, res, next } = createUploadMocks();

      req.body = {
        originalName: "constitution.pdf",
        fileSizeBytes: 1024,
        mimeType: "application/pdf",
      };

      await createDocumentUploadAuthorization(req, res, next);

      expect(mocks.createDirectUploadAuthorization).toHaveBeenCalledWith({
        userId: "user-123",
        featureKey: "document",
        originalName: "constitution.pdf",
        fileSizeBytes: 1024,
        mimeType: "application/pdf",
        resourceType: "document",
        resourceId: null,
        context: {},
      });

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        ok: true,
        nonce: "upload-nonce-123",
        signedUrl: "https://storage.example.test/upload",
        token: "upload-token",
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("returns client validation errors as JSON", async () => {
      const { req, res, next } = createUploadMocks();
      const error = new Error("Unsupported document type.");
      error.status = 400;

      mocks.createDirectUploadAuthorization.mockRejectedValueOnce(error);

      await createDocumentUploadAuthorization(req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        ok: false,
        message: "Unsupported document type.",
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("passes server errors to the error handler", async () => {
      const { req, res, next } = createUploadMocks();
      const error = new Error("Storage unavailable");

      mocks.createDirectUploadAuthorization.mockRejectedValueOnce(error);

      await createDocumentUploadAuthorization(req, res, next);

      expect(mocks.loggerError).toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(error);
      expect(res.json).not.toHaveBeenCalled();
    });
  });

  describe("handleUpload", () => {
    it("verifies the upload, saves metadata, consumes authorization, and audits success", async () => {
      const { req, res, next } = createUploadMocks();

      await handleUpload(req, res, next);

      expect(mocks.verifyDirectUpload).toHaveBeenCalledWith({
        nonce: "upload-nonce-123",
        userId: "user-123",
        featureKey: "document",
        resourceType: "document",
        context: {},
      });

      expect(mocks.withTransaction).toHaveBeenCalledOnce();

      expect(mocks.createDocument).toHaveBeenCalledWith({
        title: "HOSA Constitution",
        description: "Official constitution",
        fileName: "constitution.pdf",
        filePath: "documents/generated-uuid.pdf",
        uploadedBy: "user-123",
        accessLevel: "approved_members",
        client: mocks.transactionClient,
      });

      expect(
        mocks.bindAndConsumeDirectUploadAuthorization,
      ).toHaveBeenCalledWith(mocks.transactionClient, {
        nonce: "upload-nonce-123",
        userId: "user-123",
        featureKey: "document",
        bucketId: "hosa-documents",
        storagePath: "documents/generated-uuid.pdf",
        resourceType: "document",
        resourceId: "document-123",
      });

      expect(mocks.auditLog).toHaveBeenCalledWith({
        req,
        action: "document.upload",
        targetType: "document",
        targetId: "document-123",
        metadata: {
          title: "HOSA Constitution",
          accessLevel: "approved_members",
        },
      });

      expect(req.flash).toHaveBeenCalledWith(
        "success",
        'Document "HOSA Constitution" uploaded successfully.',
      );

      expect(res.redirect).toHaveBeenCalledWith("/super/documents");
      expect(next).not.toHaveBeenCalled();
    });

    it("trims title and description before saving metadata", async () => {
      const { req, res, next } = createUploadMocks();

      req.body.title = "  HOSA Constitution  ";
      req.body.description = "  Official constitution  ";

      await handleUpload(req, res, next);

      expect(mocks.createDocument).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "HOSA Constitution",
          description: "Official constitution",
        }),
      );

      expect(next).not.toHaveBeenCalled();
    });

    it("uses the default super-admin-only access level when omitted", async () => {
      const { req, res, next } = createUploadMocks();

      delete req.body.access_level;

      await handleUpload(req, res, next);

      expect(mocks.createDocument).toHaveBeenCalledWith(
        expect.objectContaining({
          accessLevel: "super_admin_only",
        }),
      );

      expect(next).not.toHaveBeenCalled();
    });

    it("rejects an empty title before verifying the upload", async () => {
      const { req, res, next } = createUploadMocks();

      req.body.title = "   ";

      await handleUpload(req, res, next);

      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "Title is required.",
      );
      expect(res.redirect).toHaveBeenCalledWith("/super/documents");
      expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
      expect(mocks.withTransaction).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects an invalid access level before verifying the upload", async () => {
      const { req, res, next } = createUploadMocks();

      req.body.access_level = "public";

      await handleUpload(req, res, next);

      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "Invalid document access level.",
      );
      expect(res.redirect).toHaveBeenCalledWith("/super/documents");
      expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
      expect(mocks.withTransaction).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects a missing upload nonce before verifying the upload", async () => {
      const { req, res, next } = createUploadMocks();

      delete req.body.upload_nonce;

      await handleUpload(req, res, next);

      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "Please select and upload a document first.",
      );
      expect(res.redirect).toHaveBeenCalledWith("/super/documents");
      expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
      expect(mocks.withTransaction).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it("passes upload verification failures to the error handler", async () => {
      const { req, res, next } = createUploadMocks();
      const error = new Error("Uploaded file verification failed");

      mocks.verifyDirectUpload.mockRejectedValueOnce(error);

      await handleUpload(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(mocks.withTransaction).not.toHaveBeenCalled();
      expect(mocks.createDocument).not.toHaveBeenCalled();
      expect(mocks.auditLog).not.toHaveBeenCalled();
    });

    it("rejects an expired or already-consumed authorization", async () => {
      const { req, res, next } = createUploadMocks();

      mocks.bindAndConsumeDirectUploadAuthorization.mockResolvedValueOnce(
        false,
      );

      await handleUpload(req, res, next);

      expect(mocks.createDocument).toHaveBeenCalledOnce();
      expect(
        mocks.bindAndConsumeDirectUploadAuthorization,
      ).toHaveBeenCalledOnce();

      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            "The document upload authorization has expired or was already used.",
          status: 409,
        }),
      );

      expect(mocks.auditLog).not.toHaveBeenCalled();
      expect(res.redirect).not.toHaveBeenCalled();
    });

    it("passes document database errors to the error handler", async () => {
      const { req, res, next } = createUploadMocks();
      const databaseError = new Error("Database insert failed");

      mocks.createDocument.mockRejectedValueOnce(databaseError);

      await handleUpload(req, res, next);

      expect(mocks.verifyDirectUpload).toHaveBeenCalledOnce();
      expect(mocks.withTransaction).toHaveBeenCalledOnce();
      expect(next).toHaveBeenCalledWith(databaseError);
      expect(mocks.bindAndConsumeDirectUploadAuthorization).not.toHaveBeenCalled();
      expect(mocks.auditLog).not.toHaveBeenCalled();
      expect(res.redirect).not.toHaveBeenCalled();
    });

    it("does not audit or redirect when authorization consumption fails", async () => {
      const { req, res, next } = createUploadMocks();

      mocks.bindAndConsumeDirectUploadAuthorization.mockRejectedValueOnce(
        new Error("Authorization consumption failed"),
      );

      await handleUpload(req, res, next);

      expect(mocks.createDocument).toHaveBeenCalledOnce();
      expect(mocks.auditLog).not.toHaveBeenCalled();
      expect(res.redirect).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Authorization consumption failed",
        }),
      );
    });
  });
});