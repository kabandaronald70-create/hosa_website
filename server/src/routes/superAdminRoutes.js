import { Router } from "express";
import { requireRole } from "../middleware/auth.js";
import { csrfCheck } from "../middleware/csrf.js";
import {
  showRoleManagement,
  actionChangeRole,
  showSystemHealth,
} from "../controllers/superAdminController.js";
import {
  showUploadForm,
  createDocumentUploadAuthorization,
  handleUpload,
  handleDelete,
  handleUpdateAccessLevel,
} from "../controllers/documentController.js";

const router = Router();

router.use("/super", requireRole("super_admin"));

router.get("/super/roles", showRoleManagement);
router.post("/super/roles/:id", actionChangeRole);
router.get("/super/health", showSystemHealth);

// --- Document Management ---

router.get("/super/documents", showUploadForm);

// Create a short-lived authorization for direct Supabase document upload.
router.post(
  "/super/documents/upload-authorization",
  csrfCheck,
  createDocumentUploadAuthorization,
);

// Submit document metadata after the browser uploads the file directly.
router.post("/super/documents", csrfCheck, handleUpload);

// Change a document's access level.
router.post(
  "/super/documents/:id/access-level",
  csrfCheck,
  handleUpdateAccessLevel,
);

// Delete document metadata.
router.post("/super/documents/:id/delete", csrfCheck, handleDelete);

export default router;
