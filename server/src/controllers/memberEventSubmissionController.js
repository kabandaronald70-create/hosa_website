import {
  addEventSubmissionDocumentWithUploadToken,
  addEventSubmissionDocument,
  createEventSubmissionUploadToken,
  createEventSubmissionDraft,
  getMyEventSubmission,
  getMyEventSubmissionDocument,
  listMyEventSubmissions,
  removeEventSubmissionDocument,
  resubmitEventSubmission,
  submitEventSubmission,
  updateEventSubmissionDraft,
} from "../models/eventSubmissionModel.js";

import {
  eventSubmissionSchema,
  flattenZodError,
  normalizeEventSubmissionFields,
} from "../validators/eventSubmissionValidators.js";

import {
  cleanupEventSubmissionFile,
  createEventSubmissionSignedUpload,
  createEventSubmissionSignedUrl,
  sanitizeEventSubmissionFilename,
  uploadEventSubmissionFile,
  verifyEventSubmissionSignedUpload,
} from "../services/eventSubmissionFileService.js";

import { auditLog } from "../services/auditService.js";
import { AUDIT_ACTIONS } from "../services/auditActions.js";
import { logger } from "../utils/logger.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const FORM_VIEW = "submissions/event-form";
const DETAIL_VIEW = "submissions/event-detail";

function submissionUrl(id) {
  return `/dashboard/event-submissions/${id}`;
}

function isEditable(submission) {
  return ["draft", "changes_requested"].includes(submission.status);
}

function toDateTimeLocal(value, timeZone) {
  if (!value) return "";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "";

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || "Africa/Kampala",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );

  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

function submissionFormValues(submission = {}) {
  const timezone = submission.timezone || "Africa/Kampala";

  return {
    ...submission,
    starts_at: toDateTimeLocal(submission.starts_at, timezone),
    ends_at: toDateTimeLocal(submission.ends_at, timezone),
    registration_deadline: toDateTimeLocal(
      submission.registration_deadline,
      timezone,
    ),
    capacity: submission.capacity ?? "",
    latitude: submission.latitude ?? "",
    longitude: submission.longitude ?? "",
    description: submission.description ?? "",
    venue: submission.venue ?? "",
    district: submission.district ?? "",
    contact_email: submission.contact_email ?? "",
  };
}

function renderForm(res, {
  submission = null,
  values = {},
  fieldErrors = {},
  status = 200,
}) {
  return res.status(status).render(FORM_VIEW, {
    title: submission
      ? "Edit event submission â€” HOSA"
      : "Create event submission â€” HOSA",
    submission,
    values: submission
      ? { ...submissionFormValues(submission), ...values }
      : values,
    fieldErrors,
    isEditing: Boolean(submission),
    eventSubmissionFormPage: true,
    layout: "layouts/app",
  });
}

function flashError(req, message) {
  req.flash("error", message);
}

function flashSuccess(req, message) {
  req.flash("success", message);
}

function getUploadedFiles(req) {
  return {
    poster: req.files?.poster?.[0] || null,
    documents: req.files?.supporting_documents || [],
  };
}

async function attachOneFile({
  submissionId,
  userId,
  file,
  documentType,
}) {
  const uploaded = await uploadEventSubmissionFile({
    submissionId,
    userId,
    buffer: file.buffer,
    originalName: file.originalname,
    documentType,
  });

  let result;

  try {
    result = await addEventSubmissionDocument(
      submissionId,
      userId,
      uploaded,
    );
  } catch (error) {
    await cleanupEventSubmissionFile(uploaded.storagePath);
    throw error;
  }

  if (!result || result.error || !result.document) {
    await cleanupEventSubmissionFile(uploaded.storagePath);
    return result;
  }

  if (result.replacedStoragePath) {
    await cleanupEventSubmissionFile(result.replacedStoragePath);
  }

  return result;
}

