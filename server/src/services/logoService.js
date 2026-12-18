import crypto from "node:crypto";
import { fileTypeFromBuffer } from "file-type";

import { supabase } from "../config/supabase.js";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";

const ALLOWED_MAGIC_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

const MAX_BYTES = 2 * 1024 * 1024;

export async function uploadBusinessLogo(
  userId,
  fileBuffer,
  mimetype,
  originalName,
) {
  if (!fileBuffer || fileBuffer.length === 0) {
    throw httpError(400, "EMPTY_FILE", "No file was uploaded.");
  }

  if (fileBuffer.length > MAX_BYTES) {
    throw httpError(413, "FILE_TOO_LARGE", "Business logo must be 2 MB or smaller.");
  }

  const detected = await fileTypeFromBuffer(fileBuffer);

  if (!detected || !ALLOWED_MAGIC_TYPES.has(detected.mime)) {
    throw httpError(
      400,
      "INVALID_FILE_TYPE",
      "File is not a valid JPEG, PNG, or WebP image.",
    );
  }

  const ext = ALLOWED_MAGIC_TYPES.get(detected.mime);
  const objectKey = `${userId}/${crypto.randomUUID()}.${ext}`;
  const bucket = env.supabase.businessLogoBucket;

  const { error } = await supabase.storage
    .from(bucket)
    .upload(objectKey, fileBuffer, {
      contentType: detected.mime,
      cacheControl: "3600",
      upsert: false,
    });

  if (error) {
    logger.error({ err: error, objectKey }, "Business logo upload failed");
    throw httpError(502, "STORAGE_UPLOAD_FAILED", "Could not store the business logo.");
  }

  const { data } = supabase.storage.from(bucket).getPublicUrl(objectKey);

  if (!data?.publicUrl) {
    await removeObjectQuietly(objectKey);
    throw httpError(502, "STORAGE_URL_FAILED", "Could not retrieve the business logo URL.");
  }

  return data.publicUrl;
}

export function getBusinessLogoPublicUrl(storagePath) {
  if (typeof storagePath !== "string" || !storagePath.trim()) {
    throw httpError(400, "INVALID_STORAGE_PATH", "A valid business logo path is required.");
  }

  const { data } = supabase.storage
    .from(env.supabase.businessLogoBucket)
    .getPublicUrl(storagePath);

  if (!data?.publicUrl) {
    throw httpError(502, "STORAGE_URL_FAILED", "Could not retrieve the business logo URL.");
  }

  return data.publicUrl;
}
export async function removeBusinessLogo(publicUrl, userId) {
  if (!publicUrl || !userId) return;

  try {
    const parsedUrl = new URL(publicUrl);
    const configuredOrigin = new URL(env.supabase.url).origin;
    const bucket = env.supabase.businessLogoBucket;

    if (parsedUrl.origin !== configuredOrigin) return;
    if (parsedUrl.search || parsedUrl.hash) return;

    const prefix = `/storage/v1/object/public/${bucket}/`;
    if (!parsedUrl.pathname.startsWith(prefix)) return;

    const encodedKey = parsedUrl.pathname.slice(prefix.length);
    const objectKey = decodeURIComponent(encodedKey);

    const escapedUserId = String(userId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const keyPattern = new RegExp(
      `^${escapedUserId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|png|webp)$`,
      "i",
    );

    if (!keyPattern.test(objectKey)) return;

    await removeObjectQuietly(objectKey);
  } catch (err) {
    logger.warn({ err }, "Business logo cleanup failed");
  }
}

function httpError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

async function removeObjectQuietly(objectKey) {
  try {
    const { error } = await supabase.storage
      .from(env.supabase.businessLogoBucket)
      .remove([objectKey]);

    if (error) {
      logger.warn({ err: error, objectKey }, "Business logo removal failed");
    }
  } catch (err) {
    logger.warn({ err, objectKey }, "Business logo removal threw");
  }
}