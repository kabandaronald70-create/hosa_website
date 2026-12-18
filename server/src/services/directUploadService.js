import crypto from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { fileTypeFromBuffer } from "file-type";

import { query } from "../config/db.js";
import { supabase } from "../config/supabase.js";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";
import { detectEventFile } from "./eventSubmissionFileService.js";

export const DIRECT_UPLOAD_TTL_SECONDS = 10 * 60;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_DOCUMENT_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_PROJECT_FILE_BYTES = 10 * 1024 * 1024;
const MAX_CONTRIBUTION_PROOF_BYTES = 5 * 1024 * 1024;
const MAX_REGIONAL_REPORT_BYTES = 10 * 1024 * 1024;

const IMAGE_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

const DOCUMENT_TYPES = new Map([
  ["application/pdf", "pdf"],
  ["application/msword", "doc"],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "docx",
  ],
]);

const PDF_TYPES = new Map([["application/pdf", "pdf"]]);

const FEATURE_POLICIES = Object.freeze({
  avatar: {
    bucket: () => env.supabase.avatarBucket,
    maxBytes: MAX_IMAGE_BYTES,
    allowedMimeTypes: IMAGE_TYPES,
    prefix: (userId) => userId,
    validate: validateImage,
    resourceTypes: ["profile"],
  },

  business_logo: {
    bucket: () => env.supabase.businessLogoBucket,
    maxBytes: MAX_IMAGE_BYTES,
    allowedMimeTypes: IMAGE_TYPES,
    prefix: (userId) => userId,
    validate: validateImage,
    resourceTypes: ["business"],
  },

  document: {
    bucket: () => env.supabase.documentBucket,
    maxBytes: MAX_DOCUMENT_UPLOAD_BYTES,
    allowedMimeTypes: DOCUMENT_TYPES,
    prefix: () => null,
    validate: (buffer) =>
      validateSupportingDocument(buffer, MAX_DOCUMENT_UPLOAD_BYTES),
    resourceTypes: ["document"],
  },

  project_image: {
    bucket: () => env.supabase.projectBucket,
    maxBytes: MAX_PROJECT_FILE_BYTES,
    allowedMimeTypes: IMAGE_TYPES,
    prefix: () => null,
    validate: (buffer) => detectEventFile(buffer, "poster"),
    resourceTypes: ["project"],
  },

  project_attachment: {
    bucket: () => env.supabase.projectBucket,
    maxBytes: MAX_PROJECT_FILE_BYTES,
    allowedMimeTypes: DOCUMENT_TYPES,
    prefix: () => null,
    validate: (buffer) =>
      validateSupportingDocument(buffer, MAX_PROJECT_FILE_BYTES),
    resourceTypes: ["project"],
  },

  contribution_proof: {
    bucket: () => env.supabase.contributionProofBucket,
    maxBytes: MAX_CONTRIBUTION_PROOF_BYTES,
    allowedMimeTypes: IMAGE_TYPES,
    prefix: (userId) => userId,
    validate: validateImage,
    resourceTypes: ["contribution"],
  },

  regional_report: {
    bucket: () => env.supabase.regionalReportBucket,
    maxBytes: MAX_REGIONAL_REPORT_BYTES,
    allowedMimeTypes: PDF_TYPES,
    prefix: (userId) => userId,
    validate: validatePdf,
    resourceTypes: ["regional_report"],
  },
});

function httpError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function requireUuid(value, name) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw httpError(400, "INVALID_UPLOAD_OWNER", `${name} is invalid.`);
  }
}

function safeOriginalName(value, fallback = "upload") {
  const name = String(value || fallback)
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 255);

  return name || fallback;
}

function getPolicy(featureKey) {
  const policy = FEATURE_POLICIES[featureKey];

  if (!policy) {
    throw httpError(
      400,
      "INVALID_UPLOAD_FEATURE",
      "This upload feature is not supported.",
    );
  }

  return policy;
}

function validateResource(policy, resourceType, resourceId) {
  const hasResourceType =
    resourceType !== null && resourceType !== undefined;
  const hasResourceId =
    resourceId !== null && resourceId !== undefined;

  if (!hasResourceType || !policy.resourceTypes.includes(resourceType)) {
    throw httpError(
      400,
      "INVALID_UPLOAD_RESOURCE",
      "The upload resource type is invalid for this feature.",
    );
  }

  if (hasResourceId) {
    requireUuid(resourceId, "Resource ID");

    if (!hasResourceType) {
      throw httpError(
        400,
        "INVALID_UPLOAD_RESOURCE",
        "A resource ID requires a resource type.",
      );
    }
  }
}