async function attachUploadedFiles(req, submissionId) {
  const { poster, documents } = getUploadedFiles(req);
  let attachedCount = 0;

  if (poster) {
    const result = await attachOneFile({
      submissionId,
      userId: req.user.id,
      file: poster,
      documentType: "poster",
    });

    if (!result?.document) return result || { error: "UPLOAD_FAILED" };

    attachedCount += 1;
  }

  for (const file of documents) {
    const result = await attachOneFile({
      submissionId,
      userId: req.user.id,
      file,
      documentType: "supporting_document",
    });

    if (!result?.document) {
      return result || { error: "UPLOAD_FAILED" };
    }

    attachedCount += 1;
  }

  return { attachedCount };
}

function handleAttachmentResult(req, result) {
  if (!result?.error) return false;

  if (result.error === "DOCUMENT_LIMIT_REACHED") {
    flashError(
      req,
      "A submission may contain no more than three supporting documents. Remove an existing document before adding another.",
    );
  } else if (result.error === "INVALID_STATUS") {
    flashError(
      req,
      "Attachments can only be changed while the submission is a draft or has requested changes.",
    );
  } else {
    flashError(req, "The attachment could not be saved. Please try again.");
  }

  return true;
}

function sendDirectUploadError(res, status, code, message) {
  return res.status(status).json({
    error: code,
    message,
  });
}

function directUploadErrorStatus(error) {
  const status = Number(error?.status);

  return Number.isInteger(status) && status >= 400 && status <= 599
    ? status
    : 500;
}

async function cleanupVerifiedUpload(storagePath) {
  if (!storagePath) return;

  try {
    await cleanupEventSubmissionFile(storagePath);
  } catch (error) {
    logger.error(
      { err: error, storagePath },
      "Could not clean up an uncommitted event submission upload",
    );
  }
}

export async function createMemberEventSubmissionDirect(req, res) {
  const parsed = eventSubmissionSchema.safeParse(req.body);

  if (!parsed.success) {
    const { fieldErrors, formErrors } = flattenZodError(parsed.error);

    return sendDirectUploadError(
      res,
      400,
      "VALIDATION_FAILED",
      JSON.stringify({ fieldErrors, formErrors }),
    );
  }

  try {
    const fields = normalizeEventSubmissionFields(parsed.data);
    const submission = await createEventSubmissionDraft(fields, req.user.id);

    return res.status(201).json({
      submission: { id: submission.id },
    });
  } catch (error) {
    logger.error(
      { err: error, userId: req.user.id },
      "Direct event submission draft creation failed",
    );

    return sendDirectUploadError(
      res,
      directUploadErrorStatus(error),
      error.code || "SUBMISSION_CREATE_FAILED",
      directUploadErrorStatus(error) === 500
        ? "Could not create the event draft."
        : error.message,
    );
  }
}

export async function updateMemberEventSubmissionDirect(req, res) {
  const { id } = req.params;

  if (!UUID_PATTERN.test(id || "")) {
    return sendDirectUploadError(
      res,
      404,
      "SUBMISSION_NOT_FOUND",
      "Submission not found.",
    );
  }

  try {
    const existing = await getMyEventSubmission(id, req.user.id);

    if (!existing) {
      return sendDirectUploadError(
        res,
        404,
        "SUBMISSION_NOT_FOUND",
        "Submission not found.",
      );
    }

    if (!isEditable(existing)) {
      return sendDirectUploadError(
        res,
        409,
        "INVALID_STATUS",
        "This submission can no longer be edited.",
      );
    }

    const parsed = eventSubmissionSchema.safeParse(req.body);

    if (!parsed.success) {
      const { fieldErrors, formErrors } = flattenZodError(parsed.error);

      return sendDirectUploadError(
        res,
        400,
        "VALIDATION_FAILED",
        JSON.stringify({ fieldErrors, formErrors }),
      );
    }

    const fields = normalizeEventSubmissionFields(parsed.data);

    const updated = await updateEventSubmissionDraft(
      id,
      req.user.id,
      fields,
    );

    if (!updated) {
      return sendDirectUploadError(
        res,
        409,
        "UPDATE_FAILED",
        "The submission could not be updated.",
      );
    }

    return res.status(200).json({
      submission: { id: updated.id || id },
    });
  } catch (error) {
    logger.error(
      { err: error, userId: req.user.id, submissionId: id },
      "Direct event submission update failed",
    );

    const status = directUploadErrorStatus(error);

    return sendDirectUploadError(
      res,
      status,
      error.code || "SUBMISSION_UPDATE_FAILED",
      status === 500 ? "Could not update the event draft." : error.message,
    );
  }
}

