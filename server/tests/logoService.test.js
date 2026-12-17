import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  upload: vi.fn(),
  getPublicUrl: vi.fn(),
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
      url: "https://project.supabase.co",
      businessLogoBucket: "business-logos",
    },
  },
}));

vi.mock("file-type", () => ({
  fileTypeFromBuffer: mocks.fileTypeFromBuffer,
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: {
    error: mocks.loggerError,
    warn: mocks.loggerWarn,
  },
}));

import {
  uploadBusinessLogo,
  removeBusinessLogo,
} from "../src/services/logoService.js";

describe("Business Logo Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.from.mockReturnValue({
      upload: mocks.upload,
      getPublicUrl: mocks.getPublicUrl,
      remove: mocks.remove,
    });

    mocks.upload.mockResolvedValue({ error: null });
    mocks.getPublicUrl.mockImplementation((key) => ({
      data: {
        publicUrl: `https://project.supabase.co/storage/v1/object/public/business-logos/${key}`,
      },
    }));
    mocks.remove.mockResolvedValue({ error: null });

    mocks.fileTypeFromBuffer.mockResolvedValue({
      mime: "image/jpeg",
      ext: "jpg",
    });
  });

  describe("uploadBusinessLogo", () => {
    it("rejects an empty file", async () => {
      await expect(
        uploadBusinessLogo("member-1", Buffer.alloc(0)),
      ).rejects.toMatchObject({
        status: 400,
        code: "EMPTY_FILE",
      });

      expect(mocks.fileTypeFromBuffer).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects files larger than 2 MB", async () => {
      await expect(
        uploadBusinessLogo(
          "member-1",
          Buffer.alloc(2 * 1024 * 1024 + 1),
        ),
      ).rejects.toMatchObject({
        status: 413,
        code: "FILE_TOO_LARGE",
      });

      expect(mocks.fileTypeFromBuffer).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects unsupported detected file types", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "image/svg+xml",
        ext: "svg",
      });

      await expect(
        uploadBusinessLogo("member-1", Buffer.from("test")),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects files whose actual type cannot be detected", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      await expect(
        uploadBusinessLogo("member-1", Buffer.from("invalid")),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it.each([
      ["image/jpeg", "jpg"],
      ["image/png", "png"],
      ["image/webp", "webp"],
    ])("uploads detected %s images", async (mime, extension) => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime,
        ext: extension,
      });

      const buffer = Buffer.from("test image");
      const result = await uploadBusinessLogo(
        "member-1",
        buffer,
        "application/pdf",
        "malicious.pdf",
      );

      expect(result).toMatch(
        new RegExp(
          `^https://project\\.supabase\\.co/storage/v1/object/public/business-logos/member-1/[0-9a-f-]+\\.${extension}$`,
          "i",
        ),
      );

      const objectKey = result.split("/business-logos/")[1];

      expect(mocks.from).toHaveBeenCalledWith("business-logos");

      expect(mocks.upload).toHaveBeenCalledWith(
        objectKey,
        buffer,
        {
          contentType: mime,
          cacheControl: "3600",
          upsert: false,
        },
      );

      expect(mocks.getPublicUrl).toHaveBeenCalledWith(objectKey);
    });

    it("logs and rejects Supabase upload failures", async () => {
      mocks.upload.mockResolvedValue({
        error: new Error("Storage unavailable"),
      });

      await expect(
        uploadBusinessLogo("member-1", Buffer.from("image")),
      ).rejects.toMatchObject({
        status: 502,
        code: "STORAGE_UPLOAD_FAILED",
      });

      expect(mocks.loggerError).toHaveBeenCalled();
      expect(mocks.getPublicUrl).not.toHaveBeenCalled();
    });

    it("removes the uploaded object if no public URL is returned", async () => {
      mocks.getPublicUrl.mockReturnValue({
        data: { publicUrl: null },
      });

      await expect(
        uploadBusinessLogo("member-1", Buffer.from("image")),
      ).rejects.toMatchObject({
        status: 502,
        code: "STORAGE_URL_FAILED",
      });

      expect(mocks.remove).toHaveBeenCalledWith([
        expect.stringMatching(/^member-1\/[0-9a-f-]+\.jpg$/i),
      ]);
    });
  });

  describe("removeBusinessLogo", () => {
    const validUrl =
      "https://project.supabase.co/storage/v1/object/public/business-logos/member-1/550e8400-e29b-41d4-a716-446655440000.jpg";

    it("removes a valid logo belonging to the supplied user", async () => {
      await removeBusinessLogo(validUrl, "member-1");

      expect(mocks.from).toHaveBeenCalledWith("business-logos");
      expect(mocks.remove).toHaveBeenCalledWith([
        "member-1/550e8400-e29b-41d4-a716-446655440000.jpg",
      ]);
    });

    it("does nothing when the URL belongs to another origin", async () => {
      await removeBusinessLogo(
        validUrl.replace("project.supabase.co", "evil.example"),
        "member-1",
      );

      expect(mocks.remove).not.toHaveBeenCalled();
    });

    it("does nothing when the URL points to another bucket", async () => {
      await removeBusinessLogo(
        validUrl.replace("business-logos", "avatars"),
        "member-1",
      );

      expect(mocks.remove).not.toHaveBeenCalled();
    });

    it("does nothing when the logo belongs to another user", async () => {
      await removeBusinessLogo(validUrl, "member-2");

      expect(mocks.remove).not.toHaveBeenCalled();
    });

    it("does nothing for invalid or missing inputs", async () => {
      await removeBusinessLogo("not-a-url", "member-1");
      await removeBusinessLogo(validUrl, null);
      await removeBusinessLogo(null, "member-1");

      expect(mocks.remove).not.toHaveBeenCalled();
    });

    it("does nothing when URL query parameters or fragments are present", async () => {
      await removeBusinessLogo(`${validUrl}?token=example`, "member-1");
      await removeBusinessLogo(`${validUrl}#fragment`, "member-1");

      expect(mocks.remove).not.toHaveBeenCalled();
    });

    it("does not fail when Supabase reports a removal error", async () => {
      mocks.remove.mockResolvedValue({
        error: new Error("Storage unavailable"),
      });

      await expect(
        removeBusinessLogo(validUrl, "member-1"),
      ).resolves.toBeUndefined();

      expect(mocks.loggerWarn).toHaveBeenCalled();
    });

    it("does not fail when Supabase removal throws", async () => {
      mocks.remove.mockRejectedValue(new Error("Network failure"));

      await expect(
        removeBusinessLogo(validUrl, "member-1"),
      ).resolves.toBeUndefined();

      expect(mocks.loggerWarn).toHaveBeenCalled();
    });
  });
});