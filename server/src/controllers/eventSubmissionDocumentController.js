import {
  getPublishedEventSupportingDocument,
} from "../models/eventModel.js";

import {
  getEventSubmissionSupportingDocumentForReviewer,
} from "../models/eventSubmissionModel.js";

import {
  createEventSubmissionSignedUrl,
  sanitizeEventSubmissionFilename,
} from "../services/eventSubmissionFileService.js";

import { AUDIT_ACTIONS } from "../services/auditActions.js";
import { auditLog } from "../services/auditService.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function downloadPublishedEventSupportingDocument(
  req,
  res,
  next,
) {
  try {
    const isApprovedActiveMember =
      req.user?.status === "active" &&
      req.user?.membership_approved_at != null;

    if (!isApprovedActiveMember) {
      return res.status(403).type("text/plain").send("Access denied.");
    }

    const { slug, documentId } = req.params;

    if (
      typeof slug !== "string" ||
      !slug.trim() ||
      !UUID_PATTERN.test(documentId || "")
    ) {
      return res.status(404).type("text/plain").send("Document not found.");
    }

    const document = await getPublishedEventSupportingDocument(
      slug,
      documentId,
    );

    if (!document) {
      return res.status(404).type("text/plain").send("Document not found.");
    }

    const safeFilename = sanitizeEventSubmissionFilename(
      document.original_filename,
    );

    const signedUrl = await createEventSubmissionSignedUrl(
      document.storage_path,
      safeFilename,
    );

    await auditLog({
      req,
      action: AUDIT_ACTIONS.EVENT_SUPPORTING_DOCUMENT_DOWNLOAD,
      targetType: "event_submission_document",
      targetId: document.id,
      metadata: {
        eventId: document.event_id,
        eventSlug: document.event_slug,
        mimeType: document.mime_type,
      },
    });

    res.set({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });

    return res.redirect(302, signedUrl);
  } catch (err) {
    next(err);
  }
}


export async function downloadEventSubmissionSupportingDocumentForReviewer(
  req,
  res,
  next,
) {
  try {
    const { id, documentId } = req.params;

    if (
      !UUID_PATTERN.test(id || "") ||
      !UUID_PATTERN.test(documentId || "")
    ) {
      return res.status(404).type("text/plain").send("Document not found.");
    }

    const document = await getEventSubmissionSupportingDocumentForReviewer(
      id,
      documentId,
      req.user?.id,
    );

    if (document?.error === "REVIEWER_NOT_AUTHORIZED") {
      return res.status(403).type("text/plain").send("Access denied.");
    }

    if (!document) {
      return res.status(404).type("text/plain").send("Document not found.");
    }

    const safeFilename = sanitizeEventSubmissionFilename(
      document.original_filename,
    );

    const signedUrl = await createEventSubmissionSignedUrl(
      document.storage_path,
      safeFilename,
    );

    await auditLog({
      req,
      action: AUDIT_ACTIONS.EVENT_SUBMISSION_REVIEW_DOCUMENT_DOWNLOAD,
      targetType: "event_submission_document",
      targetId: document.id,
      metadata: {
        submissionId: document.submission_id,
        mimeType: document.mime_type,
      },
    });

    res.set({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });

    return res.redirect(302, signedUrl);
  } catch (err) {
    next(err);
  }
}