export async function signMemberEventSubmissionUpload(req, res) {
  const { id } = req.params;
  const { originalName, documentType, fileSizeBytes } = req.body || {};

  if (!UUID_PATTERN.test(id || "")) {
    return sendDirectUploadError(
      res,
      404,
      "SUBMISSION_NOT_FOUND",
      "Submission not found.",
    );
  }

  if (
    typeof originalName !== "string" ||
    !originalName.trim() ||
    originalName.length > 255 ||
    !["poster", "supporting_document"].includes(documentType) ||
    !Number.isSafeInteger(fileSizeBytes) ||
    fileSizeBytes < 1
  ) {
    return sendDirectUploadError(
      res,
      400,
      "INVALID_UPLOAD_REQUEST",
      "The file upload details are invalid.",
    );
  }

  try {
    const submission = await getMyEventSubmission(id, req.user.id);

    if (!submission) {
      return sendDirectUploadError(
        res,
        404,
        "SUBMISSION_NOT_FOUND",
        "Submission not found.",
      );
    }

    if (!isEditable(submission)) {
      return sendDirectUploadError(
        res,
        409,
        "INVALID_STATUS",
        "Attachments can only be changed on editable drafts.",
      );
    }

    if (documentType === "supporting_document") {
      const count = (submission.documents || []).filter(
        (document) => document.document_type === "supporting_document",
      ).length;

      if (count >= 3) {
        return sendDirectUploadError(
          res,
          409,
          "DOCUMENT_LIMIT_REACHED",
          "A submission may contain no more than three supporting documents.",
        );
      }
    }

    const upload = await createEventSubmissionSignedUpload({
      submissionId: id,
      userId: req.user.id,
      originalName,
      documentType,
      fileSizeBytes,
    });

    const token = await createEventSubmissionUploadToken({
      nonce: upload.nonce,
      submissionId: id,
      userId: req.user.id,
      expiresAt: new Date(upload.expiresAt * 1000),
    });

    if (!token || token.error) {
      if (token?.error === "INVALID_STATUS") {
        return sendDirectUploadError(
          res,
          409,
          "INVALID_STATUS",
          "This submission can no longer accept attachments.",
        );
      }

      return sendDirectUploadError(
        res,
        409,
        token?.error || "UPLOAD_TOKEN_CREATE_FAILED",
        "Could not authorize this upload. Please try again.",
      );
    }
    return res.status(201).json({
      signedUrl: upload.signedUrl,
      manifest: upload.manifest,
      expiresIn: upload.expiresIn,
    });
  } catch (error) {
    logger.error(
      { err: error, userId: req.user.id, submissionId: id },
      "Could not authorize direct event submission upload",
    );

    const status = directUploadErrorStatus(error);

    return sendDirectUploadError(
      res,
      status,
      error.code || "UPLOAD_SIGNING_FAILED",
      status === 500 ? "Could not prepare the file upload." : error.message,
    );
  }
}

