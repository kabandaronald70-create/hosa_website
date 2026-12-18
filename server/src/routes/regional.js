import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { csrfCheck } from "../middleware/csrf.js";
import { requireOutreachOfficer } from "../middleware/requireOutreachOfficer.js";
import {
  showRegionalDashboard,
  actionDownloadRegionalProjectImage,
  showRegionalProposalForm,
  createRegionalProposalUploadAuthorization,
  actionSubmitRegionalProposal,
  showRegionalReports,
  showNewReportForm,
  createRegionalReportUploadAuthorization,
  actionSubmitReport,
  showEditReportForm,
  actionUpdateReport,
  actionDeleteReport,
  actionDownloadRegionalReportAttachment,
  actionSubmitRegionalExpense,
  showEditRegionalExpenseForm,
  actionUpdateRegionalExpense,
  actionDeleteRegionalExpense,
} from "../controllers/regionalController.js";

const router = Router();


// --- Regional Dashboard ---
router.get(
  "/regional/projects/:id/image",
  requireAuth,
  requireOutreachOfficer,
  actionDownloadRegionalProjectImage,
);

router.get(
  "/regional/dashboard",
  requireAuth,
  requireOutreachOfficer,
  showRegionalDashboard,
);

// --- Regional Expense Requests ---
router.post(
  "/regional/expenses",
  requireAuth,
  requireOutreachOfficer,
  csrfCheck,
  actionSubmitRegionalExpense,
);

router.get(
  "/regional/expenses/:id/edit",
  requireAuth,
  requireOutreachOfficer,
  showEditRegionalExpenseForm,
);

router.post(
  "/regional/expenses/:id/edit",
  requireAuth,
  requireOutreachOfficer,
  csrfCheck,
  actionUpdateRegionalExpense,
);

router.post(
  "/regional/expenses/:id/delete",
  requireAuth,
  requireOutreachOfficer,
  csrfCheck,
  actionDeleteRegionalExpense,
);

// --- Regional Proposals ---
router.get(
  "/regional/proposals/new",
  requireAuth,
  requireOutreachOfficer,
  showRegionalProposalForm,
);

router.post(
  "/regional/proposals/upload-authorization",
  requireAuth,
  requireOutreachOfficer,
  csrfCheck,
  createRegionalProposalUploadAuthorization,
);

router.post(
  "/regional/proposals",
  requireAuth,
  requireOutreachOfficer,
  csrfCheck,
  actionSubmitRegionalProposal,
);

// --- Regional Reports ---
router.get(
  "/regional/reports",
  requireAuth,
  requireOutreachOfficer,
  showRegionalReports,
);

router.get(
  "/regional/reports/new",
  requireAuth,
  requireOutreachOfficer,
  showNewReportForm,
);

router.post(
  "/regional/reports/upload-authorization",
  requireAuth,
  requireOutreachOfficer,
  csrfCheck,
  createRegionalReportUploadAuthorization,
);

router.post(
  "/regional/reports",
  requireAuth,
  requireOutreachOfficer,
  csrfCheck,
  actionSubmitReport,
);

router.get(
  "/regional/reports/:id/attachment",
  requireAuth,
  requireOutreachOfficer,
  actionDownloadRegionalReportAttachment,
);

// --- Edit and Delete Reports ---
router.get(
  "/regional/reports/:id/edit",
  requireAuth,
  requireOutreachOfficer,
  showEditReportForm,
);

router.post(
  "/regional/reports/:id/edit",
  requireAuth,
  requireOutreachOfficer,
  actionUpdateReport,
);

router.post(
  "/regional/reports/:id/delete",
  requireAuth,
  requireOutreachOfficer,
  actionDeleteReport,
);

export default router;
