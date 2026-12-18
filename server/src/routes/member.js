import { Router } from "express";
import {
  showDashboard,
  showFinancialStatus,
  showPendingApproval,
  showPublicExpenseList,
  showCompletedExpenseList,
  showPublicExpenseDetail,
} from "../controllers/memberController.js";
import {
  showReportForm,
  submitReport,
} from "../controllers/reportController.js";
import {
  showMyBusinesses,
  actionCreateBusiness,
  showEditBusinessForm,
  actionUpdateBusiness,
  createBusinessLogoUploadAuthorization,
  createBusinessEditLogoUploadAuthorization,
} from "../controllers/businessController.js";
import { requireAuth } from "../middleware/auth.js";
import { csrfCheck } from "../middleware/csrf.js";
import {
  showMyNetworkRequests,
  actionCreateRequest,
  actionCloseRequest,
} from "../controllers/networkController.js";
import {
  showMyContributions,
  showMyContributionProof,
  createContributionProofUploadAuthorization,
  actionSubmitContribution,
} from "../controllers/financeController.js";

import {
  showMyAttendanceEvents,
  showMyEventAttendance,
  actionMarkMyEventAttendance,
} from "../controllers/eventAttendanceController.js";

const router = Router();

// Dashboard access is gated by login + membership approval.
router.get("/dashboard", requireAuth, showDashboard);
router.get("/dashboard/financial-status", requireAuth, showFinancialStatus);
router.get("/dashboard/expenses", requireAuth, showPublicExpenseList);
router.get("/dashboard/expenses/completed", requireAuth, showCompletedExpenseList);
router.get("/dashboard/expenses/:id", requireAuth, showPublicExpenseDetail);

router.get("/dashboard/my-events", requireAuth, showMyAttendanceEvents);
router.get(
  "/dashboard/my-events/:eventId/attendance",
  requireAuth,
  showMyEventAttendance,
);
router.post(
  "/dashboard/my-events/:eventId/attendance",
  requireAuth,
  csrfCheck,
  actionMarkMyEventAttendance,
);

// Pending approval page
router.get("/pending-approval", requireAuth, showPendingApproval);

// Report flow
router.get("/report", requireAuth, showReportForm);
router.post("/report", requireAuth, submitReport);

// Business Directory (Member Dashboard)
router.get("/dashboard/businesses", requireAuth, showMyBusinesses);
router.post(
  "/dashboard/businesses/upload-authorization",
  requireAuth,
  csrfCheck,
  createBusinessLogoUploadAuthorization,
);
router.post(
  "/dashboard/businesses",
  requireAuth,
  csrfCheck,
  actionCreateBusiness,
);

// Edit Business Routes
router.get("/dashboard/businesses/:id/edit", requireAuth, showEditBusinessForm);
router.post(
  "/dashboard/businesses/:id/logo-upload-authorization",
  requireAuth,
  csrfCheck,
  createBusinessEditLogoUploadAuthorization,
);
router.post(
  "/dashboard/businesses/:id/edit",
  requireAuth,
  csrfCheck,
  actionUpdateBusiness,
);
router.get("/dashboard/business-network", requireAuth, showMyNetworkRequests);
router.post("/dashboard/business-network", requireAuth, actionCreateRequest);
router.post(
  "/dashboard/business-network/:id/close",
  requireAuth,
  actionCloseRequest,
);

// Contributions
router.get("/dashboard/contributions", requireAuth, showMyContributions);

router.post(
  "/dashboard/contributions/upload-authorization",
  requireAuth,
  csrfCheck,
  createContributionProofUploadAuthorization,
);

router.post(
  "/dashboard/contributions",
  requireAuth,
  csrfCheck,
  actionSubmitContribution,
);
router.get(
  "/dashboard/contributions/:id/proof",
  requireAuth,
  showMyContributionProof,
);

export default router;
