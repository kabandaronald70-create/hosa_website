import { env } from "../config/env.js";
import { supabase } from "../config/supabase.js";
import { withTransaction } from "../config/db.js";
import { logger } from "../utils/logger.js";
import {
  DIRECT_UPLOAD_CLEANUP_BATCH_SIZE,
  DIRECT_UPLOAD_CLEANUP_GRACE_HOURS,
  DIRECT_UPLOAD_CLEANUP_FEATURES,
  listAbandonedDirectUploads,
  lockAbandonedDirectUploadAuthorization,
  deleteAbandonedDirectUploadAuthorization,
} from "../models/directUploadCleanupModel.js";

const BUCKETS = Object.freeze({
  avatar: () => env.supabase.avatarBucket,
  businessLogo: () => env.supabase.businessLogoBucket,
  document: () => env.supabase.documentBucket,
  project: () => env.supabase.projectBucket,
  contributionProof: () => env.supabase.contributionProofBucket,
  regionalReport: () => env.supabase.regionalReportBucket,
});

const USER_PREFIX_FEATURES = new Set([
  "avatar",
  "business_logo",
  "contribution_proof",
  "regional_report",
]);

const ALLOWED_EXTENSIONS = Object.freeze({
  avatar: new Set(["jpg", "png", "webp"]),
  business_logo: new Set(["jpg", "png", "webp"]),
  document: new Set(["pdf", "doc", "docx"]),
  project_image: new Set(["jpg", "png", "webp"]),
  project_attachment: new Set(["pdf", "doc", "docx"]),
  contribution_proof: new Set(["jpg", "png", "webp"]),
  regional_report: new Set(["pdf"]),
});

const UUID_FILENAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp|pdf|doc|docx)$/i;

function getConfiguredBuckets() {
  const buckets = {
    avatar: BUCKETS.avatar(),
    businessLogo: BUCKETS.businessLogo(),
    document: BUCKETS.document(),
    project: BUCKETS.project(),
    contributionProof: BUCKETS.contributionProof(),
    regionalReport: BUCKETS.regionalReport(),
  };

  for (const [key, bucketId] of Object.entries(buckets)) {
    if (
      typeof bucketId !== "string" ||
      !bucketId.trim() ||
      bucketId.length > 100
    ) {
      throw new Error(
        `The Supabase ${key} bucket is not configured correctly.`,
      );
    }
  }

  return buckets;
}

function isSafeStoragePath(candidate) {
  const {
    user_id: userId,
    feature_key: featureKey,
    storage_path: storagePath,
  } = candidate;

  if (
    typeof storagePath !== "string" ||
    storagePath.length === 0 ||
    storagePath.includes("\\") ||
    storagePath.includes("..")
  ) {
    return false;
  }

  const parts = storagePath.split("/");

  if (USER_PREFIX_FEATURES.has(featureKey)) {
    if (
      typeof userId !== "string" ||
      !userId ||
      userId.includes("/") ||
      parts.length !== 2 ||
      parts[0] !== userId
    ) {
      return false;
    }
  } else if (parts.length !== 1) {
    return false;
  }

  if (!UUID_FILENAME_PATTERN.test(parts.at(-1))) {
    return false;
  }

  const extension = parts.at(-1).split(".").at(-1).toLowerCase();

  return ALLOWED_EXTENSIONS[featureKey]?.has(extension) === true;
}

function getExpectedBucket(featureKey, buckets) {
  const feature = DIRECT_UPLOAD_CLEANUP_FEATURES[featureKey];

  if (!feature) {
    return null;
  }

  return buckets[feature.bucketKey] ?? null;
}

/**
 * Remove expired, unconsumed direct uploads that are not referenced
 * by their authoritative application records.
 *
 * Each candidate is processed in its own database transaction.
 * Its authorization remains locked while Storage is checked and,
 * if necessary, the object is removed.
 */
export async function cleanupAbandonedDirectUploads({
  limit = DIRECT_UPLOAD_CLEANUP_BATCH_SIZE,
  graceHours = DIRECT_UPLOAD_CLEANUP_GRACE_HOURS,
  transactionRunner = withTransaction,
  queryClient = null,
  dryRun = false,
} = {}) {
  const buckets = getConfiguredBuckets();

  const candidates = await listAbandonedDirectUploads({
    buckets,
    graceHours,
    limit,
    ...(queryClient ? { client: queryClient } : {}),
  });

  const result = {
    scanned: candidates.length,
    dryRun,
    removed: 0,
    alreadyAbsent: 0,
    wouldRemove: 0,
    wouldBeAlreadyAbsent: 0,

    skippedUnsafePath: 0,
    authorizationRetained: 0,
    failed: 0,
  };

  for (const candidate of candidates) {
    const {
      nonce,
      user_id: userId,
      feature_key: featureKey,
      resource_type: resourceType,
      bucket_id: candidateBucket,
      storage_path: storagePath,
    } = candidate;

    const expectedBucket = getExpectedBucket(featureKey, buckets);

    if (
      !expectedBucket ||
      candidateBucket !== expectedBucket ||
      resourceType !== DIRECT_UPLOAD_CLEANUP_FEATURES[featureKey]?.resourceType ||
      !isSafeStoragePath(candidate)
    ) {
      result.skippedUnsafePath += 1;

      logger.warn(
        { nonce, featureKey, bucketId: candidateBucket },
        "Skipped direct upload cleanup candidate with invalid feature, bucket, or storage path.",
      );

      continue;
    }

    try {
      const details = {
        nonce,
        userId,
        featureKey,
        resourceType,
        bucketId: expectedBucket,
        storagePath,
      };

      const outcome = await transactionRunner(async (client) => {
        const eligible = await lockAbandonedDirectUploadAuthorization(
          client,
          details,
          { graceHours },
        );

        if (!eligible) {
          return { status: "not_eligible" };
        }

        const storage = supabase.storage.from(expectedBucket);

        const existence = await storage.exists(storagePath);

        if (existence?.error) {
          throw existence.error;
        }

        if (
          existence?.data !== true &&
          existence?.data !== false
        ) {
          throw new Error(
            "Supabase returned an invalid direct upload existence result.",
          );
        }

        if (dryRun) {
          return {
            status: existence.data === true
              ? "would_remove"
              : "would_be_already_absent",
          };
        }

        if (existence.data === true) {
          const removal = await storage.remove([storagePath]);

          if (removal?.error) {
            throw removal.error;
          }
        }

        const deleted = await deleteAbandonedDirectUploadAuthorization(
          client,
          details,
          { graceHours },
        );

        if (!deleted) {
          throw new Error(
            "Locked direct upload authorization could not be deleted.",
          );
        }

        return {
          status: existence.data === true ? "removed" : "already_absent",
        };
      });

      if (outcome.status === "would_remove") {
        result.wouldRemove += 1;
      } else if (outcome.status === "would_be_already_absent") {
        result.wouldBeAlreadyAbsent += 1;
      } else if (outcome.status === "not_eligible") {
        result.authorizationRetained += 1;

        logger.info(
          { nonce, featureKey, storagePath },
          "Skipped direct upload cleanup because its authorization is no longer eligible.",
        );
      } else if (outcome.status === "removed") {
        result.removed += 1;
      } else {
        result.alreadyAbsent += 1;
      }
    } catch (error) {
      result.failed += 1;

      logger.error(
        { err: error, nonce, featureKey, storagePath },
        "Could not clean up an abandoned direct upload.",
      );
    }
  }

  logger.info(result, "Abandoned direct upload cleanup batch finished.");

  return result;
}