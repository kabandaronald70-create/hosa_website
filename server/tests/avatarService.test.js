import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  upload: vi.fn(),
  createSignedUrl: vi.fn(),
  remove: vi.fn(),
  fileTypeFromBuffer: vi.fn(),
  getProfileByUserId: vi.fn(),
  setAvatarPath: vi.fn(),
  clearAvatarPath: vi.fn(),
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
      avatarBucket: "avatars",
      signedUrlTtlSeconds: 60,
    },
  },
}));

vi.mock("file-type", () => ({
  fileTypeFromBuffer: mocks.fileTypeFromBuffer,
}));

vi.mock("../src/models/profileModel.js", () => ({
  getProfileByUserId: mocks.getProfileByUserId,
  setAvatarPath: mocks.setAvatarPath,
  clearAvatarPath: mocks.clearAvatarPath,
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: {
    error: mocks.loggerError,
    warn: mocks.loggerWarn,
  },
}));

import {
  uploadUserAvatar,
  deleteUserAvatar,
  signAvatarPath,
} from "../src/services/avatarService.js";

describe("Avatar Service", () => {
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
        signedUrl: "https://example.com/private-avatar",
      },
      error: null,
    });
    mocks.remove.mockResolvedValue({ error: null });

    mocks.fileTypeFromBuffer.mockResolvedValue({
      mime: "image/jpeg",
      ext: "jpg",
    });

    mocks.getProfileByUserId.mockResolvedValue(null);
    mocks.setAvatarPath.mockResolvedValue({});
    mocks.clearAvatarPath.mockResolvedValue({});
  });

  describe("uploadUserAvatar", () => {
    it("rejects an empty file", async () => {
      await expect(
        uploadUserAvatar("member-1", Buffer.alloc(0)),
      ).rejects.toMatchObject({
        status: 400,
        code: "EMPTY_FILE",
      });

      expect(mocks.fileTypeFromBuffer).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects files larger than 2 MB", async () => {
      await expect(
        uploadUserAvatar("member-1", Buffer.alloc(2 * 1024 * 1024 + 1)),
      ).rejects.toMatchObject({
        status: 413,
        code: "FILE_TOO_LARGE",
      });

      expect(mocks.fileTypeFromBuffer).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it.each([
      ["image/jpeg", "jpg"],
      ["image/png", "png"],
      ["image/webp", "webp"],
    ])("accepts genuine %s images", async (mime, extension) => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime,
        ext: extension,
      });

      const buffer = Buffer.from("test image content");
      const result = await uploadUserAvatar("member-1", buffer);

      expect(result.path).toMatch(
        new RegExp(`^member-1/[0-9a-f-]+\\.${extension}$`, "i"),
      );

      expect(result.signedUrl).toBe(
        "https://example.com/private-avatar",
      );

      expect(mocks.from).toHaveBeenCalledWith("avatars");

      expect(mocks.upload).toHaveBeenCalledWith(
        result.path,
        buffer,
        {
          contentType: mime,
          cacheControl: "3600",
          upsert: false,
        },
      );

      expect(mocks.setAvatarPath).toHaveBeenCalledWith(
        "member-1",
        result.path,
      );
    });

    it.each([
      "application/pdf",
      "image/gif",
      "text/plain",
      "image/svg+xml",
    ])("rejects unsupported detected type %s", async (mime) => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime,
        ext: "unknown",
      });

      await expect(
        uploadUserAvatar("member-1", Buffer.from("test content")),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
      expect(mocks.setAvatarPath).not.toHaveBeenCalled();
    });

    it("rejects files whose actual type cannot be detected", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      await expect(
        uploadUserAvatar("member-1", Buffer.from("not an image")),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("does not upload when Supabase storage rejects the upload", async () => {
      mocks.upload.mockResolvedValue({
        error: new Error("Storage unavailable"),
      });

      await expect(
        uploadUserAvatar("member-1", Buffer.from("image")),
      ).rejects.toMatchObject({
        status: 502,
        code: "STORAGE_UPLOAD_FAILED",
      });

      expect(mocks.loggerError).toHaveBeenCalled();
      expect(mocks.setAvatarPath).not.toHaveBeenCalled();
    });

    it("removes the new object if saving its path to the database fails", async () => {
      mocks.setAvatarPath.mockRejectedValue(
        new Error("Database update failed"),
      );

      await expect(
        uploadUserAvatar("member-1", Buffer.from("image")),
      ).rejects.toThrow("Database update failed");

      expect(mocks.remove).toHaveBeenCalledWith([
        expect.stringMatching(/^member-1\/[0-9a-f-]+\.jpg$/i),
      ]);

      expect(mocks.loggerError).toHaveBeenCalled();
      expect(mocks.createSignedUrl).not.toHaveBeenCalled();
    });

    it("removes the previous avatar after successfully replacing it", async () => {
      mocks.getProfileByUserId.mockResolvedValue({
        avatar_path: "member-1/old-avatar.jpg",
      });

      const result = await uploadUserAvatar(
        "member-1",
        Buffer.from("new image"),
      );

      expect(mocks.setAvatarPath).toHaveBeenCalledWith(
        "member-1",
        result.path,
      );

      expect(mocks.remove).toHaveBeenCalledWith([
        "member-1/old-avatar.jpg",
      ]);
    });

    it("does not remove anything when the member has no previous avatar", async () => {
      await uploadUserAvatar("member-1", Buffer.from("image"));

      expect(mocks.remove).not.toHaveBeenCalled();
    });

    it("continues successfully when previous-avatar cleanup fails", async () => {
      mocks.getProfileByUserId.mockResolvedValue({
        avatar_path: "member-1/old-avatar.jpg",
      });

      mocks.remove.mockResolvedValue({
        error: new Error("Storage cleanup failed"),
      });

      const result = await uploadUserAvatar(
        "member-1",
        Buffer.from("new image"),
      );

      expect(result.path).toMatch(/^member-1\/[0-9a-f-]+\.jpg$/i);
      expect(mocks.loggerWarn).toHaveBeenCalled();
    });
  });

  describe("deleteUserAvatar", () => {
    it("returns removed false when the member has no avatar", async () => {
      const result = await deleteUserAvatar("member-1");

      expect(result).toEqual({ removed: false });
      expect(mocks.clearAvatarPath).not.toHaveBeenCalled();
      expect(mocks.remove).not.toHaveBeenCalled();
    });

    it("clears the database path and removes the stored avatar", async () => {
      mocks.getProfileByUserId.mockResolvedValue({
        avatar_path: "member-1/avatar.jpg",
      });

      const result = await deleteUserAvatar("member-1");

      expect(result).toEqual({ removed: true });
      expect(mocks.clearAvatarPath).toHaveBeenCalledWith("member-1");
      expect(mocks.remove).toHaveBeenCalledWith([
        "member-1/avatar.jpg",
      ]);
    });

    it("still completes when storage cleanup fails", async () => {
      mocks.getProfileByUserId.mockResolvedValue({
        avatar_path: "member-1/avatar.jpg",
      });

      mocks.remove.mockRejectedValue(
        new Error("Storage unavailable"),
      );

      const result = await deleteUserAvatar("member-1");

      expect(result).toEqual({ removed: true });
      expect(mocks.clearAvatarPath).toHaveBeenCalledWith("member-1");
      expect(mocks.loggerWarn).toHaveBeenCalled();
    });
  });

  describe("signAvatarPath", () => {
    it("returns null when no object path is supplied", async () => {
      await expect(signAvatarPath(null)).resolves.toBeNull();

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("generates a signed URL using the configured bucket and expiry", async () => {
      await expect(
        signAvatarPath("member-1/avatar.jpg"),
      ).resolves.toBe("https://example.com/private-avatar");

      expect(mocks.from).toHaveBeenCalledWith("avatars");

      expect(mocks.createSignedUrl).toHaveBeenCalledWith(
        "member-1/avatar.jpg",
        60,
      );
    });

    it("returns null and logs a warning when signing fails", async () => {
      mocks.createSignedUrl.mockResolvedValue({
        data: null,
        error: new Error("Signing failed"),
      });

      await expect(
        signAvatarPath("member-1/avatar.jpg"),
      ).resolves.toBeNull();

      expect(mocks.loggerWarn).toHaveBeenCalled();
    });
  });
});
