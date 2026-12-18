import { pool, shutdownPool } from "../src/config/db.js";
import { logger } from "../src/utils/logger.js";
import { cleanupAbandonedAvatarUploads } from "../src/services/avatarUploadCleanupService.js";

const AVATAR_CLEANUP_LOCK = 741852964;

let lockClient = null;
let lockAcquired = false;

function safeErrorMessage(error) {
  return error instanceof Error ? error.message : "Unknown error";
}

try {
  lockClient = await pool.connect();

  const lockResult = await lockClient.query(
    "SELECT pg_try_advisory_lock($1::bigint) AS locked",
    [AVATAR_CLEANUP_LOCK],
  );

  lockAcquired = lockResult.rows[0]?.locked === true;

  if (!lockAcquired) {
    logger.info(
      "Another avatar cleanup process is already running. Skipping this run.",
    );
  } else {
    const result = await cleanupAbandonedAvatarUploads();

    logger.info(
      result,
      "Avatar upload cleanup process finished.",
    );

    if (result.failed > 0) {
      process.exitCode = 1;
    }
  }
} catch (error) {
  logger.error(
    { error: safeErrorMessage(error) },
    "Avatar upload cleanup encountered an unexpected error.",
  );

  process.exitCode = 1;
} finally {
  if (lockClient) {
    try {
      if (lockAcquired) {
        await lockClient.query(
          "SELECT pg_advisory_unlock($1::bigint)",
          [AVATAR_CLEANUP_LOCK],
        );
      }
    } catch (error) {
      logger.error(
        { error: safeErrorMessage(error) },
        "Could not release the avatar cleanup lock.",
      );

      process.exitCode = 1;
    } finally {
      lockClient.release();
    }
  }

  try {
    await shutdownPool();
  } catch (error) {
    logger.error(
      { error: safeErrorMessage(error) },
      "Could not close the avatar cleanup database pool.",
    );

    process.exitCode = 1;
  }
}