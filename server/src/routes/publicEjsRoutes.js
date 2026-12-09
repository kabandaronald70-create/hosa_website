import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { requireApproved } from "../middleware/requireApproved.js";
import {
  downloadPublishedEventSupportingDocument,
} from "../controllers/eventSubmissionDocumentController.js";
import {
  showDirectory,
  showMemberDetail,
  showEvents,
  showEventDetail,
  showStories,
  showStoryDetail,
  showJobs,
} from "../controllers/publicEjsController.js";

const router = Router();

router.get("/directory", showDirectory);
router.get("/directory/:id", showMemberDetail);
router.get("/events", showEvents);
router.get(
  "/events/:slug/documents/:documentId/download",
  requireAuth,
  requireApproved,
  downloadPublishedEventSupportingDocument,
);
router.get("/events/:slug", showEventDetail);
router.get("/stories", showStories);
router.get("/stories/:slug", showStoryDetail);
router.get("/jobs", showJobs);

export default router;
