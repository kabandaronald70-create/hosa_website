import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: db.query,
}));

import {
  AVATAR_UPLOAD_CLEANUP_GRACE_HOURS,
  AVATAR_UPLOAD_CLEANUP_BATCH_SIZE,
  listAbandonedAvatarUploads,
  isAvatarPathReferenced,
  lockAbandonedAvatarAuthorization,
  deleteAbandonedAvatarAuthorization,
} from "../src/models/avatarUploadCleanupModel.js";

const BUCKET = "avatars";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const NONCE = "22222222-2222-4222-8222-222222222222";
const PATH = `${USER_ID}/avatar.jpg`;

describe("Avatar upload cleanup model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.query.mockResolvedValue({ rows: [] });
  });

  it("uses a 24-hour grace period and a bounded batch", () => {
    expect(AVATAR_UPLOAD_CLEANUP_GRACE_HOURS).toBe(24);
    expect(AVATAR_UPLOAD_CLEANUP_BATCH_SIZE).toBe(100);
  });

  describe("listAbandonedAvatarUploads", () => {
    it("lists only expired, unconsumed, unreferenced avatar uploads", async () => {
      const records = [{
        nonce: NONCE,
        user_id: USER_ID,
        bucket_id: BUCKET,
        storage_path: PATH,
      }];

      db.query.mockResolvedValueOnce({ rows: records });

      await expect(
        listAbandonedAvatarUploads({ bucketId: BUCKET }),
      ).resolves.toEqual(records);

      const [sql, params] = db.query.mock.calls[0];

      expect(sql).toContain("ua.feature_key = 'avatar'");
      expect(sql).toContain("ua.resource_type = 'profile'");
      expect(sql).toContain("ua.consumed_at IS NULL");
      expect(sql).toContain("NOT EXISTS");
      expect(sql).toContain("mp.avatar_path = ua.storage_path");
      expect(sql).toContain("INTERVAL '1 hour'");
      expect(params).toEqual([BUCKET, 24, 100]);
    });

    it("accepts a custom grace period and batch size", async () => {
      await listAbandonedAvatarUploads({
        bucketId: BUCKET,
        graceHours: 48,
        limit: 25,
      });

      expect(db.query.mock.calls[0][1]).toEqual([
        BUCKET,
        48,
        25,
      ]);
    });

    it("rejects a missing bucket", async () => {
      await expect(
        listAbandonedAvatarUploads(),
      ).rejects.toThrow("Avatar bucket ID is required.");

      expect(db.query).not.toHaveBeenCalled();
    });

    it.each([0, -1, 1.5, NaN])(
      "rejects an invalid grace period: %s",
      async (graceHours) => {
        await expect(
          listAbandonedAvatarUploads({
            bucketId: BUCKET,
            graceHours,
          }),
        ).rejects.toThrow("Grace period must be a positive integer.");

        expect(db.query).not.toHaveBeenCalled();
      },
    );

    it.each([0, -1, 1.5, NaN])(
      "rejects an invalid batch size: %s",
      async (limit) => {
        await expect(
          listAbandonedAvatarUploads({
            bucketId: BUCKET,
            limit,
          }),
        ).rejects.toThrow("Batch size must be a positive integer.");

        expect(db.query).not.toHaveBeenCalled();
      },
    );
  });

  describe("isAvatarPathReferenced", () => {
    it("returns true when a member profile references the path", async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ referenced: true }],
      });

      await expect(
        isAvatarPathReferenced(PATH),
      ).resolves.toBe(true);

      expect(db.query.mock.calls[0][0]).toContain(
        "FROM public.member_profiles",
      );

      expect(db.query.mock.calls[0][1]).toEqual([PATH]);
    });

    it("returns false when no member profile references the path", async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ referenced: false }],
      });

      await expect(
        isAvatarPathReferenced(PATH),
      ).resolves.toBe(false);
    });

    it("rejects an empty path", async () => {
      await expect(
        isAvatarPathReferenced(""),
      ).rejects.toThrow("Avatar storage path is required.");

      expect(db.query).not.toHaveBeenCalled();
    });
  });

  describe("transaction-based authorization cleanup", () => {
    const client = {
      query: vi.fn(),
    };

    const details = {
      nonce: NONCE,
      userId: USER_ID,
      bucketId: BUCKET,
      storagePath: PATH,
    };

    beforeEach(() => {
      client.query.mockReset();
      client.query.mockResolvedValue({ rows: [] });
    });

    describe("lockAbandonedAvatarAuthorization", () => {
      it("locks and revalidates an eligible authorization", async () => {
        client.query.mockResolvedValueOnce({
          rows: [{ nonce: NONCE }],
        });

        await expect(
          lockAbandonedAvatarAuthorization(client, details),
        ).resolves.toBe(true);

        const [sql, params] = client.query.mock.calls[0];

        expect(sql).toContain("SELECT ua.nonce");
        expect(sql).toContain("FROM public.upload_authorizations ua");
        expect(sql).toContain("ua.feature_key = 'avatar'");
        expect(sql).toContain("ua.resource_type = 'profile'");
        expect(sql).toContain("ua.consumed_at IS NULL");
        expect(sql).toContain("NOT EXISTS");
        expect(sql).toContain("FOR UPDATE OF ua");

        expect(params).toEqual([
          NONCE,
          USER_ID,
          BUCKET,
          PATH,
          24,
        ]);

        expect(db.query).not.toHaveBeenCalled();
      });

      it("returns false when the authorization is no longer eligible", async () => {
        client.query.mockResolvedValueOnce({ rows: [] });

        await expect(
          lockAbandonedAvatarAuthorization(client, details),
        ).resolves.toBe(false);
      });

      it("requires a transaction client", async () => {
        await expect(
          lockAbandonedAvatarAuthorization(null, details),
        ).rejects.toThrow("A database transaction client is required.");
      });

      it("rejects incomplete authorization details", async () => {
        await expect(
          lockAbandonedAvatarAuthorization(client, {
            nonce: NONCE,
            userId: USER_ID,
            bucketId: BUCKET,
          }),
        ).rejects.toThrow("Avatar storage path is required.");

        expect(client.query).not.toHaveBeenCalled();
      });

      it("rejects an invalid grace period", async () => {
        await expect(
          lockAbandonedAvatarAuthorization(client, {
            ...details,
            graceHours: 0,
          }),
        ).rejects.toThrow("Grace period must be a positive integer.");

        expect(client.query).not.toHaveBeenCalled();
      });
    });

    describe("deleteAbandonedAvatarAuthorization", () => {
      it("deletes only an expired, unconsumed, unreferenced avatar authorization", async () => {
        client.query.mockResolvedValueOnce({
          rows: [{ nonce: NONCE }],
        });

        await expect(
          deleteAbandonedAvatarAuthorization(client, details),
        ).resolves.toBe(true);

        const [sql, params] = client.query.mock.calls[0];

        expect(sql).toContain("DELETE FROM public.upload_authorizations ua");
        expect(sql).toContain("ua.feature_key = 'avatar'");
        expect(sql).toContain("ua.resource_type = 'profile'");
        expect(sql).toContain("ua.consumed_at IS NULL");
        expect(sql).toContain("NOT EXISTS");
        expect(sql).toContain("RETURNING ua.nonce");

        expect(params).toEqual([
          NONCE,
          USER_ID,
          BUCKET,
          PATH,
          24,
        ]);

        expect(db.query).not.toHaveBeenCalled();
      });

      it("returns false when the authorization is no longer eligible", async () => {
        client.query.mockResolvedValueOnce({ rows: [] });

        await expect(
          deleteAbandonedAvatarAuthorization(client, details),
        ).resolves.toBe(false);
      });

      it("requires a transaction client", async () => {
        await expect(
          deleteAbandonedAvatarAuthorization(null, details),
        ).rejects.toThrow("A database transaction client is required.");
      });

      it("rejects incomplete authorization details", async () => {
        await expect(
          deleteAbandonedAvatarAuthorization(client, {
            nonce: NONCE,
            userId: USER_ID,
            bucketId: BUCKET,
          }),
        ).rejects.toThrow("Avatar storage path is required.");

        expect(client.query).not.toHaveBeenCalled();
      });
    });
  });
});