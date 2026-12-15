import crypto from "node:crypto";
import yauzl from "yauzl";
import { SaxesParser } from "saxes";
import { fileTypeFromBuffer } from "file-type";
import CFB from "cfb";

import { supabase } from "../config/supabase.js";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";

export const MAX_EVENT_POSTER_BYTES = 2 * 1024 * 1024;
export const MAX_EVENT_SUPPORTING_DOCUMENT_BYTES = 5 * 1024 * 1024;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const POSTER_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

const SUPPORTING_DOCUMENT_TYPES = new Map([
  ["application/pdf", "pdf"],
  ["application/msword", "doc"],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "docx",
  ],
]);

const DOC_OLE_SIGNATURE = Buffer.from([
  0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
]);

const ZIP_SIGNATURES = [
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from([0x50, 0x4b, 0x05, 0x06]),
  Buffer.from([0x50, 0x4b, 0x07, 0x08]),
];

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

function isZip(buffer) {
  return ZIP_SIGNATURES.some((signature) =>
    buffer.subarray(0, signature.length).equals(signature),
  );
}

function parseXmlSafely(buffer, onOpenTag) {
  let valid = true;
  let rootSeen = false;

  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const xml = decoder.decode(buffer);

    const parser = new SaxesParser({
      xmlns: true,
    });

    parser.on("doctype", () => {
      valid = false;
    });

    parser.on("error", () => {
      valid = false;
    });

    parser.on("opentag", (node) => {
      if (!rootSeen) {
        rootSeen = true;
        onOpenTag(node, true);
      } else {
        onOpenTag(node, false);
      }
    });

    parser.write(xml).close();

    return valid && rootSeen;
  } catch {
    return false;
  }
}

function validateContentTypesXml(buffer) {
  const expectedNamespace =
    "http://schemas.openxmlformats.org/package/2006/content-types";

  const expectedContentType =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";

  let validRoot = false;
  let foundWordDocument = false;

  const parsed = parseXmlSafely(buffer, (node, isRoot) => {
    if (isRoot) {
      validRoot =
        node.local === "Types" &&
        node.uri === expectedNamespace;
      return;
    }

    if (
      node.local === "Override" &&
      node.uri === expectedNamespace &&
      node.attributes.PartName?.value === "/word/document.xml" &&
      node.attributes.ContentType?.value === expectedContentType
    ) {
      foundWordDocument = true;
    }
  });

  return parsed && validRoot && foundWordDocument;
}

function validateWordDocumentXml(buffer) {
  const expectedNamespace =
    "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

  let validRoot = false;

  const parsed = parseXmlSafely(buffer, (node, isRoot) => {
    if (!isRoot) return;

    validRoot =
      node.local === "document" &&
      node.uri === expectedNamespace;
  });

  return parsed && validRoot;
}

async function isValidDocxPackage(buffer) {
  if (!isZip(buffer)) return false;

  const MAX_CONTENT_TYPES_BYTES = 1024 * 1024;
  const MAX_WORD_DOCUMENT_BYTES = 4 * 1024 * 1024;
  const MAX_ZIP_ENTRIES = 10000;

  return new Promise((resolve) => {
    let settled = false;
    let entryCount = 0;

    let contentTypesCount = 0;
    let wordDocumentCount = 0;

    let contentTypesXml = null;
    let wordDocumentXml = null;

    const finish = (valid, zipfile) => {
      if (settled) return;
      settled = true;

      try {
        zipfile?.close();
      } catch {
        // The archive may already be closed.
      }

      resolve(valid);
    };

    const validatePackage = () => {
      if (
        contentTypesCount !== 1 ||
        wordDocumentCount !== 1 ||
        !contentTypesXml ||
        !wordDocumentXml
      ) {
        return false;
      }

      return (
        validateContentTypesXml(contentTypesXml) &&
        validateWordDocumentXml(wordDocumentXml)
      );
    };

    yauzl.fromBuffer(
      buffer,
      {
        lazyEntries: true,
        decodeStrings: true,
        validateEntrySizes: true,
      },
      (error, zipfile) => {
        if (error || !zipfile) {
          resolve(false);
          return;
        }

        zipfile.on("error", () => finish(false, zipfile));

        zipfile.on("entry", (entry) => {
          entryCount += 1;

          if (
            entryCount > MAX_ZIP_ENTRIES ||
            (entry.generalPurposeBitFlag & 0x0001) !== 0
          ) {
            finish(false, zipfile);
            return;
          }

          const isContentTypes =
            entry.fileName === "[Content_Types].xml";

          const isWordDocument =
            entry.fileName === "word/document.xml";

          if (!isContentTypes && !isWordDocument) {
            zipfile.readEntry();
            return;
          }

          if (isContentTypes) {
            contentTypesCount += 1;
          }

          if (isWordDocument) {
            wordDocumentCount += 1;
          }

          if (
            contentTypesCount > 1 ||
            wordDocumentCount > 1
          ) {
            finish(false, zipfile);
            return;
          }

          const maxBytes = isContentTypes
            ? MAX_CONTENT_TYPES_BYTES
            : MAX_WORD_DOCUMENT_BYTES;

          const attributes = entry.externalFileAttributes >>> 0;
          const dosAttributes = attributes & 0xff;
          const unixFileType = (attributes >>> 16) & 0xf000;

          const isDirectory =
            entry.fileName.endsWith("/") ||
            (dosAttributes & 0x10) !== 0 ||
            unixFileType === 0x4000;

          const isSymbolicLink = unixFileType === 0xa000;

          if (
            isDirectory ||
            isSymbolicLink ||
            !Number.isSafeInteger(entry.uncompressedSize) ||
            entry.uncompressedSize <= 0 ||
            entry.uncompressedSize > maxBytes
          ) {
            finish(false, zipfile);
            return;
          }

          zipfile.openReadStream(entry, (streamError, stream) => {
            if (streamError || !stream) {
              finish(false, zipfile);
              return;
            }

            const chunks = [];
            let totalBytes = 0;
            let streamSettled = false;

            const failStream = () => {
              if (streamSettled) return;
              streamSettled = true;
              finish(false, zipfile);
            };

            stream.on("error", failStream);

            stream.on("data", (chunk) => {
              if (streamSettled || settled) return;

              totalBytes += chunk.length;

              if (totalBytes > maxBytes) {
                stream.destroy();
                failStream();
                return;
              }

              chunks.push(chunk);
            });

            stream.on("end", () => {
              if (streamSettled || settled) return;
              streamSettled = true;

              if (
                totalBytes === 0 ||
                totalBytes !== entry.uncompressedSize
              ) {
                finish(false, zipfile);
                return;
              }

              if (isContentTypes) {
                contentTypesXml = Buffer.concat(chunks);
              } else {
                wordDocumentXml = Buffer.concat(chunks);
              }

              zipfile.readEntry();
            });
          });
        });

        zipfile.on("end", () => {
          finish(validatePackage(), zipfile);
        });

        zipfile.readEntry();
      },
    );
  });
}

