import crypto from "node:crypto";

import { supabase } from "../config/supabase.js";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";
import { detectEventFile } from "./eventSubmissionFileService.js";

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

function httpError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

/**
 * Upload a private HOSA document.
 *
 * Returns the storage path as a string to preserve the existing
 * document controller contract.
 */
export async function uploadDocumentToStorage(
  userId,
  fileBuffer,
  _mimetype,
  _originalName,
) {
  if (!userId) {
    throw httpError(
      400,
      "INVALID_UPLOADER",
      "A valid uploading user is required.",
    );
  }

  if (!Buffer.isBuffer(fileBuffer) || fileBuffer.length === 0) {
    throw httpError(
      400,
      "EMPTY_FILE",
      "No document was uploaded.",
    );
  }

  if (fileBuffer.length > MAX_DOCUMENT_BYTES) {
    throw httpError(
      413,
      "FILE_TOO_LARGE",
      "Documents must be 10 MB or smaller.",
    );
  }

  // Validate actual document contents, not browser MIME or filename.
  const detected = await detectEventFile(
    fileBuffer,
    "supporting_document",
    {
      maxLegacyWordStreamBytes: MAX_DOCUMENT_BYTES,
    },
  );

  // Never incorporate an untrusted filename into the storage path.
  const storagePath = `${crypto.randomUUID()}.${detected.extension}`;

  const { error } = await supabase.storage
    .from(env.supabase.documentBucket)
    .upload(storagePath, fileBuffer, {
      contentType: detected.mimeType,
      cacheControl: "0",
      upsert: false,
    });

  if (error) {
    logger.error(
      { err: error },
      "HOSA document storage upload failed",
    );

    throw httpError(
      502,
      "STORAGE_UPLOAD_FAILED",
      "Could not store the document.",
    );
  }

  return storagePath;
}

/**
 * Remove a document from private Supabase storage.
 */
export async function removeDocumentFromStorage(storagePath) {
  if (!storagePath) return;

  const { error } = await supabase.storage
    .from(env.supabase.documentBucket)
    .remove([storagePath]);

  if (error) {
    logger.error(
      { err: error, storagePath },
      "HOSA document storage deletion failed",
    );

    throw httpError(
      502,
      "STORAGE_DELETE_FAILED",
      "Could not delete the stored document.",
    );
  }
}

/**
 * Attempt storage cleanup without hiding the original database error.
 */
export async function cleanupDocumentFromStorage(storagePath) {
  if (!storagePath) return;

  try {
    await removeDocumentFromStorage(storagePath);
  } catch (err) {
    logger.warn(
      { err, storagePath },
      "Could not clean up HOSA document storage",
    );
  }
}
