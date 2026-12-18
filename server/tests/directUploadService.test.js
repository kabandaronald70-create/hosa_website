import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  from: vi.fn(),
  createSignedUploadUrl: vi.fn(),
  info: vi.fn(),
  download: vi.fn(),
  remove: vi.fn(),
  fileTypeFromBuffer: vi.fn(),
  detectEventFile: vi.fn(),
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: mocks.query,
}));

vi.mock("../src/config/supabase.js", () => ({
  supabase: {
    storage: {
      from: mocks.from,
    },
  },
}));

vi.mock("../src/config/env.js", () => ({
  env: {
    supabase: {
      avatarBucket: "avatars",
      businessLogoBucket: "business-logos",
      documentBucket: "hosa-documents",
      projectBucket: "project-files",
      contributionProofBucket: "contribution-proofs",
      regionalReportBucket: "regional-reports",
    },
  },
}));

vi.mock("file-type", () => ({
  fileTypeFromBuffer: mocks.fileTypeFromBuffer,
}));

vi.mock("../src/services/eventSubmissionFileService.js", () => ({
  detectEventFile: mocks.detectEventFile,
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: {
    error: mocks.loggerError,
    warn: mocks.loggerWarn,
  },
}));

import {
  DIRECT_UPLOAD_TTL_SECONDS,
  createDirectUploadAuthorization,
  verifyDirectUpload,
  cleanupDirectUpload,
  cleanupVerifiedDirectUpload,
} from "../src/services/directUploadService.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const RESOURCE_ID = "22222222-2222-4222-8222-222222222222";
const NONCE = "33333333-3333-4333-8333-333333333333";

function createArguments(overrides = {}) {
  return {
    userId: USER_ID,
    featureKey: "avatar",
    resourceType: "profile",
    originalName: "profile.jpg",
    fileSizeBytes: 1024,
    mimeType: "image/jpeg",
    ...overrides,
  };
}

function authorization(overrides = {}) {
  return {
    nonce: NONCE,
    user_id: USER_ID,
    feature_key: "avatar",
    resource_type: "profile",
    resource_id: null,
    context: {},
    bucket_id: "avatars",
    storage_path: `${USER_ID}/12345678-1234-4234-8234-123456789abc.jpg`,
    original_name: "profile.jpg",
    mime_type: "image/jpeg",
    file_size_bytes: 1024,
    expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    is_unexpired: true,
    consumed_at: null,
    ...overrides,
  };
}

function configureStorage() {
  mocks.from.mockReturnValue({
    createSignedUploadUrl: mocks.createSignedUploadUrl,
    info: mocks.info,
    download: mocks.download,
    remove: mocks.remove,
  });

  mocks.createSignedUploadUrl.mockResolvedValue({
    data: {
      signedUrl: "https://storage.example.com/upload",
      token: "signed-token",
    },
    error: null,
  });

  mocks.info.mockResolvedValue({
    data: { size: 1024 },
    error: null,
  });

  mocks.download.mockResolvedValue({
    data: {
      arrayBuffer: async () =>
        Buffer.from("verified image content"),
    },
    error: null,
  });

  mocks.remove.mockResolvedValue({ error: null });

  mocks.fileTypeFromBuffer.mockResolvedValue({
    mime: "image/jpeg",
    ext: "jpg",
  });

  mocks.detectEventFile.mockResolvedValue({
    mimeType: "application/pdf",
    extension: "pdf",
  });
}

