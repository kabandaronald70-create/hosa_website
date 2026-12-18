import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listAbandonedAvatarUploads: vi.fn(),
  lockAbandonedAvatarAuthorization: vi.fn(),
  deleteAbandonedAvatarAuthorization: vi.fn(),
  withTransaction: vi.fn(),
  transactionClient: {
    query: vi.fn(),
  },
  exists: vi.fn(),
  remove: vi.fn(),
  loggerInfo: vi.fn(),
  loggerWarn: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("../src/config/env.js", () => ({
  env: {
    supabase: {
      avatarBucket: "avatars",
    },
  },
}));

vi.mock("../src/config/db.js", () => ({
  withTransaction: mocks.withTransaction,
}));

vi.mock("../src/config/supabase.js", () => ({
  supabase: {
    storage: {
      from: vi.fn(() => ({
        exists: mocks.exists,
        remove: mocks.remove,
      })),
    },
  },
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: {
    info: mocks.loggerInfo,
    warn: mocks.loggerWarn,
    error: mocks.loggerError,
  },
}));

vi.mock("../src/models/avatarUploadCleanupModel.js", () => ({
  AVATAR_UPLOAD_CLEANUP_BATCH_SIZE: 100,
  AVATAR_UPLOAD_CLEANUP_GRACE_HOURS: 24,
  listAbandonedAvatarUploads: mocks.listAbandonedAvatarUploads,
  lockAbandonedAvatarAuthorization:
    mocks.lockAbandonedAvatarAuthorization,
  deleteAbandonedAvatarAuthorization:
    mocks.deleteAbandonedAvatarAuthorization,
}));

import {
  cleanupAbandonedAvatarUploads,
} from "../src/services/avatarUploadCleanupService.js";

const candidate = {
  nonce: "nonce-1",
  user_id: "user-1",
  bucket_id: "avatars",
  storage_path: "user-1/avatar-1.webp",
};

