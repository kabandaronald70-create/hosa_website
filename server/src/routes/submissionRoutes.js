import { Router } from "express";
import rateLimit from "express-rate-limit";
import { requireAuth } from "../middleware/auth.js";
import {
  showNewStoryForm,
  submitNewStory,
  showNewOpportunityForm,
  submitNewOpportunity,
  showMySubmissions,
} from "../controllers/submissionController.js";
import { env } from "../config/env.js";
import { csrfCheck } from "../middleware/csrf.js";
import {
  uploadEventSubmissionFiles,
  validateEventSubmissionFileSizes,
} from "../middleware/upload.js";
import {
  showNewEventSubmissionForm,
  createMemberEventSubmission,
  showMemberEventSubmission,
  showEditMemberEventSubmission,
  updateMemberEventSubmission,
  submitMemberEventSubmission,
  resubmitMemberEventSubmission,
  uploadMemberEventSubmissionDocuments,
  removeMemberEventSubmissionDocument,
  downloadMemberEventSubmissionDocument,
} from "../controllers/memberEventSubmissionController.js";

const submissionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skip: () => env.isDev,
  handler: (req, res) => {
    res
      .status(429)
      .type("text/plain")
      .send("Too many submissions. Please try again later.");
  },
});

const router = Router();

// All of these live under /dashboard, which is gated by login + membership
// approval in routes/index.js.
router.get("/dashboard/submissions", requireAuth, showMySubmissions);

// Member event submission workflow.
router.get(
  "/dashboard/event-submissions/new",
  requireAuth,
  showNewEventSubmissionForm,
);

router.post(
  "/dashboard/event-submissions",
  requireAuth,
  submissionLimiter,
  uploadEventSubmissionFiles,
  validateEventSubmissionFileSizes,
  csrfCheck,
  createMemberEventSubmission,
);

router.get(
  "/dashboard/event-submissions/:id",
  requireAuth,
  showMemberEventSubmission,
);

router.get(
  "/dashboard/event-submissions/:id/edit",
  requireAuth,
  showEditMemberEventSubmission,
);

router.post(
  "/dashboard/event-submissions/:id",
  requireAuth,
  submissionLimiter,
  uploadEventSubmissionFiles,
  validateEventSubmissionFileSizes,
  csrfCheck,
  updateMemberEventSubmission,
);

router.post(
  "/dashboard/event-submissions/:id/submit",
  requireAuth,
  submissionLimiter,
  csrfCheck,
  submitMemberEventSubmission,
);

router.post(
  "/dashboard/event-submissions/:id/resubmit",
  requireAuth,
  submissionLimiter,
  csrfCheck,
  resubmitMemberEventSubmission,
);

router.post(
  "/dashboard/event-submissions/:id/documents",
  requireAuth,
  submissionLimiter,
  uploadEventSubmissionFiles,
  validateEventSubmissionFileSizes,
  csrfCheck,
  uploadMemberEventSubmissionDocuments,
);

router.post(
  "/dashboard/event-submissions/:id/documents/:documentId/delete",
  requireAuth,
  submissionLimiter,
  csrfCheck,
  removeMemberEventSubmissionDocument,
);

router.get(
  "/dashboard/event-submissions/:id/documents/:documentId/download",
  requireAuth,
  downloadMemberEventSubmissionDocument,
);

router.get("/dashboard/stories/new", requireAuth, showNewStoryForm);
router.post(
  "/dashboard/stories/new",
  requireAuth,
  submissionLimiter,
  submitNewStory,
);

router.get("/dashboard/opportunities/new", requireAuth, showNewOpportunityForm);
router.post(
  "/dashboard/opportunities/new",
  requireAuth,
  submissionLimiter,
  submitNewOpportunity,
);

export default router;
