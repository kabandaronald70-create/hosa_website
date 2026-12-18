import {
  listDocuments,
  createDocument,
  getDocumentById,
  deleteDocument,
  canAccessDocument,
  DOCUMENT_ACCESS_LEVELS,
  updateDocumentAccessLevel,
} from "../models/documentModel.js";

import { env } from "../config/env.js";
import { auditLog } from "../services/auditService.js";
import { logger } from "../utils/logger.js";
import { supabase } from "../config/supabase.js";
import { withTransaction } from "../config/db.js";
import {
  createDirectUploadAuthorization,
  verifyDirectUpload,
} from "../services/directUploadService.js";
import {
  bindAndConsumeDirectUploadAuthorization,
} from "../models/directUploadAuthorizationModel.js";



// --- Document Access Permissions ---

function getDocumentPermissions(req) {
  return {
    isSuperAdmin: req.userRoles?.includes("super_admin") ?? false,

    isApprovedMember: Boolean(req.user?.membership_approved_at),

    hasCurrentLeadership:
      Array.isArray(req.leadershipRoles) && req.leadershipRoles.length > 0,
  };
}

// --- Super Admin Document Management ---

export async function showUploadForm(req, res, next) {
  try {
    const documents = await listDocuments();

    res.render("super/documents", {
      title: "Manage Documents â€” Super Admin",
      layout: "layouts/app",
      documentManagementPage: true,
      documents,
    });
  } catch (err) {
    next(err);
  }
}

// --- View and Download ---

export function viewDocumentFile(req, res, next) {
  return sendDocumentFile(req, res, next, "inline");
}

export function downloadDocumentFile(req, res, next) {
  return sendDocumentFile(req, res, next, "attachment");
}

async function sendDocumentFile(req, res, next, disposition) {
  try {
    const document = await getDocumentById(req.params.id);

    if (!document?.file_path) {
      return res.status(404).type("text/plain").send("Document not found.");
    }

    // Enforce document-level permissions before accessing private storage.
    if (!canAccessDocument(document, getDocumentPermissions(req))) {
      return res
        .status(403)
        .type("text/plain")
        .send("You are not authorized to access this document.");
    }

    const fileName = document.file_name || "document";

    // Only PDF files are suitable for inline browser previews.
    const safeDisposition =
      disposition === "inline" && !/\.pdf$/i.test(fileName)
        ? "attachment"
        : disposition;

    // Redirect to a short-lived signed URL so large files bypass Vercel.
    const signingOptions =
      safeDisposition === "attachment" ? { download: fileName } : {};

    const { data, error } = await supabase.storage
      .from(env.supabase.documentBucket)
      .createSignedUrl(document.file_path, 60, signingOptions);

    if (error || !data?.signedUrl) {
      logger.error(
        { err: error, documentId: document.id },
        "Document signed URL creation failed",
      );

      throw new Error(
        `Document signed URL creation failed: ${error?.message || "No URL returned."}`,
      );
    }

    res.set("Cache-Control", "private, no-store");
    return res.redirect(302, data.signedUrl);
  } catch (err) {
    next(err);
  }
}

// --- Direct Document Upload Authorization ---

export async function createDocumentUploadAuthorization(req, res, next) {
  try {
    const authorization = await createDirectUploadAuthorization({
      userId: req.user.id,
      featureKey: "document",
      originalName: req.body?.originalName,
      fileSizeBytes: req.body?.fileSizeBytes,
      mimeType: req.body?.mimeType,
      resourceType: "document",
      resourceId: null,
      context: {},
    });

    return res.status(201).json({
      ok: true,
      ...authorization,
    });
  } catch (err) {
    if (err.status && err.status < 500) {
      return res.status(err.status).json({
        ok: false,
        message: err.message,
      });
    }

    logger.error({ err }, "Document upload authorization failed");
    return next(err);
  }
}

// --- Upload Document ---

