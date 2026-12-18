import { env } from "../config/env.js";
import { supabase } from "../config/supabase.js";
import { withTransaction } from "../config/db.js";
import { logger } from "../utils/logger.js";
import {
  AVATAR_UPLOAD_CLEANUP_BATCH_SIZE,
  AVATAR_UPLOAD_CLEANUP_GRACE_HOURS,
  listAbandonedAvatarUploads,
  lockAbandonedAvatarAuthorization,
  deleteAbandonedAvatarAuthorization,
} from "../models/avatarUploadCleanupModel.js";

function isSafeAvatarStoragePath(userId, storagePath) {
  if (
    typeof userId !== "string" ||
    typeof storagePath !== "string" ||
    !storagePath.startsWith(`${userId}/`)
  ) {
    return false;
  }

  const parts = storagePath.split("/");

  return (
    parts.length === 2 &&
    parts[0] === userId &&
    parts[1].length > 0 &&
    !parts[1].includes("..")
  );
}

/**
 * Remove completed avatar uploads that were never attached to a profile.
 *
 * Each candidate is processed in its own transaction. Its authorization
 * row remains locked while the corresponding storage object is checked
 * and, if necessary, removed.
 */
export async function cleanupAbandonedAvatarUploads({
  limit = AVATAR_UPLOAD_CLEANUP_BATCH_SIZE,
  graceHours = AVATAR_UPLOAD_CLEANUP_GRACE_HOURS,
} = {}) {
  const bucketId = env.supabase.avatarBucket;

  if (!bucketId) {
    throw new Error("The Supabase avatar bucket is not configured.");
  }

  const candidates = await listAbandonedAvatarUploads({
    bucketId,
    graceHours,
    limit,
  });

  const result = {
    scanned: candidates.length,
    removed: 0,
    alreadyAbsent: 0,
    skippedReferenced: 0,
    skippedUnsafePath: 0,
    authorizationRetained: 0,
    failed: 0,
  };

  const storage = supabase.storage.from(bucketId);

  for (const candidate of candidates) {
    const {
      nonce,
      user_id: userId,
      bucket_id: candidateBucket,
      storage_path: storagePath,
    } = candidate;

    try {
      if (
        candidateBucket !== bucketId ||
        !isSafeAvatarStoragePath(userId, storagePath)
      ) {
        result.skippedUnsafePath += 1;

        logger.warn(
          { nonce, bucketId: candidateBucket },
          "Skipped avatar cleanup candidate with an unsafe storage path.",
        );
        continue;
      }

      const outcome = await withTransaction(async (client) => {
        const eligible = await lockAbandonedAvatarAuthorization(client, {
          nonce,
          userId,
          bucketId,
          storagePath,
          graceHours,
        });

        if (!eligible) {
          return { status: "not_eligible" };
        }

        const existence = await storage.exists(storagePath);

        if (existence.data === true) {
          const { error: storageError } = await storage.remove([storagePath]);

          if (storageError) {
            throw storageError;
          }
        } else if (existence.data !== false) {
          throw new Error(
            "Supabase returned an invalid avatar object existence result.",
          );
        }

        const deleted = await deleteAbandonedAvatarAuthorization(client, {
          nonce,
          userId,
          bucketId,
          storagePath,
          graceHours,
        });

        if (!deleted) {
          throw new Error(
            "Locked avatar upload authorization could not be deleted.",
          );
        }

        return {
          status: existence.data === true ? "removed" : "already_absent",
        };
      });

      if (outcome.status === "not_eligible") {
        result.authorizationRetained += 1;

        logger.info(
          { nonce, storagePath },
          "Skipped avatar cleanup because its authorization is no longer eligible.",
        );
      } else if (outcome.status === "removed") {
        result.removed += 1;
      } else {
        result.alreadyAbsent += 1;
      }
    } catch (error) {
      result.failed += 1;

      logger.error(
        { err: error, nonce, storagePath },
        "Could not clean up an abandoned avatar upload.",
      );
    }
  }

  logger.info(result, "Abandoned avatar upload cleanup batch finished.");

  return result;
}