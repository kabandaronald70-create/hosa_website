import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: db.query,
}));

import {
  DIRECT_UPLOAD_CLEANUP_GRACE_HOURS,
  DIRECT_UPLOAD_CLEANUP_BATCH_SIZE,
  DIRECT_UPLOAD_CLEANUP_FEATURES,
  listAbandonedDirectUploads,
  lockAbandonedDirectUploadAuthorization,
  deleteAbandonedDirectUploadAuthorization,
} from "../src/models/directUploadCleanupModel.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const NONCE = "22222222-2222-4222-8222-222222222222";
const PATH = `${USER_ID}/upload.jpg`;

const BUCKETS = {
  avatar: "avatars",
  businessLogo: "business-logos",
  document: "hosa-documents",
  project: "project-files",
  contributionProof: "contribution-proofs",
  regionalReport: "regional-reports",
};

const DETAILS = {
  nonce: NONCE,
  userId: USER_ID,
  featureKey: "avatar",
  resourceType: "profile",
  bucketId: BUCKETS.avatar,
  storagePath: PATH,
};

describe("Direct upload cleanup model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.query.mockResolvedValue({ rows: [] });
  });

  it("uses a 24-hour grace period and a batch size of 100", () => {
    expect(DIRECT_UPLOAD_CLEANUP_GRACE_HOURS).toBe(24);
    expect(DIRECT_UPLOAD_CLEANUP_BATCH_SIZE).toBe(100);
  });

  it("defines all seven authoritative storage references", () => {
    expect(DIRECT_UPLOAD_CLEANUP_FEATURES).toEqual({
      avatar: {
        resourceType: "profile",
        table: "member_profiles",
        column: "avatar_path",
        bucketKey: "avatar",
      },
      business_logo: {
        resourceType: "business",
        table: "businesses",
        column: "logo_path",
        bucketKey: "businessLogo",
      },
      document: {
        resourceType: "document",
        table: "documents",
        column: "file_path",
        bucketKey: "document",
      },
      project_image: {
        resourceType: "project",
        table: "projects",
        column: "image_path",
        bucketKey: "project",
      },
      project_attachment: {
        resourceType: "project",
        table: "project_attachments",
        column: "file_path",
        bucketKey: "project",
      },
      contribution_proof: {
        resourceType: "contribution",
        table: "contributions",
        column: "payment_proof_path",
        bucketKey: "contributionProof",
      },
      regional_report: {
        resourceType: "regional_report",
        table: "regional_reports",
        column: "file_path",
        bucketKey: "regionalReport",
      },
    });
  });

  describe("listAbandonedDirectUploads", () => {
    it("lists only expired, unconsumed and unreferenced authorizations", async () => {
      const records = [{ nonce: NONCE, storage_path: PATH }];
      db.query.mockResolvedValueOnce({ rows: records });

      await expect(
        listAbandonedDirectUploads({ buckets: BUCKETS }),
      ).resolves.toEqual(records);

      const [sql, params] = db.query.mock.calls[0];

      expect(sql).toContain("ua.consumed_at IS NULL");
      expect(sql).toContain("ua.expires_at <= now()");
      expect(sql).toContain("INTERVAL '1 hour'");
      expect(sql).toContain("NOT EXISTS");
      expect(sql).toContain("member_profiles");
      expect(sql).toContain("businesses");
      expect(sql).toContain("documents");
      expect(sql).toContain("projects");
      expect(sql).toContain("project_attachments");
      expect(sql).toContain("contributions");
      expect(sql).toContain("regional_reports");
      expect(sql).toContain("ORDER BY ua.expires_at ASC");
      expect(sql).toContain("LIMIT $9");

      expect(params).toEqual([
        BUCKETS.avatar,
        BUCKETS.businessLogo,
        BUCKETS.document,
        BUCKETS.project,
        BUCKETS.project,
        BUCKETS.contributionProof,
        BUCKETS.regionalReport,
        24,
        100,
      ]);
    });

    it("accepts a custom grace period and batch size", async () => {
      await listAbandonedDirectUploads({
        buckets: BUCKETS,
        graceHours: 48,
        limit: 25,
      });

      expect(db.query.mock.calls[0][1].slice(-2)).toEqual([48, 25]);
    });

    it("rejects missing bucket configuration", async () => {
      await expect(
        listAbandonedDirectUploads(),
      ).rejects.toThrow("Direct upload cleanup buckets are required.");

      expect(db.query).not.toHaveBeenCalled();
    });

    it("rejects an incomplete bucket configuration", async () => {
      const incomplete = { ...BUCKETS };
      delete incomplete.project;

      await expect(
        listAbandonedDirectUploads({ buckets: incomplete }),
      ).rejects.toThrow("project bucket ID is required.");

      expect(db.query).not.toHaveBeenCalled();
    });

    it.each([0, -1, 1.5, NaN])(
      "rejects invalid grace period %s",
      async (graceHours) => {
        await expect(
          listAbandonedDirectUploads({ buckets: BUCKETS, graceHours }),
        ).rejects.toThrow("Grace period must be a positive integer.");

        expect(db.query).not.toHaveBeenCalled();
      },
    );

    it.each([0, -1, 1.5, NaN])(
      "rejects invalid batch size %s",
      async (limit) => {
        await expect(
          listAbandonedDirectUploads({ buckets: BUCKETS, limit }),
        ).rejects.toThrow("Batch size must be a positive integer.");

        expect(db.query).not.toHaveBeenCalled();
      },
    );
  });

  describe("lockAbandonedDirectUploadAuthorization", () => {
    let client;

    beforeEach(() => {
      client = {
        query: vi.fn().mockResolvedValue({ rows: [] }),
      };
    });

    it("locks and revalidates an eligible avatar authorization", async () => {
      client.query.mockResolvedValueOnce({ rows: [{ nonce: NONCE }] });

      await expect(
        lockAbandonedDirectUploadAuthorization(client, DETAILS),
      ).resolves.toBe(true);

      const [sql, params] = client.query.mock.calls[0];

      expect(sql).toContain("SELECT ua.nonce");
      expect(sql).toContain("public.upload_authorizations");
      expect(sql).toContain("ua.feature_key = $3");
      expect(sql).toContain("ua.resource_type = $4");
      expect(sql).toContain("ua.consumed_at IS NULL");
      expect(sql).toContain("NOT EXISTS");
      expect(sql).toContain("member_profiles");
      expect(sql).toContain("avatar_path");
      expect(sql).toContain("FOR UPDATE OF ua");

      expect(params).toEqual([
        NONCE,
        USER_ID,
        "avatar",
        "profile",
        BUCKETS.avatar,
        PATH,
        24,
      ]);

      expect(db.query).not.toHaveBeenCalled();
    });

    it.each([
      ["business_logo", "business", "businesses", "logo_path", BUCKETS.businessLogo],
      ["document", "document", "documents", "file_path", BUCKETS.document],
      ["project_image", "project", "projects", "image_path", BUCKETS.project],
      ["project_attachment", "project", "project_attachments", "file_path", BUCKETS.project],
      ["contribution_proof", "contribution", "contributions", "payment_proof_path", BUCKETS.contributionProof],
      ["regional_report", "regional_report", "regional_reports", "file_path", BUCKETS.regionalReport],
    ])(
      "uses the correct reference for %s",
      async (featureKey, resourceType, table, column, bucketId) => {
        const details = {
          ...DETAILS,
          featureKey,
          resourceType,
          bucketId,
        };

        await lockAbandonedDirectUploadAuthorization(client, details);

        const sql = client.query.mock.calls[0][0];

        expect(sql).toContain(`public.${table}`);
        expect(sql).toContain(`referenced.${column}`);
      },
    );

    it("returns false when the authorization is no longer eligible", async () => {
      await expect(
        lockAbandonedDirectUploadAuthorization(client, DETAILS),
      ).resolves.toBe(false);
    });

    it("requires a transaction client", async () => {
      await expect(
        lockAbandonedDirectUploadAuthorization(null, DETAILS),
      ).rejects.toThrow("A database transaction client is required.");
    });

    it("rejects an unsupported feature", async () => {
      await expect(
        lockAbandonedDirectUploadAuthorization(client, {
          ...DETAILS,
          featureKey: "unknown",
        }),
      ).rejects.toThrow("Unsupported direct upload cleanup feature.");

      expect(client.query).not.toHaveBeenCalled();
    });

    it("rejects a mismatched resource type", async () => {
      await expect(
        lockAbandonedDirectUploadAuthorization(client, {
          ...DETAILS,
          resourceType: "business",
        }),
      ).rejects.toThrow("Invalid resource type for cleanup feature.");

      expect(client.query).not.toHaveBeenCalled();
    });
  });

  describe("deleteAbandonedDirectUploadAuthorization", () => {
    let client;

    beforeEach(() => {
      client = {
        query: vi.fn().mockResolvedValue({ rows: [] }),
      };
    });

    it("conditionally deletes an eligible unreferenced authorization", async () => {
      client.query.mockResolvedValueOnce({ rows: [{ nonce: NONCE }] });

      await expect(
        deleteAbandonedDirectUploadAuthorization(client, DETAILS),
      ).resolves.toBe(true);

      const [sql, params] = client.query.mock.calls[0];

      expect(sql).toContain("DELETE FROM public.upload_authorizations ua");
      expect(sql).toContain("ua.consumed_at IS NULL");
      expect(sql).toContain("NOT EXISTS");
      expect(sql).toContain("member_profiles");
      expect(params).toEqual([
        NONCE,
        USER_ID,
        "avatar",
        "profile",
        BUCKETS.avatar,
        PATH,
        24,
      ]);
    });

    it("returns false when no authorization was deleted", async () => {
      await expect(
        deleteAbandonedDirectUploadAuthorization(client, DETAILS),
      ).resolves.toBe(false);
    });

    it("requires a transaction client", async () => {
      await expect(
        deleteAbandonedDirectUploadAuthorization(null, DETAILS),
      ).rejects.toThrow("A database transaction client is required.");
    });

    it("rejects incomplete details without querying", async () => {
      await expect(
        deleteAbandonedDirectUploadAuthorization(client, {
          nonce: NONCE,
        }),
      ).rejects.toThrow("User ID is required.");

      expect(client.query).not.toHaveBeenCalled();
    });
  });
});