function isValidLegacyWordDocument(buffer) {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 512 ||
    !buffer.subarray(0, DOC_OLE_SIGNATURE.length).equals(DOC_OLE_SIGNATURE)
  ) {
    return false;
  }

  try {
    const compoundFile = CFB.read(buffer, { type: "buffer" });

    if (
      !Array.isArray(compoundFile.FullPaths) ||
      !Array.isArray(compoundFile.FileIndex) ||
      compoundFile.FullPaths.length !== compoundFile.FileIndex.length ||
      compoundFile.FullPaths.length > 10000
    ) {
      return false;
    }

    function getUniqueStream(name) {
      const expectedPath = `Root Entry/${name}`;
      const matches = [];

      for (let index = 0; index < compoundFile.FullPaths.length; index += 1) {
        if (compoundFile.FullPaths[index] === expectedPath) {
          matches.push(compoundFile.FileIndex[index]);
        }
      }

      if (matches.length !== 1) {
        return null;
      }

      const entry = matches[0];

      if (
        entry?.type !== 2 ||
        !(Buffer.isBuffer(entry.content) || entry.content instanceof Uint8Array)
      ) {
        return null;
      }

      return Buffer.from(entry.content);
    }

    const wordDocument = getUniqueStream("WordDocument");

    if (
      !wordDocument ||
      wordDocument.length < 32 ||
      wordDocument.length > MAX_EVENT_SUPPORTING_DOCUMENT_BYTES
    ) {
      return false;
    }

    // FIB.wIdent identifies a Word binary document.
    if (wordDocument.readUInt16LE(0) !== 0xA5EC) {
      return false;
    }

    // A zero nFib is not a valid Word file-format version.
    if (wordDocument.readUInt16LE(2) === 0) {
      return false;
    }

    // FIB flags bit 9 selects the required table stream.
    const flags = wordDocument.readUInt16LE(10);
    const tableName = (flags & (1 << 9)) !== 0 ? "1Table" : "0Table";
    const tableStream = getUniqueStream(tableName);

    return Boolean(
      tableStream &&
      tableStream.length > 0 &&
      tableStream.length <= MAX_EVENT_SUPPORTING_DOCUMENT_BYTES
    );
  } catch {
    return false;
  }
}
export async function detectEventFile(buffer, documentType) {
  const detected = await fileTypeFromBuffer(buffer);

  if (documentType === "poster") {
    const extension = detected && POSTER_TYPES.get(detected.mime);

    if (!extension) {
      throw httpError(
        400,
        "INVALID_FILE_TYPE",
        "Only valid JPEG, PNG, or WebP event posters are accepted.",
      );
    }

    return {
      mimeType: detected.mime,
      extension,
    };
  }

  if (documentType !== "supporting_document") {
    throw httpError(
      400,
      "INVALID_DOCUMENT_TYPE",
      "The event file category is invalid.",
    );
  }

  if (detected?.mime === "application/pdf") {
    return { mimeType: "application/pdf", extension: "pdf" };
  }

    // Validate the actual Word binary streams, not just the OLE signature.
  if (isValidLegacyWordDocument(buffer)) {
    return {
      mimeType: "application/msword",
      extension: "doc",
    };
  }

  // file-type identifies OOXML containers as ZIP. Check for the
  // required Word package entries before accepting them as DOCX.
  if (
    (detected?.mime === "application/zip" || isZip(buffer)) &&
    await isValidDocxPackage(buffer)
  ) {
    return {
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      extension: "docx",
    };
  }

  throw httpError(
    400,
    "INVALID_FILE_TYPE",
    "Only valid PDF, DOC, or DOCX supporting documents are accepted.",
  );
}

