import { query } from "../config/db.js";

export const AVATAR_UPLOAD_CLEANUP_GRACE_HOURS = 24;
export const AVATAR_UPLOAD_CLEANUP_BATCH_SIZE = 100;

function requirePositiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer.`);
  }
}

function requireClient(client) {
  if (!client || typeof client.query !== "function") {
    throw new TypeError("A database transaction client is required.");
  }
}

/**
 * Find expired, unconsumed avatar uploads that are not attached
 * to any member profile.
 */
export async function listAbandonedAvatarUploads({
  bucketId,
  graceHours = AVATAR_UPLOAD_CLEANUP_GRACE_HOURS,
  limit = AVATAR_UPLOAD_CLEANUP_BATCH_SIZE,
} = {}) {
  if (!bucketId || typeof bucketId !== "string") {
    throw new TypeError("Avatar bucket ID is required.");
  }

  requirePositiveInteger(graceHours, "Grace period");
  requirePositiveInteger(limit, "Batch size");

  const { rows } = await query(
    `SELECT
       ua.nonce,
       ua.user_id,
       ua.bucket_id,
       ua.storage_path,
       ua.expires_at,
       ua.created_at
     FROM public.upload_authorizations ua
     WHERE ua.feature_key = 'avatar'
       AND ua.resource_type = 'profile'
       AND ua.bucket_id = $1
       AND ua.consumed_at IS NULL
       AND ua.expires_at <= now() - ($2 * INTERVAL '1 hour')
       AND NOT EXISTS (
         SELECT 1
           FROM public.member_profiles mp
          WHERE mp.avatar_path = ua.storage_path
       )
     ORDER BY ua.expires_at ASC
     LIMIT $3`,
    [bucketId, graceHours, limit],
  );

  return rows;
}

/**
 * Lock and revalidate one candidate inside the caller's transaction.
 *
 * The row lock serializes cleanup against upload authorization consumption.
 * Keep this transaction open until storage handling and authorization
 * deletion have completed.
 */
export async function lockAbandonedAvatarAuthorization(
  client,
  {
    nonce,
    userId,
    bucketId,
    storagePath,
    graceHours = AVATAR_UPLOAD_CLEANUP_GRACE_HOURS,
  } = {},
) {
  requireClient(client);

  if (!nonce) throw new TypeError("Upload nonce is required.");
  if (!userId) throw new TypeError("User ID is required.");
  if (!bucketId) throw new TypeError("Avatar bucket ID is required.");
  if (!storagePath) throw new TypeError("Avatar storage path is required.");

  requirePositiveInteger(graceHours, "Grace period");

  const { rows } = await client.query(
    `SELECT ua.nonce
       FROM public.upload_authorizations ua
      WHERE ua.nonce = $1
        AND ua.user_id = $2
        AND ua.feature_key = 'avatar'
        AND ua.resource_type = 'profile'
        AND ua.bucket_id = $3
        AND ua.storage_path = $4
        AND ua.consumed_at IS NULL
        AND ua.expires_at <= now() - ($5 * INTERVAL '1 hour')
        AND NOT EXISTS (
          SELECT 1
            FROM public.member_profiles mp
           WHERE mp.avatar_path = ua.storage_path
        )
      FOR UPDATE OF ua`,
    [nonce, userId, bucketId, storagePath, graceHours],
  );

  return rows.length === 1;
}

/**
 * Delete the locked authorization inside the same transaction.
 */
export async function deleteAbandonedAvatarAuthorization(
  client,
  {
    nonce,
    userId,
    bucketId,
    storagePath,
    graceHours = AVATAR_UPLOAD_CLEANUP_GRACE_HOURS,
  } = {},
) {
  requireClient(client);

  if (!nonce) throw new TypeError("Upload nonce is required.");
  if (!userId) throw new TypeError("User ID is required.");
  if (!bucketId) throw new TypeError("Avatar bucket ID is required.");
  if (!storagePath) throw new TypeError("Avatar storage path is required.");

  requirePositiveInteger(graceHours, "Grace period");

  const { rows } = await client.query(
    `DELETE FROM public.upload_authorizations ua
      WHERE ua.nonce = $1
        AND ua.user_id = $2
        AND ua.feature_key = 'avatar'
        AND ua.resource_type = 'profile'
        AND ua.bucket_id = $3
        AND ua.storage_path = $4
        AND ua.consumed_at IS NULL
        AND ua.expires_at <= now() - ($5 * INTERVAL '1 hour')
        AND NOT EXISTS (
          SELECT 1
            FROM public.member_profiles mp
           WHERE mp.avatar_path = ua.storage_path
        )
      RETURNING ua.nonce`,
    [nonce, userId, bucketId, storagePath, graceHours],
  );

  return rows.length === 1;
}

/**
 * Retained as a read-only diagnostic helper.
 */
export async function isAvatarPathReferenced(storagePath) {
  if (!storagePath || typeof storagePath !== "string") {
    throw new TypeError("Avatar storage path is required.");
  }

  const { rows } = await query(
    `SELECT EXISTS (
       SELECT 1
         FROM public.member_profiles
        WHERE avatar_path = $1
     ) AS referenced`,
    [storagePath],
  );

  return rows[0]?.referenced === true;
}