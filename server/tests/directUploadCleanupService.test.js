import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listAbandonedDirectUploads: vi.fn(),
  lockAbandonedDirectUploadAuthorization: vi.fn(),
  deleteAbandonedDirectUploadAuthorization: vi.fn(),
  withTransaction: vi.fn(),
  transactionClient: {
    query: vi.fn(),
  },
  storageFrom: vi.fn(),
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
      businessLogoBucket: "business-logos",
      documentBucket: "hosa-documents",
      projectBucket: "project-files",
      contributionProofBucket: "contribution-proofs",
      regionalReportBucket: "regional-reports",
    },
  },
}));

vi.mock("../src/config/db.js", () => ({
  withTransaction: mocks.withTransaction,
}));

vi.mock("../src/config/supabase.js", () => ({
  supabase: {
    storage: {
      from: mocks.storageFrom,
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

vi.mock("../src/models/directUploadCleanupModel.js", () => ({
  DIRECT_UPLOAD_CLEANUP_BATCH_SIZE: 100,
  DIRECT_UPLOAD_CLEANUP_GRACE_HOURS: 24,
  DIRECT_UPLOAD_CLEANUP_FEATURES: {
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
  },
  listAbandonedDirectUploads: mocks.listAbandonedDirectUploads,
  lockAbandonedDirectUploadAuthorization:
    mocks.lockAbandonedDirectUploadAuthorization,
  deleteAbandonedDirectUploadAuthorization:
    mocks.deleteAbandonedDirectUploadAuthorization,
}));

import {
  cleanupAbandonedDirectUploads,
} from "../src/services/directUploadCleanupService.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const FILE_ID = "22222222-2222-4222-8222-222222222222";

const FEATURES = [
  {
    featureKey: "avatar",
    resourceType: "profile",
    bucketId: "avatars",
    prefix: true,
    extension: "webp",
  },
  {
    featureKey: "business_logo",
    resourceType: "business",
    bucketId: "business-logos",
    prefix: true,
    extension: "png",
  },
  {
    featureKey: "document",
    resourceType: "document",
    bucketId: "hosa-documents",
    prefix: false,
    extension: "pdf",
  },
  {
    featureKey: "project_image",
    resourceType: "project",
    bucketId: "project-files",
    prefix: false,
    extension: "jpg",
  },
  {
    featureKey: "project_attachment",
    resourceType: "project",
    bucketId: "project-files",
    prefix: false,
    extension: "docx",
  },
  {
    featureKey: "contribution_proof",
    resourceType: "contribution",
    bucketId: "contribution-proofs",
    prefix: true,
    extension: "jpg",
  },
  {
    featureKey: "regional_report",
    resourceType: "regional_report",
    bucketId: "regional-reports",
    prefix: true,
    extension: "pdf",
  },
];

function makeCandidate(feature, overrides = {}) {
  return {
    nonce: `nonce-${feature.featureKey}`,
    user_id: USER_ID,
    feature_key: feature.featureKey,
    resource_type: feature.resourceType,
    bucket_id: feature.bucketId,
    storage_path: feature.prefix
      ? `${USER_ID}/${FILE_ID}.${feature.extension}`
      : `${FILE_ID}.${feature.extension}`,
    ...overrides,
  };
}

describe("Direct upload cleanup service", () => {
  beforeEach(async () => {
    vi.clearAllMocks();

    const { env } = await import("../src/config/env.js");
    env.supabase.documentBucket = "hosa-documents";

    mocks.withTransaction.mockImplementation(
      async (callback) => callback(mocks.transactionClient),
    );

    mocks.listAbandonedDirectUploads.mockResolvedValue([
      makeCandidate(FEATURES[0]),
    ]);

    mocks.lockAbandonedDirectUploadAuthorization.mockResolvedValue(true);

    mocks.deleteAbandonedDirectUploadAuthorization.mockResolvedValue(true);

    mocks.exists.mockResolvedValue({
      data: true,
      error: null,
    });

    mocks.remove.mockResolvedValue({
      data: [],
      error: null,
    });

    mocks.storageFrom.mockReturnValue({
      exists: mocks.exists,
      remove: mocks.remove,
    });
  });

  it("lists candidates using all configured buckets and default limits", async () => {
    await cleanupAbandonedDirectUploads();

    expect(mocks.listAbandonedDirectUploads).toHaveBeenCalledWith({
      buckets: {
        avatar: "avatars",
        businessLogo: "business-logos",
        document: "hosa-documents",
        project: "project-files",
        contributionProof: "contribution-proofs",
        regionalReport: "regional-reports",
      },
      graceHours: 24,
      limit: 100,
    });
  });

  it("accepts custom grace period and batch size", async () => {
    await cleanupAbandonedDirectUploads({
      graceHours: 48,
      limit: 25,
    });

    expect(mocks.listAbandonedDirectUploads).toHaveBeenCalledWith(
      expect.objectContaining({
        graceHours: 48,
        limit: 25,
      }),
    );
  });

  it.each(FEATURES)(
    "cleans up the $featureKey feature using its configured bucket",
    async (feature) => {
      const candidate = makeCandidate(feature);

      mocks.listAbandonedDirectUploads.mockResolvedValue([candidate]);

      const result = await cleanupAbandonedDirectUploads();

      expect(mocks.storageFrom).toHaveBeenCalledWith(feature.bucketId);
      expect(mocks.exists).toHaveBeenCalledWith(candidate.storage_path);
      expect(mocks.remove).toHaveBeenCalledWith([candidate.storage_path]);

      expect(mocks.lockAbandonedDirectUploadAuthorization).toHaveBeenCalledWith(
        mocks.transactionClient,
        {
          nonce: candidate.nonce,
          userId: USER_ID,
          featureKey: feature.featureKey,
          resourceType: feature.resourceType,
          bucketId: feature.bucketId,
          storagePath: candidate.storage_path,
        },
        { graceHours: 24 },
      );

      expect(mocks.deleteAbandonedDirectUploadAuthorization).toHaveBeenCalledWith(
        mocks.transactionClient,
        {
          nonce: candidate.nonce,
          userId: USER_ID,
          featureKey: feature.featureKey,
          resourceType: feature.resourceType,
          bucketId: feature.bucketId,
          storagePath: candidate.storage_path,
        },
        { graceHours: 24 },
      );

      expect(result).toMatchObject({
        scanned: 1,
        removed: 1,
        failed: 0,
      });
    },
  );

  it("dry-run reports existing objects without deleting Storage objects or authorizations", async () => {
    const result = await cleanupAbandonedDirectUploads({
      dryRun: true,
    });

    expect(result).toMatchObject({
      scanned: 1,
      dryRun: true,
      wouldRemove: 1,
      wouldBeAlreadyAbsent: 0,
      removed: 0,
      alreadyAbsent: 0,
      failed: 0,
    });

    expect(mocks.lockAbandonedDirectUploadAuthorization).toHaveBeenCalledTimes(1);
    expect(mocks.exists).toHaveBeenCalledTimes(1);
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.deleteAbandonedDirectUploadAuthorization).not.toHaveBeenCalled();
  });

  it("dry-run reports absent objects without deleting their authorizations", async () => {
    mocks.exists.mockResolvedValue({
      data: false,
      error: null,
    });

    const result = await cleanupAbandonedDirectUploads({
      dryRun: true,
    });

    expect(result).toMatchObject({
      scanned: 1,
      dryRun: true,
      wouldRemove: 0,
      wouldBeAlreadyAbsent: 1,
      removed: 0,
      alreadyAbsent: 0,
      failed: 0,
    });

    expect(mocks.exists).toHaveBeenCalledTimes(1);
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.deleteAbandonedDirectUploadAuthorization).not.toHaveBeenCalled();
  });
  it("locks the authorization before checking, removing, and deleting", async () => {
    const order = [];

    mocks.lockAbandonedDirectUploadAuthorization.mockImplementation(
      async () => {
        order.push("lock");
        return true;
      },
    );

    mocks.exists.mockImplementation(async () => {
      order.push("exists");
      return { data: true, error: null };
    });

    mocks.remove.mockImplementation(async () => {
      order.push("remove");
      return { error: null };
    });

    mocks.deleteAbandonedDirectUploadAuthorization.mockImplementation(
      async () => {
        order.push("delete");
        return true;
      },
    );

    await cleanupAbandonedDirectUploads();

    expect(order).toEqual([
      "lock",
      "exists",
      "remove",
      "delete",
    ]);

    expect(mocks.withTransaction).toHaveBeenCalledTimes(1);
  });

  it("does not access Storage when the authorization is no longer eligible", async () => {
    mocks.lockAbandonedDirectUploadAuthorization.mockResolvedValue(false);

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.exists).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.deleteAbandonedDirectUploadAuthorization).not.toHaveBeenCalled();

    expect(result.authorizationRetained).toBe(1);
    expect(result.failed).toBe(0);
  });

  it("counts an already absent object and deletes its authorization", async () => {
    mocks.exists.mockResolvedValue({
      data: false,
      error: null,
    });

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.deleteAbandonedDirectUploadAuthorization).toHaveBeenCalledTimes(1);
    expect(result.alreadyAbsent).toBe(1);
    expect(result.removed).toBe(0);
  });

  it("rejects a candidate whose bucket does not match configuration", async () => {
    mocks.listAbandonedDirectUploads.mockResolvedValue([
      makeCandidate(FEATURES[0], {
        bucket_id: "another-bucket",
      }),
    ]);

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.storageFrom).not.toHaveBeenCalled();
    expect(result.skippedUnsafePath).toBe(1);
  });

  it("rejects a candidate with an invalid resource type", async () => {
    mocks.listAbandonedDirectUploads.mockResolvedValue([
      makeCandidate(FEATURES[0], {
        resource_type: "business",
      }),
    ]);

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(result.skippedUnsafePath).toBe(1);
  });

  it.each([
    "../other.jpg",
    "another-user/file.jpg",
    "user-1/../file.jpg",
    "user-1\\file.jpg",
    "user-1/not-a-uuid.jpg",
    "user-1/22222222-2222-4222-8222-222222222222.exe",
  ])("rejects an unsafe avatar storage path: %s", async (storagePath) => {
    mocks.listAbandonedDirectUploads.mockResolvedValue([
      makeCandidate(FEATURES[0], { storage_path: storagePath }),
    ]);

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.storageFrom).not.toHaveBeenCalled();
    expect(result.skippedUnsafePath).toBe(1);
  });

  it.each([
    "../file.pdf",
    "folder/22222222-2222-4222-8222-222222222222.pdf",
    "not-a-uuid.pdf",
    "22222222-2222-4222-8222-222222222222.exe",
  ])("rejects an unsafe document storage path: %s", async (storagePath) => {
    mocks.listAbandonedDirectUploads.mockResolvedValue([
      makeCandidate(FEATURES[2], { storage_path: storagePath }),
    ]);

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.storageFrom).not.toHaveBeenCalled();
    expect(result.skippedUnsafePath).toBe(1);
  });

  it("retains authorization when Storage existence returns an error", async () => {
    mocks.exists.mockResolvedValue({
      data: null,
      error: new Error("Storage existence failed"),
    });

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.deleteAbandonedDirectUploadAuthorization).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
  });

  it("retains authorization when Storage existence throws", async () => {
    mocks.exists.mockRejectedValue(new Error("Storage unavailable"));

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.deleteAbandonedDirectUploadAuthorization).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
  });

  it("retains authorization when Storage returns an invalid existence result", async () => {
    mocks.exists.mockResolvedValue({
      data: null,
      error: null,
    });

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.deleteAbandonedDirectUploadAuthorization).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
  });

  it("retains authorization when Storage removal returns an error", async () => {
    mocks.remove.mockResolvedValue({
      error: new Error("Storage deletion failed"),
    });

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.deleteAbandonedDirectUploadAuthorization).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
    expect(result.removed).toBe(0);
  });

  it("retains authorization when Storage removal throws", async () => {
    mocks.remove.mockRejectedValue(new Error("Storage unavailable"));

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.deleteAbandonedDirectUploadAuthorization).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
  });

  it("reports failure when conditional authorization deletion fails", async () => {
    mocks.deleteAbandonedDirectUploadAuthorization.mockResolvedValue(false);

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.remove).toHaveBeenCalledTimes(1);
    expect(result.failed).toBe(1);
    expect(result.removed).toBe(0);
  });

  it("continues processing later candidates after one candidate fails", async () => {
    mocks.listAbandonedDirectUploads.mockResolvedValue([
      makeCandidate(FEATURES[0]),
      makeCandidate(FEATURES[1]),
    ]);

    mocks.remove
      .mockRejectedValueOnce(new Error("First removal failed"))
      .mockResolvedValueOnce({ error: null });

    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.withTransaction).toHaveBeenCalledTimes(2);
    expect(mocks.remove).toHaveBeenCalledTimes(2);
    expect(result.failed).toBe(1);
    expect(result.removed).toBe(1);
  });

  it("fails before querying candidates when a bucket is missing", async () => {
    const { env } = await import("../src/config/env.js");
    env.supabase.documentBucket = "";

    await expect(
      cleanupAbandonedDirectUploads(),
    ).rejects.toThrow("The Supabase document bucket is not configured correctly.");

    expect(mocks.listAbandonedDirectUploads).not.toHaveBeenCalled();
  });

  it("logs the completed batch result", async () => {
    const result = await cleanupAbandonedDirectUploads();

    expect(mocks.loggerInfo).toHaveBeenCalledWith(
      result,
      "Abandoned direct upload cleanup batch finished.",
    );
  });

  it("logs candidates skipped because their paths are unsafe", async () => {
    mocks.listAbandonedDirectUploads.mockResolvedValue([
      makeCandidate(FEATURES[0], {
        storage_path: "another-user/file.webp",
      }),
    ]);

    await cleanupAbandonedDirectUploads();

    expect(mocks.loggerWarn).toHaveBeenCalledTimes(1);
  });

  it("logs individual candidate failures", async () => {
    mocks.exists.mockRejectedValue(new Error("Storage unavailable"));

    await cleanupAbandonedDirectUploads();

    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
  });

  it("uses an injected transaction runner instead of the pool transaction", async () => {
    const transactionRunner = vi.fn(
      async (callback) => callback(mocks.transactionClient),
    );

    const result = await cleanupAbandonedDirectUploads({
      queryClient: mocks.transactionClient,
      transactionRunner,
    });

    expect(transactionRunner).toHaveBeenCalledTimes(1);
    expect(mocks.listAbandonedDirectUploads).toHaveBeenCalledWith(
      expect.objectContaining({
        client: mocks.transactionClient,
      }),
    );
    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(result.removed).toBe(1);
  });
});