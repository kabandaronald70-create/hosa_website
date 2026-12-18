import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { csrfCheck } from "../middleware/csrf.js";
import {
  showEditProfile,
  submitEditProfile,
  showChangePassword,
  submitChangePassword,
  createAvatarUploadAuthorization,
  uploadAvatar,
  removeAvatar,
  exportMyData,
  deleteMyAccount,
} from "../controllers/profileController.js";

const router = Router();

// Profile edit
router.get("/dashboard/profile", requireAuth, showEditProfile);
router.post("/dashboard/profile", requireAuth, submitEditProfile);

// Avatar
// The browser uploads directly to Supabase after obtaining a short-lived
// authorization. Both application endpoints remain authenticated and CSRF-protected.
router.post(
  "/dashboard/avatar/upload-authorization",
  requireAuth,
  csrfCheck,
  createAvatarUploadAuthorization,
);
router.post(
  "/dashboard/avatar",
  requireAuth,
  csrfCheck,
  uploadAvatar,
);
router.post("/dashboard/avatar/delete", requireAuth, removeAvatar);
// Password
router.get("/dashboard/password", requireAuth, showChangePassword);
router.post("/dashboard/password", requireAuth, submitChangePassword);
router.get("/dashboard/export-data", requireAuth, exportMyData);
router.post("/dashboard/delete-account", requireAuth, deleteMyAccount);

export default router;