function validateContext(context) {
  if (!context || typeof context !== "object" || Array.isArray(context)) {
    throw httpError(
      400,
      "INVALID_UPLOAD_CONTEXT",
      "The upload context is invalid.",
    );
  }

  try {
    const serialized = JSON.stringify(context);
    if (serialized === undefined) throw new Error("Invalid context");
    return serialized;
  } catch {
    throw httpError(
      400,
      "INVALID_UPLOAD_CONTEXT",
      "The upload context must contain valid JSON data.",
    );
  }
}

async function validateImage(buffer) {
  const detected = await fileTypeFromBuffer(buffer);
  const extension = detected && IMAGE_TYPES.get(detected.mime);

  if (!extension) {
    throw httpError(
      400,
      "INVALID_FILE_TYPE",
      "Only genuine JPEG, PNG, or WebP images are accepted.",
    );
  }

  return {
    mimeType: detected.mime,
    extension,
  };
}

async function validatePdf(buffer) {
  const detected = await fileTypeFromBuffer(buffer);

  if (detected?.mime !== "application/pdf") {
    throw httpError(
      400,
      "INVALID_FILE_TYPE",
      "Only genuine PDF documents are accepted.",
    );
  }

  return {
    mimeType: "application/pdf",
    extension: "pdf",
  };
}

async function validateSupportingDocument(buffer, maxBytes) {
  return detectEventFile(buffer, "supporting_document", {
    maxLegacyWordStreamBytes: maxBytes,
  });
}

function createStoragePath(policy, userId, extension) {
  const prefix = policy.prefix(userId);
  const filename = `${crypto.randomUUID()}.${extension}`;

  return prefix ? `${prefix}/${filename}` : filename;
}

function compareContext(expected, actual) {
  if (expected === undefined) return true;
  return isDeepStrictEqual(expected, actual);
}

async function deleteUnusedAuthorization(nonce, userId) {
  try {
    await query(
      `DELETE FROM public.upload_authorizations
       WHERE nonce = $1
         AND user_id = $2
         AND consumed_at IS NULL`,
      [nonce, userId],
    );
  } catch (error) {
    logger.error(
      { err: error, nonce, userId },
      "Could not remove unused upload authorization",
    );
  }
}

/**
 * Create a server-authorized browser-direct upload.
 *
 * The browser receives a short-lived Supabase signed upload URL.
 * The server retains the bucket, object path, owner, feature and
 * resource metadata in upload_authorizations.
 */