describe("Avatar upload cleanup service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.withTransaction.mockImplementation(
      async (callback) => callback(mocks.transactionClient),
    );

    mocks.listAbandonedAvatarUploads.mockResolvedValue([candidate]);
    mocks.lockAbandonedAvatarAuthorization.mockResolvedValue(true);
    mocks.exists.mockResolvedValue({ data: true, error: null });
    mocks.remove.mockResolvedValue({ error: null });
    mocks.deleteAbandonedAvatarAuthorization.mockResolvedValue(true);
  });

  it("lists candidates using the configured bucket and default limits", async () => {
    await cleanupAbandonedAvatarUploads();

    expect(mocks.listAbandonedAvatarUploads).toHaveBeenCalledWith({
      bucketId: "avatars",
      graceHours: 24,
      limit: 100,
    });
  });

  it("locks the authorization before checking and removing storage", async () => {
    const order = [];

    mocks.lockAbandonedAvatarAuthorization.mockImplementation(async () => {
      order.push("lock");
      return true;
    });

    mocks.exists.mockImplementation(async () => {
      order.push("exists");
      return { data: true, error: null };
    });

    mocks.remove.mockImplementation(async () => {
      order.push("remove");
      return { error: null };
    });

    mocks.deleteAbandonedAvatarAuthorization.mockImplementation(
      async () => {
        order.push("delete");
        return true;
      },
    );

    const result = await cleanupAbandonedAvatarUploads();

    expect(order).toEqual(["lock", "exists", "remove", "delete"]);

    expect(mocks.withTransaction).toHaveBeenCalledTimes(1);

    expect(mocks.lockAbandonedAvatarAuthorization).toHaveBeenCalledWith(
      mocks.transactionClient,
      {
        nonce: candidate.nonce,
        userId: candidate.user_id,
        bucketId: "avatars",
        storagePath: candidate.storage_path,
        graceHours: 24,
      },
    );

    expect(mocks.exists).toHaveBeenCalledWith(candidate.storage_path);
    expect(mocks.remove).toHaveBeenCalledWith([candidate.storage_path]);

    expect(mocks.deleteAbandonedAvatarAuthorization).toHaveBeenCalledWith(
      mocks.transactionClient,
      {
        nonce: candidate.nonce,
        userId: candidate.user_id,
        bucketId: "avatars",
        storagePath: candidate.storage_path,
        graceHours: 24,
      },
    );

    expect(result).toMatchObject({
      scanned: 1,
      removed: 1,
      failed: 0,
      authorizationRetained: 0,
    });
  });

  it("does not access storage when the authorization is no longer eligible", async () => {
    mocks.lockAbandonedAvatarAuthorization.mockResolvedValue(false);

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.exists).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.deleteAbandonedAvatarAuthorization).not.toHaveBeenCalled();

    expect(result.authorizationRetained).toBe(1);
    expect(result.removed).toBe(0);
    expect(result.failed).toBe(0);
  });

  it("skips candidates whose bucket does not match the configured bucket", async () => {
    mocks.listAbandonedAvatarUploads.mockResolvedValue([
      { ...candidate, bucket_id: "another-bucket" },
    ]);

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.exists).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(result.skippedUnsafePath).toBe(1);
  });

  it("skips paths outside the candidate user's directory", async () => {
    mocks.listAbandonedAvatarUploads.mockResolvedValue([
      { ...candidate, storage_path: "another-user/avatar.webp" },
    ]);

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(result.skippedUnsafePath).toBe(1);
  });

  it("skips paths containing traversal segments", async () => {
    mocks.listAbandonedAvatarUploads.mockResolvedValue([
      { ...candidate, storage_path: "user-1/../other/avatar.webp" },
    ]);

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(result.skippedUnsafePath).toBe(1);
  });

  it("retains the authorization when Supabase returns a storage error", async () => {
    mocks.remove.mockResolvedValue({
      error: new Error("Storage deletion failed"),
    });

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.deleteAbandonedAvatarAuthorization).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
    expect(result.removed).toBe(0);
  });

  it("retains the authorization when Supabase throws", async () => {
    mocks.remove.mockRejectedValue(new Error("Storage unavailable"));

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.deleteAbandonedAvatarAuthorization).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
    expect(result.removed).toBe(0);
  });

  it("reports failure when conditional authorization deletion fails", async () => {
    mocks.deleteAbandonedAvatarAuthorization.mockResolvedValue(false);

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.remove).toHaveBeenCalledTimes(1);
    expect(result.failed).toBe(1);
    expect(result.authorizationRetained).toBe(0);
    expect(result.removed).toBe(0);
  });

  it("continues processing later candidates after one candidate fails", async () => {
    mocks.listAbandonedAvatarUploads.mockResolvedValue([
      candidate,
      {
        ...candidate,
        nonce: "nonce-2",
        storage_path: "user-1/avatar-2.webp",
      },
    ]);

    mocks.remove
      .mockRejectedValueOnce(new Error("First removal failed"))
      .mockResolvedValueOnce({ error: null });

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.withTransaction).toHaveBeenCalledTimes(2);
    expect(mocks.remove).toHaveBeenCalledTimes(2);
    expect(mocks.deleteAbandonedAvatarAuthorization).toHaveBeenCalledTimes(1);

    expect(result.scanned).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.removed).toBe(1);
  });

  it("supports custom batch limits and grace periods", async () => {
    await cleanupAbandonedAvatarUploads({
      limit: 25,
      graceHours: 48,
    });

    expect(mocks.listAbandonedAvatarUploads).toHaveBeenCalledWith({
      bucketId: "avatars",
      graceHours: 48,
      limit: 25,
    });
  });

  it("reports an empty batch without attempting storage operations", async () => {
    mocks.listAbandonedAvatarUploads.mockResolvedValue([]);

    const result = await cleanupAbandonedAvatarUploads();

    expect(result.scanned).toBe(0);
    expect(result.removed).toBe(0);
    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("deletes the authorization when the object is already absent", async () => {
    mocks.exists.mockResolvedValue({
      data: false,
      error: new Error("Object not found"),
    });

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.exists).toHaveBeenCalledWith(candidate.storage_path);
    expect(mocks.remove).not.toHaveBeenCalled();

    expect(mocks.deleteAbandonedAvatarAuthorization).toHaveBeenCalledWith(
      mocks.transactionClient,
      {
        nonce: candidate.nonce,
        userId: candidate.user_id,
        bucketId: "avatars",
        storagePath: candidate.storage_path,
        graceHours: 24,
      },
    );

    expect(result.alreadyAbsent).toBe(1);
    expect(result.removed).toBe(0);
    expect(result.failed).toBe(0);
  });

  it("does not delete storage or authorization when existence checking throws", async () => {
    mocks.exists.mockRejectedValue(new Error("Storage unavailable"));

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.deleteAbandonedAvatarAuthorization).not.toHaveBeenCalled();

    expect(result.failed).toBe(1);
    expect(result.removed).toBe(0);
  });

  it("rejects an invalid existence result without deleting anything", async () => {
    mocks.exists.mockResolvedValue({
      data: null,
      error: null,
    });

    const result = await cleanupAbandonedAvatarUploads();

    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.deleteAbandonedAvatarAuthorization).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
  });
});