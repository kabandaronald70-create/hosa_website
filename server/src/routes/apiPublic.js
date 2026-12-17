import {
  getMemberInteractions,
  postMemberLike,
  deleteMemberLike,
  postMemberFollow,
  deleteMemberFollow,
} from "../controllers/memberInteractionController.js";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { PostgresRateLimitStore } from "../middleware/postgresRateLimitStore.js";
import { requireAuth } from "../middleware/auth.js";
import { requireApprovedApi } from "../middleware/requireApproved.js";
import {
  getDirectory,
  getDirectoryMember,
  getEvents,
  getEvent,
  getStories,
  getOpportunities,
} from "../controllers/apiPublicController.js";
import {
  getMe,
  getMySaved,
  getMyRsvps,
} from "../controllers/apiMeController.js";
import {
  postSaved,
  deleteSaved,
  postRsvp,
  deleteRsvpAction,
} from "../controllers/apiActionController.js";

const router = Router();

const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  limit: 100,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  store: new PostgresRateLimitStore("public-api"),
  handler: (req, res) => {
    res
      .status(429)
      .json({ error: "Too many requests. Please try again later." });
  },
});

router.use("/api", apiLimiter);
const memberInteractionLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  store: new PostgresRateLimitStore("member-interaction"),
  handler: (req, res) => {
    res.status(429).json({
      error: "Too many member interactions. Please try again later.",
    });
  },
});

router.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    service: "hosa-api",
    timestamp: new Date().toISOString(),
  });
});

// Public reads
router.get("/api/directory", getDirectory);
router.get("/api/directory/:id", getDirectoryMember);
router.get("/api/events", getEvents);
router.get("/api/events/:slug", getEvent);
router.get("/api/stories", getStories);
router.get("/api/opportunities", getOpportunities);

// Member interaction reads and actions
router.get(
  "/api/members/:id/interactions",
  getMemberInteractions,
);

router.post(
  "/api/members/:id/like",
  requireAuth,
  memberInteractionLimiter,
  postMemberLike,
);

router.delete(
  "/api/members/:id/like",
  requireAuth,
  memberInteractionLimiter,
  deleteMemberLike,
);

router.post(
  "/api/members/:id/follow",
  requireAuth,
  memberInteractionLimiter,
  postMemberFollow,
);

router.delete(
  "/api/members/:id/follow",
  requireAuth,
  memberInteractionLimiter,
  deleteMemberFollow,
);
// Current user (works for guests too)
router.get("/api/me", getMe);

// Authenticated interactions
router.get("/api/me/saved", requireAuth, getMySaved);
router.get("/api/me/rsvps", requireAuth, getMyRsvps);
router.post("/api/saved", requireAuth, postSaved);
router.delete("/api/saved/:id", requireAuth, deleteSaved);
router.post("/api/rsvp/:slug", requireAuth, requireApprovedApi, postRsvp);
router.delete("/api/rsvp/:slug", requireAuth, requireApprovedApi, deleteRsvpAction);

export default router;