export async function createDirectUploadAuthorization({
  userId,
  featureKey,
  originalName,
  fileSizeBytes,
  mimeType,
  resourceType = null,
  resourceId = null,
  context = {},
}) {
  requireUuid(userId, "User ID");

  const policy = getPolicy(featureKey);

  validateResource(policy, resourceType, resourceId);

  if (!Number.isSafeInteger(fileSizeBytes) || fileSizeBytes < 1) {
    throw httpError(
      400,
      "INVALID_FILE_SIZE",
      "The file size is invalid.",
    );
  }

  if (!policy.allowedMimeTypes.has(mimeType)) {
    throw httpError(
      400,
      "INVALID_FILE_TYPE",
      "The declared file type is not allowed for this upload.",
    );
  }

  if (fileSizeBytes > policy.maxBytes) {
    throw httpError(
      413,
      "FILE_TOO_LARGE",
      `This file must be ${Math.floor(policy.maxBytes / 1024 / 1024)} MB or smaller.`,
    );
  }

  const serializedContext = validateContext(context);
  const bucketId = policy.bucket();

  if (
    typeof bucketId !== "string" ||
    !bucketId.trim() ||
    bucketId.length > 100
  ) {
    throw httpError(
      500,
      "UPLOAD_BUCKET_CONFIGURATION_ERROR",
      "The upload storage configuration is invalid.",
    );
  }

  const nonce = crypto.randomUUID();
  const storagePath = createStoragePath(
    policy,
    userId,
    policy.allowedMimeTypes.get(mimeType),
  );

  const safeName = safeOriginalName(originalName);
  let authorizationExpiry = null;

  // Save the authorization before creating the signed URL.
  try {
    const authorizationInsert = await query(
      `INSERT INTO public.upload_authorizations (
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
         expires_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6::jsonb,
         $7, $8, $9, $10, $11,
         now() + INTERVAL '10 minutes'
       )
       RETURNING expires_at`,
      [
        nonce,
        userId,
        featureKey,
        resourceType,
        resourceId,
        serializedContext,
        bucketId,
        storagePath,
        safeName,
        mimeType,
        fileSizeBytes,
      ],
    );

    authorizationExpiry = authorizationInsert.rows[0]?.expires_at;

    if (!authorizationExpiry) {
      throw new Error("The upload authorization expiry was not returned.");
    }
  } catch (error) {
    logger.error(
      { err: error, userId, featureKey },
      "Could not save direct upload authorization",
    );

    throw httpError(
      500,
      "UPLOAD_AUTHORIZATION_FAILED",
      "Could not authorize the file upload.",
    );
  }

  let signedResponse;

  try {
    signedResponse = await supabase.storage
      .from(bucketId)
      .createSignedUploadUrl(storagePath, { upsert: false });
  } catch (error) {
    logger.error(
      { err: error, userId, featureKey },
      "Could not create direct upload URL",
    );

    await deleteUnusedAuthorization(nonce, userId);

    throw httpError(
      502,
      "SIGNED_UPLOAD_FAILED",
      "Could not prepare the file upload.",
    );
  }

  const { data, error } = signedResponse || {};

  if (error || !data?.signedUrl || !data?.token) {
    logger.error(
      { err: error, userId, featureKey },
      "Could not create direct upload URL",
    );

    await deleteUnusedAuthorization(nonce, userId);

    throw httpError(
      502,
      "SIGNED_UPLOAD_FAILED",
      "Could not prepare the file upload.",
    );
  }

  return {
    nonce,
    signedUrl: data.signedUrl,
    expiresAt: new Date(authorizationExpiry).toISOString(),
    expiresIn: DIRECT_UPLOAD_TTL_SECONDS,
    fileSizeBytes,
  };
}

/**
 * Verify an uploaded object against its database authorization.
 *
 * This function deliberately does not consume the authorization.
 * Consumption belongs in the same database transaction as the
 * feature-specific operation that attaches the file.
 */
