import { query } from "../config/db.js";

export const DIRECT_UPLOAD_CLEANUP_GRACE_HOURS = 24;
export const DIRECT_UPLOAD_CLEANUP_BATCH_SIZE = 100;

// Identifiers in this mapping are application-controlled constants.
// Never accept table or column names from authorization records.
export const DIRECT_UPLOAD_CLEANUP_FEATURES = Object.freeze({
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

function requireValue(value, name) {
  if (value === undefined || value === null || value === "") {
    throw new TypeError(`${name} is required.`);
  }
}

function validatePositiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer.`);
  }
}

function getFeature(featureKey) {
  const feature = DIRECT_UPLOAD_CLEANUP_FEATURES[featureKey];

  if (!feature) {
    throw new TypeError("Unsupported direct upload cleanup feature.");
  }

  return feature;
}

function validateDetails(details = {}) {
  requireValue(details.nonce, "Upload nonce");
  requireValue(details.userId, "User ID");
  requireValue(details.featureKey, "Feature key");
  requireValue(details.bucketId, "Bucket ID");
  requireValue(details.storagePath, "Storage path");

  const feature = getFeature(details.featureKey);

  if (details.resourceType !== feature.resourceType) {
    throw new TypeError("Invalid resource type for cleanup feature.");
  }

  return feature;
}

function referencePredicate(feature, authorizationAlias = "ua") {
  return `NOT EXISTS (
    SELECT 1
      FROM public.${feature.table} referenced
     WHERE referenced.${feature.column} = ${authorizationAlias}.storage_path
  )`;
}

/**
 * Find expired, unconsumed authorizations whose Storage objects are
 * not referenced by their feature's authoritative database table.
 *
 * Bucket IDs are supplied by trusted application configuration.
 */
export async function listAbandonedDirectUploads({
  buckets,
  graceHours = DIRECT_UPLOAD_CLEANUP_GRACE_HOURS,
  limit = DIRECT_UPLOAD_CLEANUP_BATCH_SIZE,
  client = null,
} = {}) {
  if (!buckets || typeof buckets !== "object" || Array.isArray(buckets)) {
    throw new TypeError("Direct upload cleanup buckets are required.");
  }

  validatePositiveInteger(graceHours, "Grace period");
  validatePositiveInteger(limit, "Batch size");

  const features = Object.entries(DIRECT_UPLOAD_CLEANUP_FEATURES);

  const bucketIds = features.map(([featureKey, feature]) => {
    const bucketId = buckets[feature.bucketKey];
    requireValue(bucketId, `${feature.bucketKey} bucket ID`);
    return bucketId;
  });

  const conditions = features.map(([featureKey, feature], index) => {
    const bucketParameter = index + 1;

    return `(
      ua.feature_key = '${featureKey}'
      AND ua.resource_type = '${feature.resourceType}'
      AND ua.bucket_id = $${bucketParameter}
      AND ${referencePredicate(feature)}
    )`;
  });

  const graceParameter = bucketIds.length + 1;
  const limitParameter = bucketIds.length + 2;

  const executeQuery = client ? client.query.bind(client) : query;

  const { rows } = await executeQuery(
    `SELECT
       ua.nonce,
       ua.user_id,
       ua.feature_key,
       ua.resource_type,
       ua.resource_id,
       ua.bucket_id,
       ua.storage_path,
       ua.expires_at
     FROM public.upload_authorizations ua
     WHERE ua.consumed_at IS NULL
       AND ua.expires_at <= now() - ($${graceParameter} * INTERVAL '1 hour')
       AND (${conditions.join("\n OR ")})
     ORDER BY ua.expires_at ASC
     LIMIT $${limitParameter}`,
    [...bucketIds, graceHours, limit],
  );

  return rows;
}

/**
 * Lock and revalidate one candidate using the caller's transaction.
 * The row lock prevents a concurrent authorization consumption from
 * racing with Storage cleanup.
 */
export async function lockAbandonedDirectUploadAuthorization(
  client,
  details,
  { graceHours = DIRECT_UPLOAD_CLEANUP_GRACE_HOURS } = {},
) {
  if (!client || typeof client.query !== "function") {
    throw new TypeError("A database transaction client is required.");
  }

  validatePositiveInteger(graceHours, "Grace period");

  const feature = validateDetails(details);

  const { rows } = await client.query(
    `SELECT ua.nonce
       FROM public.upload_authorizations ua
      WHERE ua.nonce = $1
        AND ua.user_id = $2
        AND ua.feature_key = $3
        AND ua.resource_type = $4
        AND ua.bucket_id = $5
        AND ua.storage_path = $6
        AND ua.consumed_at IS NULL
        AND ua.expires_at <= now() - ($7 * INTERVAL '1 hour')
        AND ${referencePredicate(feature)}
      FOR UPDATE OF ua`,
    [
      details.nonce,
      details.userId,
      details.featureKey,
      details.resourceType,
      details.bucketId,
      details.storagePath,
      graceHours,
    ],
  );

  return rows.length === 1;
}

/**
 * Delete an eligible authorization after its Storage object has been
 * removed or confirmed absent. Repeats eligibility and reference checks.
 */
export async function deleteAbandonedDirectUploadAuthorization(
  client,
  details,
  { graceHours = DIRECT_UPLOAD_CLEANUP_GRACE_HOURS } = {},
) {
  if (!client || typeof client.query !== "function") {
    throw new TypeError("A database transaction client is required.");
  }

  validatePositiveInteger(graceHours, "Grace period");

  const feature = validateDetails(details);

  const { rows } = await client.query(
    `DELETE FROM public.upload_authorizations ua
      WHERE ua.nonce = $1
        AND ua.user_id = $2
        AND ua.feature_key = $3
        AND ua.resource_type = $4
        AND ua.bucket_id = $5
        AND ua.storage_path = $6
        AND ua.consumed_at IS NULL
        AND ua.expires_at <= now() - ($7 * INTERVAL '1 hour')
        AND ${referencePredicate(feature)}
      RETURNING ua.nonce`,
    [
      details.nonce,
      details.userId,
      details.featureKey,
      details.resourceType,
      details.bucketId,
      details.storagePath,
      graceHours,
    ],
  );

  return rows.length === 1;
}