/**
 * Upload one event poster or supporting document to private storage.
 *
 * Returns storage metadata only. It never returns a public URL.
 */
export async function uploadEventSubmissionFile({
  submissionId,
  userId,
  buffer,
  originalName,
  documentType,
}) {
  if (
    typeof submissionId !== "string" ||
    !UUID_PATTERN.test(submissionId) ||
    typeof userId !== "string" ||
    !UUID_PATTERN.test(userId)
  ) {
    throw httpError(
      400,
      "INVALID_UPLOAD_OWNER",
      "A submission and uploading member are required.",
    );
  }

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw httpError(400, "EMPTY_FILE", "No file was uploaded.");
  }

  if (!["poster", "supporting_document"].includes(documentType)) {
    throw httpError(
      400,
      "INVALID_DOCUMENT_TYPE",
      "The event file category is invalid.",
    );
  }

  const maxBytes =
    documentType === "poster"
      ? MAX_EVENT_POSTER_BYTES
      : MAX_EVENT_SUPPORTING_DOCUMENT_BYTES;

  if (buffer.length > maxBytes) {
    throw httpError(
      413,
      documentType === "poster" ? "POSTER_TOO_LARGE" : "DOCUMENT_TOO_LARGE",
      documentType === "poster"
        ? "Event posters must be 2 MB or smaller."
        : "Each supporting document must be 5 MB or smaller.",
    );
  }

  const detected = await detectEventFile(buffer, documentType);

  // Submission UUID scopes the object. The random filename never
  // incorporates a user-supplied filename or path.
  const storagePath =
    `${submissionId}/${crypto.randomUUID()}.${detected.extension}`;

  const { error } = await supabase.storage
    .from(env.supabase.eventSubmissionBucket)
    .upload(storagePath, buffer, {
      contentType: detected.mimeType,
      cacheControl: "0",
      upsert: false,
    });

  if (error) {
    logger.error(
      { err: error, submissionId, userId, documentType },
      "Event submission file upload failed",
    );

    throw httpError(
      502,
      "STORAGE_UPLOAD_FAILED",
      "Could not store the event submission file.",
    );
  }

  const fallback =
    documentType === "poster" ? "event-poster" : "event-document";

  return {
    storagePath,
    originalName: safeOriginalName(originalName, fallback),
    mimeType: detected.mimeType,
    fileSizeBytes: buffer.length,
    documentType,
  };
}

/**
 * Generate a short-lived signed URL.
 * The caller must authorize access before calling this function.
 */
export async function createEventSubmissionSignedUrl(storagePath, downloadName = null) {
  if (!storagePath) {
    throw httpError(
      404,
      "EVENT_FILE_NOT_FOUND",
      "No event attachment is available.",
    );
  }

  const storage = supabase.storage
    .from(env.supabase.eventSubmissionBucket);

  const signedUrlResponse = downloadName
    ? await storage.createSignedUrl(
        storagePath,
        env.supabase.signedUrlTtlSeconds,
        { download: downloadName },
      )
    : await storage.createSignedUrl(
        storagePath,
        env.supabase.signedUrlTtlSeconds,
      );

  const { data, error } = signedUrlResponse;

  if (error || !data?.signedUrl) {
    logger.error(
      { err: error, storagePath },
      "Could not generate event submission download URL",
    );

    throw httpError(
      502,
      "SIGNED_URL_FAILED",
      "Could not generate the event attachment download link.",
    );
  }

  return data.signedUrl;
}

/**
 * Remove an event submission object from private storage.
 */
export async function removeEventSubmissionFile(storagePath) {
  if (!storagePath) return;

  const { error } = await supabase.storage
    .from(env.supabase.eventSubmissionBucket)
    .remove([storagePath]);

  if (error) {
    logger.error(
      { err: error, storagePath },
      "Event submission file deletion failed",
    );

    throw httpError(
      502,
      "STORAGE_DELETE_FAILED",
      "Could not delete the event submission file.",
    );
  }
}

/**
 * Best-effort cleanup after a later operation fails.
 * Cleanup failure must not hide the original database error.
 */
export async function cleanupEventSubmissionFile(storagePath) {
  if (!storagePath) return;

  try {
    await removeEventSubmissionFile(storagePath);
  } catch (error) {
    logger.warn(
      { err: error, storagePath },
      "Could not clean up event submission file",
    );
  }
}

export function sanitizeEventSubmissionFilename(originalName, fallback) {
  return safeOriginalName(originalName, fallback);
}
