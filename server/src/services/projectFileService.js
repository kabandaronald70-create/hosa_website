import crypto from "node:crypto";

import { supabase } from "../config/supabase.js";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";
import { detectEventFile } from "./eventSubmissionFileService.js";

const MAX_PROJECT_FILE_BYTES = 10 * 1024 * 1024;

function httpError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function safeOriginalName(value, fallback) {
  const name = String(value || fallback)
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 255);

  return name || fallback;
}

async function uploadPrivateProjectObject(buffer, documentType) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw httpError(400, "EMPTY_FILE", "No file was uploaded.");
  }

  if (buffer.length > MAX_PROJECT_FILE_BYTES) {
    throw httpError(
      413,
      "FILE_TOO_LARGE",
      "Project files must be 10 MB or smaller.",
    );
  }

  // Validate the actual file contents, not the browser-supplied MIME type.
  const detected = await detectEventFile(buffer, documentType);
  const objectKey = `${crypto.randomUUID()}.${detected.extension}`;

  const { error } = await supabase.storage
    .from(env.supabase.projectBucket)
    .upload(objectKey, buffer, {
      contentType: detected.mimeType,
      cacheControl: "0",
      upsert: false,
    });

  if (error) {
    logger.error(
      { err: error, documentType },
      "Project file upload failed",
    );

    throw httpError(
      502,
      "STORAGE_UPLOAD_FAILED",
      "Could not store the project file.",
    );
  }

  return objectKey;
}

export async function uploadProjectFile(
  userId,
  fileBuffer,
  _mimetype,
  originalName,
) {
  const storagePath = await uploadPrivateProjectObject(
    fileBuffer,
    "supporting_document",
  );

  return {
    storagePath,
    originalName: safeOriginalName(originalName, "project-document"),
  };
}

export async function uploadProjectImage(
  userId,
  fileBuffer,
  _mimetype,
  originalName,
) {
  return uploadPrivateProjectObject(fileBuffer, "poster");
}

/**
 * Generate a short-lived URL for an authorized project file request.
 * Callers must complete project access checks before using this function.
 */
export async function createProjectSignedUrl(storagePath, downloadName = null) {
  if (!storagePath) {
    throw httpError(404, "PROJECT_FILE_NOT_FOUND", "Project file not found.");
  }

  const options = downloadName
    ? {
        download: safeOriginalName(downloadName, "project-document"),
      }
    : undefined;

  const { data, error } = await supabase.storage
    .from(env.supabase.projectBucket)
    .createSignedUrl(
      storagePath,
      env.supabase.signedUrlTtlSeconds,
      options,
    );

  if (error || !data?.signedUrl) {
    logger.error(
      { err: error, storagePath },
      "Could not generate project file signed URL",
    );

    throw httpError(
      502,
      "SIGNED_URL_FAILED",
      "Could not generate the project file link.",
    );
  }

  return data.signedUrl;
}

/**
 * Remove a project file from private storage.
 */
export async function removeProjectFile(storagePath) {
  if (!storagePath) return;

  const { error } = await supabase.storage
    .from(env.supabase.projectBucket)
    .remove([storagePath]);

  if (error) {
    logger.error(
      { err: error, storagePath },
      "Project file deletion failed",
    );

    throw httpError(
      502,
      "STORAGE_DELETE_FAILED",
      "Could not delete the project file.",
    );
  }
}

/**
 * Best-effort cleanup after a later database operation fails.
 * Cleanup errors must not hide the original database error.
 */
export async function cleanupProjectFile(storagePath) {
  if (!storagePath) return;

  try {
    await removeProjectFile(storagePath);
  } catch (err) {
    logger.warn(
      { err, storagePath },
      "Could not clean up project file",
    );
  }
}
