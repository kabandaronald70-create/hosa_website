import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  detectEventFile: vi.fn(),
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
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
      documentBucket: "hosa-documents",
    },
  },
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
  uploadDocumentToStorage,
  removeDocumentFromStorage,
  cleanupDocumentFromStorage,
  MAX_DOCUMENT_BYTES,
} from "../src/services/documentService.js";

describe("Document Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.from.mockReturnValue({
      upload: mocks.upload,
      remove: mocks.remove,
    });

    mocks.detectEventFile.mockResolvedValue({
      extension: "pdf",
      mimeType: "application/pdf",
    });

    mocks.upload.mockResolvedValue({ error: null });
    mocks.remove.mockResolvedValue({ error: null });
  });

  describe("uploadDocumentToStorage", () => {
    it("rejects uploads without a user ID", async () => {
      await expect(
        uploadDocumentToStorage(null, Buffer.from("document")),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOADER",
      });

      expect(mocks.detectEventFile).not.toHaveBeenCalled();
      expect(mocks.upload).not.toHaveBeenCalled();
    });

    it("rejects empty or invalid buffers", async () => {
      await expect(
        uploadDocumentToStorage("user-123", Buffer.alloc(0)),
      ).rejects.toMatchObject({
        status: 400,
        code: "EMPTY_FILE",
      });

      await expect(
        uploadDocumentToStorage("user-123", "not-a-buffer"),
      ).rejects.toMatchObject({
        status: 400,
        code: "EMPTY_FILE",
      });

      expect(mocks.upload).not.toHaveBeenCalled();
    });

    it("rejects documents larger than 10 MB", async () => {
      const oversizedBuffer = Buffer.alloc(MAX_DOCUMENT_BYTES + 1);

      await expect(
        uploadDocumentToStorage("user-123", oversizedBuffer),
      ).rejects.toMatchObject({
        status: 413,
        code: "FILE_TOO_LARGE",
      });

      expect(mocks.detectEventFile).not.toHaveBeenCalled();
      expect(mocks.upload).not.toHaveBeenCalled();
    });

    it("validates actual file contents before uploading", async () => {
      const buffer = Buffer.from("invalid document");
      const validationError = new Error("Invalid document format");

      mocks.detectEventFile.mockRejectedValueOnce(validationError);

      await expect(
        uploadDocumentToStorage(
          "user-123",
          buffer,
          "application/pdf",
          "document.pdf",
        ),
      ).rejects.toBe(validationError);

      expect(mocks.upload).not.toHaveBeenCalled();
    });

    it("uploads validated documents using a random storage path", async () => {
      const buffer = Buffer.from("valid document");

      const storagePath = await uploadDocumentToStorage(
        "user-123",
        buffer,
        "application/pdf",
        "../../untrusted.pdf",
      );

      expect(storagePath).toMatch(
        /^[0-9a-f-]{36}\.pdf$/i,
      );

      expect(mocks.detectEventFile).toHaveBeenCalledWith(
        buffer,
        "supporting_document",
        {
          maxLegacyWordStreamBytes: MAX_DOCUMENT_BYTES,
        },
      );

      expect(mocks.from).toHaveBeenCalledWith("hosa-documents");

      expect(mocks.upload).toHaveBeenCalledWith(
        storagePath,
        buffer,
        {
          contentType: "application/pdf",
          cacheControl: "0",
          upsert: false,
        },
      );
    });

    it("logs and returns a safe error when storage upload fails", async () => {
      mocks.upload.mockResolvedValueOnce({
        error: { message: "Storage unavailable" },
      });

      await expect(
        uploadDocumentToStorage(
          "user-123",
          Buffer.from("valid document"),
        ),
      ).rejects.toMatchObject({
        status: 502,
        code: "STORAGE_UPLOAD_FAILED",
        message: "Could not store the document.",
      });

      expect(mocks.loggerError).toHaveBeenCalledOnce();
    });
  });

  describe("removeDocumentFromStorage", () => {
    it("does nothing when the storage path is empty", async () => {
      await removeDocumentFromStorage(null);

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("removes a document from the configured bucket", async () => {
      await removeDocumentFromStorage("document-123.pdf");

      expect(mocks.from).toHaveBeenCalledWith("hosa-documents");
      expect(mocks.remove).toHaveBeenCalledWith([
        "document-123.pdf",
      ]);
    });

    it("logs and throws when storage deletion fails", async () => {
      mocks.remove.mockResolvedValueOnce({
        error: { message: "Deletion failed" },
      });

      await expect(
        removeDocumentFromStorage("document-123.pdf"),
      ).rejects.toMatchObject({
        status: 502,
        code: "STORAGE_DELETE_FAILED",
      });

      expect(mocks.loggerError).toHaveBeenCalledOnce();
    });
  });

  describe("cleanupDocumentFromStorage", () => {
    it("does not propagate storage cleanup failures", async () => {
      mocks.remove.mockResolvedValueOnce({
        error: { message: "Cleanup failed" },
      });

      await expect(
        cleanupDocumentFromStorage("document-123.pdf"),
      ).resolves.toBeUndefined();

      expect(mocks.loggerWarn).toHaveBeenCalledOnce();
    });
  });
});
