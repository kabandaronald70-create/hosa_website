import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  upload: vi.fn(),
  createSignedUrl: vi.fn(),
  remove: vi.fn(),
  fileTypeFromBuffer: vi.fn(),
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
      projectBucket: "project-files",
      signedUrlTtlSeconds: 60,
    },
  },
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: {
    error: mocks.loggerError,
    warn: mocks.loggerWarn,
  },
}));

vi.mock("file-type", () => ({
  fileTypeFromBuffer: mocks.fileTypeFromBuffer,
}));

import {
  uploadProjectFile,
  uploadProjectImage,
  createProjectSignedUrl,
  removeProjectFile,
  cleanupProjectFile,
} from "../src/services/projectFileService.js";

describe("Project File Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.from.mockReturnValue({
      upload: mocks.upload,
      createSignedUrl: mocks.createSignedUrl,
      remove: mocks.remove,
    });

    mocks.upload.mockResolvedValue({ error: null });

    mocks.createSignedUrl.mockResolvedValue({
      data: {
        signedUrl: "https://example.com/private-project-file",
      },
      error: null,
    });

    mocks.remove.mockResolvedValue({ error: null });

    mocks.fileTypeFromBuffer.mockImplementation(async (buffer) =>
      buffer.toString().includes("image")
        ? { mime: "image/png" }
        : { mime: "application/pdf" },
    );
  });

  describe("uploadProjectImage", () => {
    it("uploads an image using a random private object key", async () => {
      const buffer = Buffer.from("valid image contents");

      const result = await uploadProjectImage(
        "user-1",
        buffer,
        "image/png",
        "project.png",
      );

      expect(result).toMatch(/^[0-9a-f-]+\.png$/i);
      expect(result).not.toContain("project.png");
      expect(result).not.toContain("https://");

      expect(mocks.fileTypeFromBuffer).toHaveBeenCalledWith(buffer);

      expect(mocks.from).toHaveBeenCalledWith("project-files");

      expect(mocks.upload).toHaveBeenCalledWith(result, buffer, {
        contentType: "image/png",
        cacheControl: "0",
        upsert: false,
      });
    });
  });

  describe("uploadProjectFile", () => {
    it("uploads a document and returns its private storage key", async () => {
      const buffer = Buffer.from("valid PDF contents");

      const result = await uploadProjectFile(
        "user-1",
        buffer,
        "application/pdf",
        "monthly-report.pdf",
      );

      expect(result.originalName).toBe("monthly-report.pdf");
      expect(result.storagePath).toMatch(/^[0-9a-f-]+\.pdf$/i);
      expect(result.storagePath).not.toContain("https://");

      expect(mocks.fileTypeFromBuffer).toHaveBeenCalledWith(buffer);

      expect(mocks.upload).toHaveBeenCalledWith(
        result.storagePath,
        buffer,
        {
          contentType: "application/pdf",
          cacheControl: "0",
          upsert: false,
        },
      );
    });

    it("sanitizes the original filename", async () => {
      const result = await uploadProjectFile(
        "user-1",
        Buffer.from("valid PDF contents"),
        "application/pdf",
        "../../monthly\r\nreport.pdf",
      );

      expect(result.originalName).toBe("monthlyreport.pdf");
      expect(result.storagePath).not.toContain("..");
      expect(result.storagePath).not.toContain("monthly");
    });
  });

  describe("upload validation", () => {
    it("rejects empty image files", async () => {
      await expect(
        uploadProjectImage("user-1", Buffer.alloc(0), "image/png", "x.png"),
      ).rejects.toMatchObject({
        status: 400,
        code: "EMPTY_FILE",
      });

      expect(mocks.fileTypeFromBuffer).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects empty document files", async () => {
      await expect(
        uploadProjectFile(
          "user-1",
          Buffer.alloc(0),
          "application/pdf",
          "report.pdf",
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "EMPTY_FILE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects files larger than 10 MB", async () => {
      const buffer = Buffer.alloc(10 * 1024 * 1024 + 1);

      await expect(
        uploadProjectImage("user-1", buffer, "image/png", "large.png"),
      ).rejects.toMatchObject({
        status: 413,
        code: "FILE_TOO_LARGE",
      });

      expect(mocks.fileTypeFromBuffer).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects files when content validation fails", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      await expect(
        uploadProjectFile(
          "user-1",
          Buffer.from("not a document"),
          "application/pdf",
          "report.pdf",
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });
  });

  describe("storage upload failures", () => {
    it("reports project image upload failures", async () => {
      mocks.upload.mockResolvedValue({
        error: new Error("Storage unavailable"),
      });

      await expect(
        uploadProjectImage(
          "user-1",
          Buffer.from("image"),
          "image/png",
          "image.png",
        ),
      ).rejects.toMatchObject({
        status: 502,
        code: "STORAGE_UPLOAD_FAILED",
      });

      expect(mocks.loggerError).toHaveBeenCalled();
    });
  });

  describe("createProjectSignedUrl", () => {
    it("generates a short-lived signed URL", async () => {
      const result = await createProjectSignedUrl("project-file.pdf");

      expect(result).toBe(
        "https://example.com/private-project-file",
      );

      expect(mocks.from).toHaveBeenCalledWith("project-files");

      expect(mocks.createSignedUrl).toHaveBeenCalledWith(
        "project-file.pdf",
        60,
        undefined,
      );
    });

    it("sets a safe download filename when requested", async () => {
      await createProjectSignedUrl(
        "project-file.pdf",
        "../../report.pdf",
      );

      expect(mocks.createSignedUrl).toHaveBeenCalledWith(
        "project-file.pdf",
        60,
        { download: "report.pdf" },
      );
    });

    it("rejects missing storage paths", async () => {
      await expect(
        createProjectSignedUrl(null),
      ).rejects.toMatchObject({
        status: 404,
        code: "PROJECT_FILE_NOT_FOUND",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("handles signed URL generation failures", async () => {
      mocks.createSignedUrl.mockResolvedValue({
        data: null,
        error: new Error("Signed URL unavailable"),
      });

      await expect(
        createProjectSignedUrl("project-file.pdf"),
      ).rejects.toMatchObject({
        status: 502,
        code: "SIGNED_URL_FAILED",
      });

      expect(mocks.loggerError).toHaveBeenCalled();
    });

    it("rejects responses without a signed URL", async () => {
      mocks.createSignedUrl.mockResolvedValue({
        data: {},
        error: null,
      });

      await expect(
        createProjectSignedUrl("project-file.pdf"),
      ).rejects.toMatchObject({
        status: 502,
        code: "SIGNED_URL_FAILED",
      });
    });
  });

  describe("removeProjectFile", () => {
    it("removes the specified private object", async () => {
      await expect(
        removeProjectFile("project-file.pdf"),
      ).resolves.toBeUndefined();

      expect(mocks.from).toHaveBeenCalledWith("project-files");
      expect(mocks.remove).toHaveBeenCalledWith(["project-file.pdf"]);
    });

    it("does nothing when the storage path is missing", async () => {
      await expect(
        removeProjectFile(null),
      ).resolves.toBeUndefined();

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("reports storage deletion failures", async () => {
      mocks.remove.mockResolvedValue({
        error: new Error("Deletion failed"),
      });

      await expect(
        removeProjectFile("project-file.pdf"),
      ).rejects.toMatchObject({
        status: 502,
        code: "STORAGE_DELETE_FAILED",
      });

      expect(mocks.loggerError).toHaveBeenCalled();
    });
  });

  describe("cleanupProjectFile", () => {
    it("does not throw when cleanup fails", async () => {
      mocks.remove.mockResolvedValue({
        error: new Error("Cleanup failed"),
      });

      await expect(
        cleanupProjectFile("project-file.pdf"),
      ).resolves.toBeUndefined();

      expect(mocks.loggerWarn).toHaveBeenCalled();
    });

    it("does nothing when the storage path is missing", async () => {
      await expect(
        cleanupProjectFile(null),
      ).resolves.toBeUndefined();

      expect(mocks.from).not.toHaveBeenCalled();
    });
  });
});