export async function completeMemberEventSubmissionUpload(req, res) {
  const { id } = req.params;
  const { manifest } = req.body || {};

  if (!UUID_PATTERN.test(id || "")) {
    return sendDirectUploadError(
      res,
      404,
      "SUBMISSION_NOT_FOUND",
      "Submission not found.",
    );
  }

  if (typeof manifest !== "string" || !manifest) {
    return sendDirectUploadError(
      res,
      400,
      "INVALID_UPLOAD_MANIFEST",
      "The upload authorization is missing.",
    );
  }

  let verifiedUpload = null;

  try {
    const submission = await getMyEventSubmission(id, req.user.id);

    if (!submission) {
      return sendDirectUploadError(
        res,
        404,
        "SUBMISSION_NOT_FOUND",
        "Submission not found.",
      );
    }

    if (!isEditable(submission)) {
      return sendDirectUploadError(
        res,
        409,
        "INVALID_STATUS",
        "This submission can no longer accept attachments.",
      );
    }

    verifiedUpload = await verifyEventSubmissionSignedUpload({
      manifest,
      submissionId: id,
      userId: req.user.id,
    });

    const result = await addEventSubmissionDocumentWithUploadToken(
      id,
      req.user.id,
      {
        storagePath: verifiedUpload.storagePath,
        originalName: verifiedUpload.originalName,
        mimeType: verifiedUpload.mimeType,
        fileSizeBytes: verifiedUpload.fileSizeBytes,
        documentType: verifiedUpload.documentType,
      },
      verifiedUpload.nonce,
    );

    if (!result?.document) {
      await cleanupVerifiedUpload(verifiedUpload.storagePath);

      if (!result) {
        return sendDirectUploadError(
          res,
          404,
          "SUBMISSION_NOT_FOUND",
          "Submission not found.",
        );
      }

      const messages = {
        INVALID_STATUS: "This submission can no longer accept attachments.",
        DOCUMENT_LIMIT_REACHED:
          "A submission may contain no more than three supporting documents.",
        UPLOAD_TOKEN_INVALID:
          "This upload authorization has expired or has already been used.",
      };

      return sendDirectUploadError(
        res,
        result.error === "DOCUMENT_LIMIT_REACHED" ||
          result.error === "INVALID_STATUS"
          ? 409
          : 400,
        result.error || "ATTACHMENT_SAVE_FAILED",
        messages[result.error] || "The attachment could not be saved.",
      );
    }

    if (result.replacedStoragePath) {
      await cleanupVerifiedUpload(result.replacedStoragePath);
    }

    return res.status(201).json({
      document: result.document,
    });
  } catch (error) {
    if (verifiedUpload?.storagePath) {
      await cleanupVerifiedUpload(verifiedUpload.storagePath);
    }

    logger.error(
      { err: error, userId: req.user.id, submissionId: id },
      "Direct event submission upload completion failed",
    );

    const status = directUploadErrorStatus(error);

    return sendDirectUploadError(
      res,
      status,
      error.code || "UPLOAD_COMPLETION_FAILED",
      status === 500
        ? "Could not verify or save the uploaded attachment."
        : error.message,
    );
  }
}

export function showNewEventSubmissionForm(req, res) {
  return renderForm(res, {});
}

export async function createMemberEventSubmission(req, res, next) {
  const parsed = eventSubmissionSchema.safeParse(req.body);

  if (!parsed.success) {
    const { fieldErrors } = flattenZodError(parsed.error);

    return renderForm(res, {
      values: req.body,
      fieldErrors,
      status: 400,
    });
  }

  let submission;

  try {
    const fields = normalizeEventSubmissionFields(parsed.data);

    submission = await createEventSubmissionDraft(
      fields,
      req.user.id,
    );

    const result = await attachUploadedFiles(req, submission.id);

    if (handleAttachmentResult(req, result)) {
      return res.redirect(`${submissionUrl(submission.id)}/edit`);
    }

    flashSuccess(
      req,
      "Your event draft has been created. Review it before submitting.",
    );

    return res.redirect(submissionUrl(submission.id));
  } catch (error) {
    logger.error(
      { err: error, userId: req.user.id },
      "Member event submission creation failed",
    );

    if (submission) {
      flashError(
        req,
        "Your draft was created, but an attachment could not be processed. You can retry from the edit page.",
      );

      return res.redirect(`${submissionUrl(submission.id)}/edit`);
    }

    return next(error);
  }
}

