import { pool, shutdownPool, withTransactionOnClient } from "../src/config/db.js";
import { logger } from "../src/utils/logger.js";
import { cleanupAbandonedDirectUploads } from "../src/services/directUploadCleanupService.js";

// Shared with the legacy avatar cleanup worker to prevent concurrent runs.
const DIRECT_UPLOAD_CLEANUP_LOCK = 741852964;
const workerArgs = process.argv.slice(2);
const dryRun =
  workerArgs.length === 1 && workerArgs[0] === "--dry-run";

let lockClient = null;
let lockAcquired = false;

function safeErrorMessage(error) {
  return error instanceof Error ? error.message : "Unknown error";
}

try {
  if (workerArgs.length > 0 && !dryRun) {
    throw new Error("Unsupported cleanup worker arguments.");
  }

  lockClient = await pool.connect();

  const lockResult = await lockClient.query(
    "SELECT pg_try_advisory_lock($1::bigint) AS locked",
    [DIRECT_UPLOAD_CLEANUP_LOCK],
  );

  lockAcquired = lockResult.rows[0]?.locked === true;

  if (!lockAcquired) {
    logger.info(
      "Another upload cleanup process is already running. Skipping this run.",
    );
  } else {
    const result = await cleanupAbandonedDirectUploads({
      dryRun,
      queryClient: lockClient,
      transactionRunner: (callback) =>
        withTransactionOnClient(lockClient, callback),
    });

    logger.info(
      result,
      dryRun ? "Direct upload cleanup dry-run finished." : "Direct upload cleanup process finished.",
    );

    if (result.failed > 0) {
      process.exitCode = 1;
    }
  }
} catch (error) {
  logger.error(
    { error: safeErrorMessage(error) },
    "Direct upload cleanup encountered an unexpected error.",
  );

  process.exitCode = 1;
} finally {
  if (lockClient) {
    try {
      if (lockAcquired) {
        await lockClient.query(
          "SELECT pg_advisory_unlock($1::bigint)",
          [DIRECT_UPLOAD_CLEANUP_LOCK],
        );
      }
    } catch (error) {
      logger.error(
        { error: safeErrorMessage(error) },
        "Could not release the direct upload cleanup lock.",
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
      "Could not close the direct upload cleanup database pool.",
    );

    process.exitCode = 1;
  }
}