describe("Direct upload service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.query.mockImplementation(async (sql) => {
      if (sql.includes("INSERT INTO public.upload_authorizations")) {
        return {
          rows: [{
            expires_at: new Date(
              Date.now() + DIRECT_UPLOAD_TTL_SECONDS * 1000,
            ).toISOString(),
          }],
        };
      }

      return { rows: [] };
    });

    configureStorage();
  });

  describe("authorization creation", () => {
    it("defines a ten-minute authorization lifetime", () => {
      expect(DIRECT_UPLOAD_TTL_SECONDS).toBe(600);
    });

    it("creates an authorization before issuing a signed upload URL", async () => {
      const result = await createDirectUploadAuthorization(
        createArguments(),
      );

      expect(mocks.query).toHaveBeenCalledOnce();

      expect(mocks.query.mock.calls[0][0]).toContain(
        "INSERT INTO public.upload_authorizations",
      );

      expect(mocks.from).toHaveBeenCalledWith("avatars");

      expect(mocks.createSignedUploadUrl).toHaveBeenCalledOnce();

      expect(mocks.createSignedUploadUrl).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(`^${USER_ID}/[0-9a-f-]+\\.jpg$`, "i"),
        ),
        { upsert: false },
      );

      expect(result).toMatchObject({
        signedUrl: "https://storage.example.com/upload",
        expiresIn: 600,
        fileSizeBytes: 1024,
      });

      expect(result.nonce).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );

      expect(new Date(result.expiresAt).getTime()).toBeGreaterThan(
        Date.now(),
      );
    });

    it("stores sanitized original filenames", async () => {
      await createDirectUploadAuthorization(
        createArguments({
          originalName: "../../private/profile\r\n.jpg",
        }),
      );

      expect(mocks.query.mock.calls[0][1][8]).toBe(
        "profile.jpg",
      );
    });

    it("stores resource and context metadata", async () => {
      await createDirectUploadAuthorization(
        createArguments({
          featureKey: "business_logo",
          resourceType: "business",
          resourceId: RESOURCE_ID,
          context: { purpose: "registration", version: 1 },
        }),
      );

      const parameters = mocks.query.mock.calls[0][1];

      expect(parameters[3]).toBe("business");
      expect(parameters[4]).toBe(RESOURCE_ID);
      expect(JSON.parse(parameters[5])).toEqual({
        purpose: "registration",
        version: 1,
      });
    });

    it("rejects invalid user UUIDs", async () => {
      await expect(
        createDirectUploadAuthorization(
          createArguments({ userId: "not-a-uuid" }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_OWNER",
      });

      expect(mocks.query).not.toHaveBeenCalled();
    });

    it("rejects unsupported upload features", async () => {
      await expect(
        createDirectUploadAuthorization(
          createArguments({ featureKey: "unknown" }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_FEATURE",
      });

      expect(mocks.query).not.toHaveBeenCalled();
    });

    it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
      "rejects invalid file sizes: %s",
      async (fileSizeBytes) => {
        await expect(
          createDirectUploadAuthorization(
            createArguments({ fileSizeBytes }),
          ),
        ).rejects.toMatchObject({
          status: 400,
          code: "INVALID_FILE_SIZE",
        });

        expect(mocks.query).not.toHaveBeenCalled();
      },
    );

    it("rejects unsupported declared MIME types", async () => {
      await expect(
        createDirectUploadAuthorization(
          createArguments({ mimeType: "image/gif" }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.query).not.toHaveBeenCalled();
    });

    it("rejects invalid resource types", async () => {
      await expect(
        createDirectUploadAuthorization(
          createArguments({
            resourceType: "project",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_RESOURCE",
      });

      expect(mocks.query).not.toHaveBeenCalled();
    });

    it("requires a resource type when a resource ID is supplied", async () => {
      await expect(
        createDirectUploadAuthorization(
          createArguments({
            resourceType: null,
            resourceId: RESOURCE_ID,
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_RESOURCE",
      });

      expect(mocks.query).not.toHaveBeenCalled();
    });

    it("rejects an invalid resource UUID", async () => {
      await expect(
        createDirectUploadAuthorization(
          createArguments({
            resourceType: "profile",
            resourceId: "invalid",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_OWNER",
      });

      expect(mocks.query).not.toHaveBeenCalled();
    });

    it("rejects invalid upload context values", async () => {
      await expect(
        createDirectUploadAuthorization(
          createArguments({ context: [] }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_CONTEXT",
      });

      expect(mocks.query).not.toHaveBeenCalled();
    });

    it("rejects circular upload context", async () => {
      const context = {};
      context.self = context;

      await expect(
        createDirectUploadAuthorization(
          createArguments({ context }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_CONTEXT",
      });

      expect(mocks.query).not.toHaveBeenCalled();
    });

    it("rejects files above the avatar limit", async () => {
      await expect(
        createDirectUploadAuthorization(
          createArguments({
            fileSizeBytes: 2 * 1024 * 1024 + 1,
          }),
        ),
      ).rejects.toMatchObject({
        status: 413,
        code: "FILE_TOO_LARGE",
      });

      expect(mocks.query).not.toHaveBeenCalled();
    });

    it.each([
      ["document", "application/pdf", 10, "document"],
      ["project_attachment", "application/pdf", 10, "project"],
      ["project_image", "image/jpeg", 10, "project"],
      ["contribution_proof", "image/jpeg", 5, "contribution"],
      ["regional_report", "application/pdf", 10, "regional_report"],
    ])(
      "enforces the %s feature size limit",
      async (featureKey, mimeType, limitMb, resourceType) => {
        await expect(
          createDirectUploadAuthorization(
            createArguments({
              featureKey,
              resourceType,
              mimeType,
              fileSizeBytes: limitMb * 1024 * 1024 + 1,
            }),
          ),
        ).rejects.toMatchObject({
          status: 413,
          code: "FILE_TOO_LARGE",
        });

        expect(mocks.query).not.toHaveBeenCalled();
      },
    );

    it("rejects a database authorization insertion failure", async () => {
      mocks.query.mockRejectedValueOnce(
        new Error("Database unavailable"),
      );

      await expect(
        createDirectUploadAuthorization(createArguments()),
      ).rejects.toMatchObject({
        status: 500,
        code: "UPLOAD_AUTHORIZATION_FAILED",
      });

      expect(mocks.from).not.toHaveBeenCalled();
      expect(mocks.loggerError).toHaveBeenCalledOnce();
    });

    it("removes an unused authorization when signed URL creation throws", async () => {
      mocks.createSignedUploadUrl.mockRejectedValueOnce(
        new Error("Storage unavailable"),
      );

      await expect(
        createDirectUploadAuthorization(createArguments()),
      ).rejects.toMatchObject({
        status: 502,
        code: "SIGNED_UPLOAD_FAILED",
      });

      expect(mocks.query).toHaveBeenCalledTimes(2);
      expect(mocks.query.mock.calls[1][0]).toContain("DELETE");
      expect(mocks.loggerError).toHaveBeenCalledOnce();
    });

    it("removes an unused authorization when Supabase returns an error", async () => {
      mocks.createSignedUploadUrl.mockResolvedValueOnce({
        data: null,
        error: new Error("Signed URL rejected"),
      });

      await expect(
        createDirectUploadAuthorization(createArguments()),
      ).rejects.toMatchObject({
        status: 502,
        code: "SIGNED_UPLOAD_FAILED",
      });

      expect(mocks.query).toHaveBeenCalledTimes(2);
      expect(mocks.query.mock.calls[1][0]).toContain("DELETE");
    });

    it("rejects an incomplete signed upload response", async () => {
      mocks.createSignedUploadUrl.mockResolvedValueOnce({
        data: { signedUrl: "https://example.com/upload" },
        error: null,
      });

      await expect(
        createDirectUploadAuthorization(createArguments()),
      ).rejects.toMatchObject({
        status: 502,
        code: "SIGNED_UPLOAD_FAILED",
      });

      expect(mocks.query).toHaveBeenCalledTimes(2);
    });
  });

  describe("uploaded file verification", () => {
    it("verifies an uploaded image against its authorization", async () => {
      const buffer = Buffer.from("verified image content");
      const stored = authorization({
        file_size_bytes: buffer.length,
      });

      mocks.query.mockResolvedValueOnce({
        rows: [stored],
      });

      mocks.download.mockResolvedValueOnce({
        data: {
          arrayBuffer: async () => buffer,
        },
        error: null,
      });

      mocks.info.mockResolvedValueOnce({
        data: { size: buffer.length },
        error: null,
      });

      const result = await verifyDirectUpload({
        nonce: NONCE,
        userId: USER_ID,
        featureKey: "avatar",
      });

      expect(mocks.from).toHaveBeenCalledWith("avatars");
      expect(mocks.info).toHaveBeenCalledWith(stored.storage_path);
      expect(mocks.download).toHaveBeenCalledWith(stored.storage_path);

      expect(result).toMatchObject({
        nonce: NONCE,
        userId: USER_ID,
        featureKey: "avatar",
        bucketId: "avatars",
        storagePath: stored.storage_path,
        originalName: "profile.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: buffer.length,
      });

      expect(mocks.query).not.toHaveBeenCalledWith(
        expect.stringContaining("UPDATE"),
        expect.anything(),
      );
    });

    it("does not find an authorization belonging to another user", async () => {
      mocks.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 404,
        code: "UPLOAD_AUTHORIZATION_NOT_FOUND",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects consumed authorizations", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [authorization({ consumed_at: new Date() })],
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 409,
        code: "UPLOAD_AUTHORIZATION_CONSUMED",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects expired authorizations", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [
          authorization({
            expires_at: new Date(Date.now() - 1000).toISOString(),
            is_unexpired: false,
          }),
        ],
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 410,
        code: "UPLOAD_AUTHORIZATION_EXPIRED",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects a mismatched resource type", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [
          authorization({
            resource_type: "profile",
          }),
        ],
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
          resourceType: "business",
        }),
      ).rejects.toMatchObject({
        status: 403,
        code: "UPLOAD_AUTHORIZATION_FORBIDDEN",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects a mismatched resource ID", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [
          authorization({
            resource_type: "profile",
            resource_id: RESOURCE_ID,
          }),
        ],
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
          resourceType: "profile",
          resourceId: "44444444-4444-4444-8444-444444444444",
        }),
      ).rejects.toMatchObject({
        status: 403,
        code: "UPLOAD_AUTHORIZATION_FORBIDDEN",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects a mismatched context", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [
          authorization({
            context: { purpose: "avatar" },
          }),
        ],
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
          context: { purpose: "other" },
        }),
      ).rejects.toMatchObject({
        status: 403,
        code: "UPLOAD_AUTHORIZATION_FORBIDDEN",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects an unexpected storage bucket", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [
          authorization({
            bucket_id: "unexpected-bucket",
          }),
        ],
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 403,
        code: "UPLOAD_AUTHORIZATION_FORBIDDEN",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects invalid stored MIME metadata", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [
          authorization({
            mime_type: "image/gif",
          }),
        ],
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_AUTHORIZATION",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects missing uploaded objects", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [authorization()],
      });

      mocks.info.mockResolvedValueOnce({
        data: null,
        error: new Error("Not found"),
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 400,
        code: "UPLOADED_FILE_NOT_FOUND",
      });

      expect(mocks.download).not.toHaveBeenCalled();
    });

    it("rejects uploaded files with a different storage size", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [authorization()],
      });

      mocks.info.mockResolvedValueOnce({
        data: { size: 2048 },
        error: null,
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 400,
        code: "UPLOADED_FILE_SIZE_MISMATCH",
      });

      expect(mocks.download).not.toHaveBeenCalled();
    });

    it("rejects a downloaded file whose size differs from storage metadata", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [authorization()],
      });

      mocks.info.mockResolvedValueOnce({
        data: { size: 1024 },
        error: null,
      });

      mocks.download.mockResolvedValueOnce({
        data: {
          arrayBuffer: async () => Buffer.from("short"),
        },
        error: null,
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 400,
        code: "UPLOADED_FILE_SIZE_MISMATCH",
      });
    });

    it("rejects actual file content that differs from declared MIME type", async () => {
      const buffer = Buffer.from("mismatched image content");

      mocks.query.mockResolvedValueOnce({
        rows: [
          authorization({
            file_size_bytes: buffer.length,
          }),
        ],
      });

      mocks.info.mockResolvedValueOnce({
        data: { size: buffer.length },
        error: null,
      });

      mocks.download.mockResolvedValueOnce({
        data: {
          arrayBuffer: async () => buffer,
        },
        error: null,
      });

      mocks.fileTypeFromBuffer.mockResolvedValueOnce({
        mime: "image/png",
        ext: "png",
      });

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 400,
        code: "UPLOADED_FILE_TYPE_MISMATCH",
      });
    });

    it("validates PDF content for regional reports", async () => {
      const pdfBuffer = Buffer.from("%PDF-1.7 test content");

      mocks.query.mockResolvedValueOnce({
        rows: [
          authorization({
            feature_key: "regional_report",
            resource_type: "regional_report",
            bucket_id: "regional-reports",
            storage_path: `${USER_ID}/report.pdf`,
            mime_type: "application/pdf",
            file_size_bytes: pdfBuffer.length,
          }),
        ],
      });

      mocks.info.mockResolvedValueOnce({
        data: { size: pdfBuffer.length },
        error: null,
      });

      mocks.download.mockResolvedValueOnce({
        data: {
          arrayBuffer: async () => pdfBuffer,
        },
        error: null,
      });

      mocks.fileTypeFromBuffer.mockResolvedValueOnce({
        mime: "application/pdf",
        ext: "pdf",
      });

      const result = await verifyDirectUpload({
        nonce: NONCE,
        userId: USER_ID,
        featureKey: "regional_report",
      });

      expect(result.mimeType).toBe("application/pdf");
      expect(mocks.from).toHaveBeenCalledWith("regional-reports");
    });

    it("validates document content using the existing event file validator", async () => {
      const documentBuffer = Buffer.from("verified PDF document");

      mocks.query.mockResolvedValueOnce({
        rows: [
          authorization({
            feature_key: "document",
            resource_type: "document",
            bucket_id: "hosa-documents",
            storage_path: "document.pdf",
            mime_type: "application/pdf",
            file_size_bytes: documentBuffer.length,
          }),
        ],
      });

      mocks.info.mockResolvedValueOnce({
        data: { size: documentBuffer.length },
        error: null,
      });

      mocks.download.mockResolvedValueOnce({
        data: {
          arrayBuffer: async () => documentBuffer,
        },
        error: null,
      });

      mocks.detectEventFile.mockResolvedValueOnce({
        mimeType: "application/pdf",
        extension: "pdf",
      });

      const result = await verifyDirectUpload({
        nonce: NONCE,
        userId: USER_ID,
        featureKey: "document",
      });

      expect(result.mimeType).toBe("application/pdf");

      expect(mocks.detectEventFile).toHaveBeenCalledWith(
        documentBuffer,
        "supporting_document",
        { maxLegacyWordStreamBytes: 10 * 1024 * 1024 },
      );
    });

    it("converts storage inspection failures into verification errors", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [authorization()],
      });

      mocks.info.mockRejectedValueOnce(
        new Error("Storage unavailable"),
      );

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 502,
        code: "UPLOAD_VERIFICATION_FAILED",
      });
    });

    it("converts storage download failures into verification errors", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [authorization()],
      });

      mocks.download.mockRejectedValueOnce(
        new Error("Download unavailable"),
      );

      await expect(
        verifyDirectUpload({
          nonce: NONCE,
          userId: USER_ID,
          featureKey: "avatar",
        }),
      ).rejects.toMatchObject({
        status: 502,
        code: "UPLOAD_VERIFICATION_FAILED",
      });
    });
  });

  describe("cleanup", () => {
    it("removes an uploaded object", async () => {
      await cleanupDirectUpload({
        bucketId: "avatars",
        storagePath: "member/avatar.jpg",
      });

      expect(mocks.from).toHaveBeenCalledWith("avatars");

      expect(mocks.remove).toHaveBeenCalledWith([
        "member/avatar.jpg",
      ]);
    });

    it("does nothing when cleanup metadata is incomplete", async () => {
      await cleanupDirectUpload({
        bucketId: "avatars",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("does not throw when storage cleanup fails", async () => {
      mocks.remove.mockRejectedValueOnce(
        new Error("Storage unavailable"),
      );

      await expect(
        cleanupDirectUpload({
          bucketId: "avatars",
          storagePath: "member/avatar.jpg",
        }),
      ).resolves.toBeUndefined();

      expect(mocks.loggerWarn).toHaveBeenCalledOnce();
    });

    it("cleans up a verified upload", async () => {
      await cleanupVerifiedDirectUpload({
        bucketId: "project-files",
        storagePath: "project/file.pdf",
      });

      expect(mocks.from).toHaveBeenCalledWith("project-files");

      expect(mocks.remove).toHaveBeenCalledWith([
        "project/file.pdf",
      ]);
    });

    it("ignores a missing verified upload", async () => {
      await expect(
        cleanupVerifiedDirectUpload(null),
      ).resolves.toBeUndefined();

      expect(mocks.from).not.toHaveBeenCalled();
    });
  });
});
