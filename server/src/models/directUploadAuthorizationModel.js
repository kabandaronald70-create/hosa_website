import { query } from "../config/db.js";

function requireValue(value, name) {
  if (value === undefined || value === null || value === "") {
    throw new TypeError(`${name} is required.`);
  }
}

/**
 * Atomically consume an upload authorization.
 *
 * IMPORTANT: Call this with the transaction client used by the
 * feature-specific database operation. Do not call it with the
 * global query function.
 *
 * Resource fields are matched exactly, including NULL values.
 */
export async function consumeDirectUploadAuthorization(
  client,
  {
    nonce,
    userId,
    featureKey,
    bucketId,
    storagePath,
    resourceType = null,
    resourceId = null,
  },
) {
  if (!client || typeof client.query !== "function") {
    throw new TypeError("A database transaction client is required.");
  }

  requireValue(nonce, "Upload nonce");
  requireValue(userId, "User ID");
  requireValue(featureKey, "Feature key");
  requireValue(bucketId, "Bucket ID");
  requireValue(storagePath, "Storage path");

  const { rows } = await client.query(
    `UPDATE public.upload_authorizations
        SET consumed_at = now()
      WHERE nonce = $1
        AND user_id = $2
        AND feature_key = $3
        AND bucket_id = $4
        AND storage_path = $5
        AND consumed_at IS NULL
        AND expires_at > now()
        AND resource_type IS NOT DISTINCT FROM $6::text
        AND resource_id IS NOT DISTINCT FROM $7::uuid
      RETURNING nonce`,
    [
      nonce,
      userId,
      featureKey,
      bucketId,
      storagePath,
      resourceType,
      resourceId,
    ],
  );

  return rows.length === 1;
}

/**
 * Atomically bind an upload authorization to a newly created resource
 * and consume it.
 *
 * Use this when the file was uploaded before its database resource
 * existed. The authorization must still have a NULL resource_id.
 *
 * IMPORTANT: Call this with the same transaction client used to
 * create the resource. This ensures resource creation and authorization
 * consumption either both commit or both roll back.
 */
export async function bindAndConsumeDirectUploadAuthorization(
  client,
  {
    nonce,
    userId,
    featureKey,
    bucketId,
    storagePath,
    resourceType,
    resourceId,
  },
) {
  if (!client || typeof client.query !== "function") {
    throw new TypeError("A database transaction client is required.");
  }

  requireValue(nonce, "Upload nonce");
  requireValue(userId, "User ID");
  requireValue(featureKey, "Feature key");
  requireValue(bucketId, "Bucket ID");
  requireValue(storagePath, "Storage path");
  requireValue(resourceType, "Resource type");
  requireValue(resourceId, "Resource ID");

  const { rows } = await client.query(
    `UPDATE public.upload_authorizations
        SET resource_id = $7::uuid,
            consumed_at = now()
      WHERE nonce = $1
        AND user_id = $2
        AND feature_key = $3
        AND bucket_id = $4
        AND storage_path = $5
        AND resource_type = $6::text
        AND resource_id IS NULL
        AND consumed_at IS NULL
        AND expires_at > now()
      RETURNING nonce`,
    [
      nonce,
      userId,
      featureKey,
      bucketId,
      storagePath,
      resourceType,
      resourceId,
    ],
  );

  return rows.length === 1;
}

/**
 * Retrieve an authorization by its nonce and owner.
 * Used for diagnostics and controlled cleanup workflows.
 */
export async function getDirectUploadAuthorization(nonce, userId) {
  requireValue(nonce, "Upload nonce");
  requireValue(userId, "User ID");

  const { rows } = await query(
    `SELECT
       nonce,
       user_id,
       feature_key,
       resource_type,
       resource_id,
       context,
       bucket_id,
       storage_path,
       original_name,
       mime_type,
       file_size_bytes,
       expires_at,
       consumed_at,
       created_at
     FROM public.upload_authorizations
     WHERE nonce = $1
       AND user_id = $2
     LIMIT 1`,
    [nonce, userId],
  );

  return rows[0] || null;
}
