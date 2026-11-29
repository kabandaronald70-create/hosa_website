import { Router } from "express";
import styleguideRoutes from "./styleguide.js";
import authRoutes from "./auth.js";
import profileRoutes from "./profile.js";
import submissionRoutes from "./submissionRoutes.js";
import interactiveRoutes from "./interactiveRoutes.js";
import notificationRoutes from "./notificationRoutes.js";
import memberRoutes from "./member.js";
import apiPublicRoutes from "./apiPublic.js";
import adminRoutes from "./admin.js";
import publicEjsRoutes from "./publicEjsRoutes.js";
import publicRoutes from "./publicRoutes.js";
import superAdminRoutes from "./superAdminRoutes.js";
import { requireAuth } from "../middleware/auth.js";
import { requireApproved } from "../middleware/requireApproved.js";
import regionalRoutes from "./regional.js";
import messagesRoutes from "./messages.js";
import { serveAvatar } from "../controllers/profileController.js";

const router = Router();

router.use(apiPublicRoutes);
router.use(styleguideRoutes);
router.use(authRoutes);

// Public avatar serving.
// The controller enforces public profile eligibility.
router.get("/dashboard/avatar/me", requireAuth, serveAvatar);
router.get("/dashboard/avatar/:userId", serveAvatar);

// Every other member dashboard page requires login + membership approval.
// Unapproved members are redirected to the pending-approval page.
router.use("/dashboard", requireAuth, requireApproved);

router.use("/messages", requireAuth, requireApproved, messagesRoutes);

router.use(profileRoutes);
router.use(submissionRoutes);
router.use(interactiveRoutes);
router.use(notificationRoutes);
router.use(memberRoutes);
router.use(publicEjsRoutes);
router.use(publicRoutes);
router.use(adminRoutes);
router.use(superAdminRoutes);
router.use(regionalRoutes);

export default router;