export async function showMemberEventSubmission(req, res, next) {
  try {
    const { id } = req.params;

    if (!UUID_PATTERN.test(id || "")) {
      return res.status(404).render("public/500", {
        title: "Submission not found",
        statusCode: 404,
        layout: "layouts/public",
        errorMessage: null,
      });
    }

    const submission = await getMyEventSubmission(id, req.user.id);

    if (!submission) {
      return res.status(404).render("public/500", {
        title: "Submission not found",
        statusCode: 404,
        layout: "layouts/public",
        errorMessage: null,
      });
    }

    return res.render(DETAIL_VIEW, {
      title: `${submission.title} â€” Event submission â€” HOSA`,
      submission,
      canEdit: isEditable(submission),
      layout: "layouts/app",
    });
  } catch (error) {
    return next(error);
  }
}

export async function showEditMemberEventSubmission(req, res, next) {
  try {
    const { id } = req.params;

    if (!UUID_PATTERN.test(id || "")) {
      return res.status(404).type("text/plain").send("Submission not found.");
    }

    const submission = await getMyEventSubmission(id, req.user.id);

    if (!submission) {
      return res.status(404).type("text/plain").send("Submission not found.");
    }

    if (!isEditable(submission)) {
      flashError(req, "This submission can no longer be edited.");
      return res.redirect(submissionUrl(id));
    }

    return renderForm(res, { submission });
  } catch (error) {
    return next(error);
  }
}

export async function updateMemberEventSubmission(req, res, next) {
  const { id } = req.params;

  if (!UUID_PATTERN.test(id || "")) {
    return res.status(404).type("text/plain").send("Submission not found.");
  }

  try {
    const existing = await getMyEventSubmission(id, req.user.id);

    if (!existing) {
      return res.status(404).type("text/plain").send("Submission not found.");
    }

    if (!isEditable(existing)) {
      flashError(req, "This submission can no longer be edited.");
      return res.redirect(submissionUrl(id));
    }

    const parsed = eventSubmissionSchema.safeParse(req.body);

    if (!parsed.success) {
      const { fieldErrors } = flattenZodError(parsed.error);

      return renderForm(res, {
        submission: existing,
        values: req.body,
        fieldErrors,
        status: 400,
      });
    }

    const fields = normalizeEventSubmissionFields(parsed.data);

    const updated = await updateEventSubmissionDraft(
      id,
      req.user.id,
      fields,
    );

    if (!updated) {
      flashError(req, "The submission could not be updated.");
      return res.redirect(submissionUrl(id));
    }

    const result = await attachUploadedFiles(req, id);

    if (handleAttachmentResult(req, result)) {
      return res.redirect(`${submissionUrl(id)}/edit`);
    }

    flashSuccess(req, "Your event draft has been updated.");
    return res.redirect(submissionUrl(id));
  } catch (error) {
    return next(error);
  }
}

export async function submitMemberEventSubmission(req, res, next) {
  try {
    const { id } = req.params;

    if (!UUID_PATTERN.test(id || "")) {
      return res.status(404).type("text/plain").send("Submission not found.");
    }

    const result = await submitEventSubmission(id, req.user.id);

    if (!result) {
      return res.status(404).type("text/plain").send("Submission not found.");
    }

    if (result.error) {
      flashError(req, "This submission is no longer available for submission.");
      return res.redirect(submissionUrl(id));
    }

    flashSuccess(req, "Your event has been submitted for review.");
    return res.redirect(submissionUrl(id));
  } catch (error) {
    return next(error);
  }
}