export async function verifyDirectUpload({
  nonce,
  userId,
  featureKey,
  resourceType,
  resourceId,
  context,
}) {
  requireUuid(userId, "User ID");
  requireUuid(nonce, "Upload authorization");

  const policy = getPolicy(featureKey);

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
       (expires_at > now()) AS is_unexpired,
       consumed_at
     FROM public.upload_authorizations
     WHERE nonce = $1
       AND user_id = $2
       AND feature_key = $3
     LIMIT 1`,
    [nonce, userId, featureKey],
  );

  const authorization = rows[0];

  if (!authorization) {
    throw httpError(
      404,
      "UPLOAD_AUTHORIZATION_NOT_FOUND",
      "The upload authorization could not be found.",
    );
  }

  if (authorization.consumed_at) {
    throw httpError(
      409,
      "UPLOAD_AUTHORIZATION_CONSUMED",
      "This upload authorization has already been used.",
    );
  }

  if (!authorization.is_unexpired) {
    throw httpError(
      410,
      "UPLOAD_AUTHORIZATION_EXPIRED",
      "The upload authorization has expired.",
    );
  }

  validateResource(
    policy,
    authorization.resource_type,
    authorization.resource_id,
  );

  const requiredPrefix = policy.prefix(userId);
  const hasValidPrefix =
    !requiredPrefix ||
    (typeof authorization.storage_path === "string" &&
      authorization.storage_path.startsWith(`${requiredPrefix}/`) &&
      authorization.storage_path.length > requiredPrefix.length + 1);

  if (
    authorization.bucket_id !== policy.bucket() ||
    !hasValidPrefix ||
    !compareContext(context, authorization.context) ||
    (resourceType !== undefined &&
      authorization.resource_type !== resourceType) ||
    (resourceId !== undefined &&
      authorization.resource_id !== resourceId)
  ) {
    throw httpError(
      403,
      "UPLOAD_AUTHORIZATION_FORBIDDEN",
      "This upload is not authorized for the requested resource.",
    );
  }

  if (!policy.allowedMimeTypes.has(authorization.mime_type)) {
    throw httpError(
      400,
      "INVALID_UPLOAD_AUTHORIZATION",
      "The upload authorization contains an invalid file type.",
    );
  }

  const expectedSize = Number(authorization.file_size_bytes);

  if (
    !Number.isSafeInteger(expectedSize) ||
    expectedSize < 1 ||
    expectedSize > policy.maxBytes
  ) {
    throw httpError(
      400,
      "INVALID_UPLOAD_AUTHORIZATION",
      "The upload authorization contains invalid file metadata.",
    );
  }

  const storage = supabase.storage.from(authorization.bucket_id);

  let infoResponse;

  try {
    infoResponse = await storage.info(authorization.storage_path);
  } catch (error) {
    logger.error(
      { err: error, nonce },
      "Could not inspect direct upload",
    );

    throw httpError(
      502,
      "UPLOAD_VERIFICATION_FAILED",
      "Could not verify the uploaded file.",
    );
  }

  const { data: info, error: infoError } = infoResponse || {};

  if (
    infoError ||
    !info ||
    !Number.isSafeInteger(Number(info.size))
  ) {
    throw httpError(
      400,
      "UPLOADED_FILE_NOT_FOUND",
      "The uploaded file could not be verified.",
    );
  }

  const actualSize = Number(info.size);

  if (
    actualSize !== expectedSize ||
    actualSize < 1 ||
    actualSize > policy.maxBytes
  ) {
    throw httpError(
      400,
      "UPLOADED_FILE_SIZE_MISMATCH",
      "The uploaded file size does not match the authorized size.",
    );
  }

  let downloadResponse;

  try {
    downloadResponse = await storage.download(
      authorization.storage_path,
    );
  } catch (error) {
    logger.error(
      { err: error, nonce },
      "Could not download direct upload for verification",
    );

    throw httpError(
      502,
      "UPLOAD_VERIFICATION_FAILED",
      "Could not verify the uploaded file.",
    );
  }

  const { data: downloaded, error: downloadError } =
    downloadResponse || {};

  if (
    downloadError ||
    !downloaded ||
    typeof downloaded.arrayBuffer !== "function"
  ) {
    throw httpError(
      502,
      "UPLOAD_VERIFICATION_FAILED",
      "Could not verify the uploaded file.",
    );
  }

  let buffer;

  try {
    buffer = Buffer.from(await downloaded.arrayBuffer());
  } catch (error) {
    logger.error(
      { err: error, nonce },
      "Could not read direct upload for verification",
    );

    throw httpError(
      502,
      "UPLOAD_VERIFICATION_FAILED",
      "Could not verify the uploaded file.",
    );
  }

  if (buffer.length !== actualSize) {
    throw httpError(
      400,
      "UPLOADED_FILE_SIZE_MISMATCH",
      "The uploaded file size does not match the authorized size.",
    );
  }

  const detected = await policy.validate(buffer);

  if (detected.mimeType !== authorization.mime_type) {
    throw httpError(
      400,
      "UPLOADED_FILE_TYPE_MISMATCH",
      "The uploaded file type does not match the authorized file type.",
    );
  }

  return {
    nonce: authorization.nonce,
    userId: authorization.user_id,
    featureKey: authorization.feature_key,
    resourceType: authorization.resource_type,
    resourceId: authorization.resource_id,
    context: authorization.context,
    bucketId: authorization.bucket_id,
    storagePath: authorization.storage_path,
    originalName: safeOriginalName(authorization.original_name),
    mimeType: detected.mimeType,
    fileSizeBytes: buffer.length,
  };
}

/**
 * Remove an uploaded object when a later feature operation fails.
 * Cleanup failure must never hide the original operation error.
 */
export async function cleanupDirectUpload({ bucketId, storagePath }) {
  if (!bucketId || !storagePath) return;

  try {
    const { error } = await supabase.storage
      .from(bucketId)
      .remove([storagePath]);

    if (error) {
      logger.warn(
        { err: error, bucketId, storagePath },
        "Direct upload cleanup failed",
      );
    }
  } catch (error) {
    logger.warn(
      { err: error, bucketId, storagePath },
      "Direct upload cleanup failed",
    );
  }
}

/**
 * Remove a direct upload object when verification or attachment fails.
 */
export async function cleanupVerifiedDirectUpload(upload) {
  if (!upload) return;

  return cleanupDirectUpload({
    bucketId: upload.bucketId,
    storagePath: upload.storagePath,
  });
}