export async function handleUpload(req, res, next) {
  try {
    const { title, description } = req.body;
    const accessLevel =
      req.body.access_level || DOCUMENT_ACCESS_LEVELS.SUPER_ADMIN_ONLY;

    if (!title || !title.trim()) {
      req.flash("error", "Title is required.");
      return res.redirect("/super/documents");
    }

    // Validate permissions before attaching the uploaded file.
    if (!Object.values(DOCUMENT_ACCESS_LEVELS).includes(accessLevel)) {
      req.flash("error", "Invalid document access level.");
      return res.redirect("/super/documents");
    }

    if (!req.body.upload_nonce) {
      req.flash("error", "Please select and upload a document first.");
      return res.redirect("/super/documents");
    }

    const verifiedUpload = await verifyDirectUpload({
      nonce: req.body.upload_nonce,
      userId: req.user.id,
      featureKey: "document",
      resourceType: "document",
      context: {},
    });

    // Save metadata and consume the authorization atomically.
    const created = await withTransaction(async (client) => {
      const document = await createDocument({
        title: title.trim(),
        description: description ? description.trim() : null,
        fileName: verifiedUpload.originalName,
        filePath: verifiedUpload.storagePath,
        uploadedBy: req.user.id,
        accessLevel,
        client,
      });

      const consumed = await bindAndConsumeDirectUploadAuthorization(client, {
        nonce: verifiedUpload.nonce,
        userId: req.user.id,
        featureKey: "document",
        bucketId: verifiedUpload.bucketId,
        storagePath: verifiedUpload.storagePath,
        resourceType: "document",
        resourceId: document.id,
      });

      if (!consumed) {
        const error = new Error(
          "The document upload authorization has expired or was already used.",
        );
        error.status = 409;
        throw error;
      }

      return document;
    });

    await auditLog({
      req,
      action: "document.upload",
      targetType: "document",
      targetId: created.id,
      metadata: {
        title: created.title,
        accessLevel: created.access_level,
      },
    });

    req.flash("success", `Document "${created.title}" uploaded successfully.`);

    return res.redirect("/super/documents");
  } catch (err) {
    logger.error({ err }, "Document upload failed");
    next(err);
  }
}

// --- Update Document Access Level ---

export async function handleUpdateAccessLevel(req, res, next) {
  try {
    const { id } = req.params;
    const accessLevel = req.body.access_level;

    if (!Object.values(DOCUMENT_ACCESS_LEVELS).includes(accessLevel)) {
      req.flash("error", "Invalid document access level.");
      return res.redirect("/super/documents");
    }

    const existingDocument = await getDocumentById(id);

    if (!existingDocument) {
      req.flash("error", "Document not found.");
      return res.redirect("/super/documents");
    }

    const updatedDocument = await updateDocumentAccessLevel(id, accessLevel);

    if (!updatedDocument) {
      req.flash("error", "Document could not be updated.");
      return res.redirect("/super/documents");
    }

    await auditLog({
      req,
      action: "document.access_level.update",
      targetType: "document",
      targetId: updatedDocument.id,
      metadata: {
        title: updatedDocument.title,
        previousAccessLevel: existingDocument.access_level,
        newAccessLevel: updatedDocument.access_level,
      },
    });

    req.flash(
      "success",
      `Access level updated for "${updatedDocument.title}".`,
    );

    res.redirect("/super/documents");
  } catch (err) {
    logger.error({ err }, "Document access-level update failed");
    next(err);
  }
}

// --- Delete Document ---

export async function handleDelete(req, res, next) {
  try {
    const doc = await getDocumentById(req.params.id);

    if (doc) {
      // The physical Supabase file is intentionally not deleted here.
      // Storage cleanup can be implemented separately.

      await deleteDocument(req.params.id);

      await auditLog({
        req,
        action: "document.delete",
        targetType: "document",
        targetId: req.params.id,
      });

      req.flash("success", "Document deleted.");
    }

    res.redirect("/super/documents");
  } catch (err) {
    next(err);
  }
}