export async function resubmitMemberEventSubmission(req, res, next) {
  try {
    const { id } = req.params;
    const comments =
      typeof req.body.comments === "string"
        ? req.body.comments.trim()
        : "";

    if (!UUID_PATTERN.test(id || "")) {
      return res.status(404).type("text/plain").send("Submission not found.");
    }

    if (comments.length > 3000) {
      flashError(req, "Resubmission comments must not exceed 3,000 characters.");
      return res.redirect(submissionUrl(id));
    }

    const result = await resubmitEventSubmission(
      id,
      req.user.id,
      comments || null,
    );

    if (!result) {
      return res.status(404).type("text/plain").send("Submission not found.");
    }

    if (result.error) {
      flashError(req, "This submission cannot currently be resubmitted.");
      return res.redirect(submissionUrl(id));
    }

    flashSuccess(req, "Your corrected event submission has been resubmitted.");
    return res.redirect(submissionUrl(id));
  } catch (error) {
    return next(error);
  }
}

export async function uploadMemberEventSubmissionDocuments(req, res, next) {
  try {
    const { id } = req.params;

    if (!UUID_PATTERN.test(id || "")) {
      return res.status(404).type("text/plain").send("Submission not found.");
    }

    const result = await attachUploadedFiles(req, id);

    if (handleAttachmentResult(req, result)) {
      return res.redirect(`${submissionUrl(id)}/edit`);
    }

    if (!result?.attachedCount) {
      flashError(req, "Select a poster or supporting document to upload.");
    } else {
      flashSuccess(req, "Your event attachments have been uploaded.");
    }

    return res.redirect(`${submissionUrl(id)}/edit`);
  } catch (error) {
    return next(error);
  }
}

export async function removeMemberEventSubmissionDocument(req, res, next) {
  try {
    const { id, documentId } = req.params;

    if (
      !UUID_PATTERN.test(id || "") ||
      !UUID_PATTERN.test(documentId || "")
    ) {
      return res.status(404).type("text/plain").send("Document not found.");
    }

    const removed = await removeEventSubmissionDocument(
      id,
      documentId,
      req.user.id,
    );

    if (!removed) {
      return res.status(404).type("text/plain").send("Document not found.");
    }

    if (removed.error) {
      flashError(req, "Attachments can only be removed from editable drafts.");
      return res.redirect(`${submissionUrl(id)}/edit`);
    }

    await cleanupEventSubmissionFile(removed.storage_path);

    flashSuccess(req, "The attachment has been removed.");
    return res.redirect(`${submissionUrl(id)}/edit`);
  } catch (error) {
    return next(error);
  }
}

export async function downloadMemberEventSubmissionDocument(req, res, next) {
  try {
    const { id, documentId } = req.params;

    if (
      !UUID_PATTERN.test(id || "") ||
      !UUID_PATTERN.test(documentId || "")
    ) {
      return res.status(404).type("text/plain").send("Document not found.");
    }

    const document = await getMyEventSubmissionDocument(
      id,
      documentId,
      req.user.id,
    );

    if (!document) {
      return res.status(404).type("text/plain").send("Document not found.");
    }

    const filename = sanitizeEventSubmissionFilename(
      document.original_filename,
      "event-attachment",
    );

    const signedUrl = await createEventSubmissionSignedUrl(
      document.storage_path,
      filename,
    );

    await auditLog({
      req,
      action: AUDIT_ACTIONS.EVENT_SUBMISSION_MEMBER_DOCUMENT_DOWNLOAD,
      targetType: "event_submission_document",
      targetId: document.id,
      metadata: {
        submissionId: id,
        documentType: document.document_type,
        mimeType: document.mime_type,
        fileSizeBytes: document.file_size_bytes,
      },
    });

    res.set({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });

    return res.redirect(302, signedUrl);
  } catch (error) {
    return next(error);
  }
}