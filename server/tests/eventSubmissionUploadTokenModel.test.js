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
  createEventSubmissionUploadToken,
  addEventSubmissionDocumentWithUploadToken,
} from "../src/models/eventSubmissionModel.js";
describe("Event submission direct upload authorization", () => {
  const submissionId = "submission-1";
  const userId = "member-1";
  const nonce = "upload-nonce-1";
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

  const metadata = {
    documentType: "supporting_document",
    originalName: "programme.pdf",
    storagePath: "submission-1/upload-1.upload",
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

  describe("createEventSubmissionUploadToken", () => {
    it("creates a token for an owned editable submission", async () => {
      const token = { nonce, expires_at: expiresAt };

      db.client.query
        .mockResolvedValueOnce({
          rows: [{ id: submissionId, status: "draft" }],
        })
        .mockResolvedValueOnce({ rows: [token] });

      await expect(
        createEventSubmissionUploadToken({
          nonce,
          submissionId,
          userId,
          expiresAt,
        }),
      ).resolves.toEqual(token);

      expect(db.client.query).toHaveBeenCalledTimes(2);
      expect(db.client.query.mock.calls[0][0]).toContain("FOR UPDATE");
      expect(db.client.query.mock.calls[0][1]).toEqual([
        submissionId,
        userId,
      ]);
      expect(db.client.query.mock.calls[1][0]).toContain(
        "INSERT INTO event_submission_upload_tokens",
      );
      expect(db.client.query.mock.calls[1][1]).toEqual([
        nonce,
        submissionId,
        userId,
        expiresAt,
      ]);
    });

    it("does not issue a token for a submission not owned by the member", async () => {
      db.client.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        createEventSubmissionUploadToken({
          nonce,
          submissionId,
          userId,
          expiresAt,
        }),
      ).resolves.toBeNull();

      expect(db.client.query).toHaveBeenCalledTimes(1);
    });

    it("rejects token issuance for a non-editable submission", async () => {
      db.client.query.mockResolvedValueOnce({
        rows: [{ id: submissionId, status: "submitted" }],
      });

      await expect(
        createEventSubmissionUploadToken({
          nonce,
          submissionId,
          userId,
          expiresAt,
        }),
      ).resolves.toEqual({
        error: "INVALID_STATUS",
        status: "submitted",
      });

      expect(db.client.query).toHaveBeenCalledTimes(1);
    });

    it("rejects an invalid or expired token expiry", async () => {
      await expect(
        createEventSubmissionUploadToken({
          nonce,
          submissionId,
          userId,
          expiresAt: "not-a-date",
        }),
      ).rejects.toThrow("Invalid event submission upload token expiry.");

      await expect(
        createEventSubmissionUploadToken({
          nonce,
          submissionId,
          userId,
          expiresAt: new Date(Date.now() - 1000),
        }),
      ).rejects.toThrow("Invalid event submission upload token expiry.");

      expect(db.withTransaction).not.toHaveBeenCalled();
    });
  });

  describe("addEventSubmissionDocumentWithUploadToken", () => {
    it("consumes the token and attaches verified document metadata", async () => {
      const document = {
        id: "document-1",
        document_type: "supporting_document",
      };

      db.client.query
        .mockResolvedValueOnce({
          rows: [{ id: submissionId, status: "draft" }],
        })
        .mockResolvedValueOnce({ rows: [{ document_count: 2 }] })
        .mockResolvedValueOnce({ rows: [{ nonce }] })
        .mockResolvedValueOnce({ rows: [document] });

      await expect(
        addEventSubmissionDocumentWithUploadToken(
          submissionId,
          userId,
          metadata,
          nonce,
        ),
      ).resolves.toEqual({
        document,
        replacedStoragePath: null,
      });

      expect(db.client.query).toHaveBeenCalledTimes(4);
      expect(db.client.query.mock.calls[0][0]).toContain("FOR UPDATE");
      expect(db.client.query.mock.calls[1][0]).toContain(
        "document_type = 'supporting_document'",
      );
      expect(db.client.query.mock.calls[2][0]).toContain(
        "UPDATE event_submission_upload_tokens",
      );
      expect(db.client.query.mock.calls[2][0]).toContain(
        "consumed_at IS NULL",
      );
      expect(db.client.query.mock.calls[2][0]).toContain(
        "expires_at > NOW()",
      );
      expect(db.client.query.mock.calls[2][1]).toEqual([
        nonce,
        submissionId,
        userId,
      ]);
      expect(db.client.query.mock.calls[3][0]).toContain(
        "INSERT INTO event_submission_documents",
      );
    });

    it("rejects an invalid, expired or previously consumed token", async () => {
      db.client.query
        .mockResolvedValueOnce({
          rows: [{ id: submissionId, status: "draft" }],
        })
        .mockResolvedValueOnce({ rows: [{ document_count: 1 }] })
        .mockResolvedValueOnce({ rows: [] });

      await expect(
        addEventSubmissionDocumentWithUploadToken(
          submissionId,
          userId,
          metadata,
          nonce,
        ),
      ).resolves.toEqual({
        error: "UPLOAD_TOKEN_INVALID",
      });

      expect(db.client.query).toHaveBeenCalledTimes(3);
      expect(db.client.query.mock.calls[2][0]).toContain(
        "consumed_at IS NULL",
      );
      expect(db.client.query.mock.calls.some(([sql]) =>
        sql.includes("INSERT INTO event_submission_documents"),
      )).toBe(false);
    });

    it("does not consume a token when the supporting-document limit is reached", async () => {
      db.client.query
        .mockResolvedValueOnce({
          rows: [{ id: submissionId, status: "draft" }],
        })
        .mockResolvedValueOnce({ rows: [{ document_count: 3 }] });

      await expect(
        addEventSubmissionDocumentWithUploadToken(
          submissionId,
          userId,
          metadata,
          nonce,
        ),
      ).resolves.toEqual({
        error: "DOCUMENT_LIMIT_REACHED",
      });

      expect(db.client.query).toHaveBeenCalledTimes(2);
      expect(db.client.query.mock.calls.some(([sql]) =>
        sql.includes("UPDATE event_submission_upload_tokens"),
      )).toBe(false);
    });

    it("does not consume a token for a submission not owned by the member", async () => {
      db.client.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        addEventSubmissionDocumentWithUploadToken(
          submissionId,
          userId,
          metadata,
          nonce,
        ),
      ).resolves.toBeNull();

      expect(db.client.query).toHaveBeenCalledTimes(1);
    });

    it("does not consume a token for a non-editable submission", async () => {
      db.client.query.mockResolvedValueOnce({
        rows: [{ id: submissionId, status: "submitted" }],
      });

      await expect(
        addEventSubmissionDocumentWithUploadToken(
          submissionId,
          userId,
          metadata,
          nonce,
        ),
      ).resolves.toEqual({
        error: "INVALID_STATUS",
        status: "submitted",
      });

      expect(db.client.query).toHaveBeenCalledTimes(1);
    });

    it("replaces an existing poster after consuming its token", async () => {
      const poster = {
        ...metadata,
        documentType: "poster",
        originalName: "reunion.webp",
        storagePath: "submission-1/new-poster.upload",
        mimeType: "image/webp",
        fileSizeBytes: 2048,
      };

      const document = {
        id: "poster-2",
        document_type: "poster",
      };

      db.client.query
        .mockResolvedValueOnce({
          rows: [{ id: submissionId, status: "draft" }],
        })
        .mockResolvedValueOnce({ rows: [{ nonce }] })
        .mockResolvedValueOnce({
          rows: [{ storage_path: "submission-1/old-poster.png" }],
        })
        .mockResolvedValueOnce({ rows: [document] });

      await expect(
        addEventSubmissionDocumentWithUploadToken(
          submissionId,
          userId,
          poster,
          nonce,
        ),
      ).resolves.toEqual({
        document,
        replacedStoragePath: "submission-1/old-poster.png",
      });

      expect(db.client.query).toHaveBeenCalledTimes(4);
      expect(db.client.query.mock.calls[1][0]).toContain(
        "UPDATE event_submission_upload_tokens",
      );
      expect(db.client.query.mock.calls[2][0]).toContain(
        "DELETE FROM event_submission_documents",
      );
      expect(db.client.query.mock.calls[3][0]).toContain(
        "INSERT INTO event_submission_documents",
      );
    });

    it("propagates insertion failures so the transaction can roll back token consumption", async () => {
      db.client.query
        .mockResolvedValueOnce({
          rows: [{ id: submissionId, status: "draft" }],
        })
        .mockResolvedValueOnce({ rows: [{ document_count: 1 }] })
        .mockResolvedValueOnce({ rows: [{ nonce }] })
        .mockRejectedValueOnce(new Error("Database insertion failed"));

      await expect(
        addEventSubmissionDocumentWithUploadToken(
          submissionId,
          userId,
          metadata,
          nonce,
        ),
      ).rejects.toThrow("Database insertion failed");

      expect(db.client.query).toHaveBeenCalledTimes(4);
      expect(db.client.query.mock.calls[2][0]).toContain(
        "UPDATE event_submission_upload_tokens",
      );
      expect(db.client.query.mock.calls[3][0]).toContain(
        "INSERT INTO event_submission_documents",
      );
    });

    it("requires the upload token nonce", async () => {
      await expect(
        addEventSubmissionDocumentWithUploadToken(
          submissionId,
          userId,
          metadata,
          null,
        ),
      ).rejects.toThrow("Upload token nonce is required.");

      expect(db.withTransaction).not.toHaveBeenCalled();
    });
  });
});
