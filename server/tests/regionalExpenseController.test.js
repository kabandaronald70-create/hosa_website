import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  listRegionalOfficerProjects: vi.fn(),

  createExpense: vi.fn(),
  listExpensesSubmittedByUser: vi.fn(),
  listExpenseApprovalHistoryForUser: vi.fn(),
  listExpenseApprovalHistoriesForUser: vi.fn(),
  updateRegionalExpenseRequest: vi.fn(),
  deleteRegionalExpenseRequest: vi.fn(),

  auditLog: vi.fn(),
  notifyExpenseApprovalRequired: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: mocks.query,
}));

vi.mock("../src/models/projectModel.js", () => ({
  createProject: vi.fn(),
  listRegionalOfficerProjects: mocks.listRegionalOfficerProjects,
}));

vi.mock("../src/services/projectFileService.js", () => ({
  uploadProjectImage: vi.fn(),
}));

vi.mock("../src/services/auditService.js", () => ({
  auditLog: mocks.auditLog,
}));

vi.mock("../src/services/notificationsService.js", () => ({
  notifyProjectProposalSubmitted: vi.fn(),
  notifyExpenseApprovalRequired: mocks.notifyExpenseApprovalRequired,
}));

vi.mock("../src/models/financeModel.js", () => ({
  createExpense: mocks.createExpense,
  listExpensesSubmittedByUser: mocks.listExpensesSubmittedByUser,
  listExpenseApprovalHistoryForUser: mocks.listExpenseApprovalHistoryForUser,
  listExpenseApprovalHistoriesForUser: mocks.listExpenseApprovalHistoriesForUser,
  updateRegionalExpenseRequest: mocks.updateRegionalExpenseRequest,
  deleteRegionalExpenseRequest: mocks.deleteRegionalExpenseRequest,
}));

vi.mock("../src/services/regionalReportFileService.js", () => ({
  uploadRegionalReportFile: vi.fn(),
  cleanupRegionalReportFile: vi.fn(),
  createRegionalReportSignedUrl: vi.fn(),
}));

vi.mock("../src/models/regionalModel.js", () => ({
  createRegionalReport: vi.fn(),
  listRegionalReports: vi.fn(),
  updateRegionalReport: vi.fn(),
  deleteRegionalReport: vi.fn(),
}));

import {
  showRegionalDashboard,
  actionSubmitRegionalExpense,
  showEditRegionalExpenseForm,
  actionUpdateRegionalExpense,
  actionDeleteRegionalExpense,
} from "../src/controllers/regionalController.js";

const expense = {
  id: "expense-123",
  title: "Community Outreach",
  amount: "150000",
  category: "Events",
  description: "Regional community activity.",
  status: "pending",
  approval_stage: "projects_manager",
  submitted_role: "regional_outreach_officer",
};

function createMocks({
  userId = "officer-123",
  params = { id: expense.id },
  body = {},
} = {}) {
  const req = {
    user: {
      id: userId,
      email: "officer@example.com",
    },
    ip: "127.0.0.1",
    get: vi.fn().mockReturnValue("Test browser"),
    params,
    body: {
      title: expense.title,
      amount: expense.amount,
      category: expense.category,
      description: expense.description,
      ...body,
    },
    flash: vi.fn(),
  };

  const res = {
    render: vi.fn(),
    redirect: vi.fn(),
  };

  const next = vi.fn();

  return { req, res, next };
}

describe("Regional Expense Controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.createExpense.mockResolvedValue(expense);
    mocks.listExpensesSubmittedByUser.mockResolvedValue([expense]);
    mocks.listRegionalOfficerProjects.mockResolvedValue([]);
    mocks.listExpenseApprovalHistoriesForUser.mockResolvedValue([]);
    mocks.listExpenseApprovalHistoryForUser.mockResolvedValue([]);

    mocks.updateRegionalExpenseRequest.mockResolvedValue({
      ...expense,
      title: "Updated Community Outreach",
    });

    mocks.deleteRegionalExpenseRequest.mockResolvedValue(expense);

    mocks.notifyExpenseApprovalRequired.mockResolvedValue(undefined);
    mocks.auditLog.mockResolvedValue(undefined);
  });

  describe("Regional dashboard", () => {
    it("loads approval histories in one batch and groups them by expense", async () => {
      const firstExpense = { ...expense, id: "expense-1" };
      const secondExpense = { ...expense, id: "expense-2" };
      const thirdExpense = { ...expense, id: "expense-3" };

      const histories = [
        { id: "history-1", expense_id: "expense-1", action: "submitted" },
        { id: "history-2", expense_id: "expense-1", action: "approved" },
        { id: "history-3", expense_id: "expense-2", action: "submitted" },
      ];

      mocks.query.mockResolvedValueOnce({
        rows: [{ office_title: "Outreach Officer (Eastern)" }],
      });
      mocks.listRegionalOfficerProjects.mockResolvedValue([]);
      mocks.listExpensesSubmittedByUser.mockResolvedValue([
        firstExpense,
        secondExpense,
        thirdExpense,
      ]);
      mocks.listExpenseApprovalHistoriesForUser.mockResolvedValue(histories);

      const { req, res, next } = createMocks();

      await showRegionalDashboard(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(mocks.listExpenseApprovalHistoriesForUser).toHaveBeenCalledTimes(1);
      expect(mocks.listExpenseApprovalHistoriesForUser).toHaveBeenCalledWith({
        expenseIds: ["expense-1", "expense-2", "expense-3"],
        requestedBy: "officer-123",
      });

      const [view, data] = res.render.mock.calls[0];

      expect(view).toBe("regional/dashboard");
      expect(data.expenses).toEqual([
        { ...firstExpense, approvalHistory: histories.slice(0, 2) },
        { ...secondExpense, approvalHistory: histories.slice(2, 3) },
        { ...thirdExpense, approvalHistory: [] },
      ]);
      expect(data.region).toBe("Eastern");
      expect(data.projects).toEqual([]);
    });

    it("skips the batch history query when there are no submitted expenses", async () => {
      mocks.query.mockResolvedValueOnce({
        rows: [{ office_title: "Outreach Officer (Central)" }],
      });
      mocks.listRegionalOfficerProjects.mockResolvedValue([]);
      mocks.listExpensesSubmittedByUser.mockResolvedValue([]);

      const { req, res, next } = createMocks();

      await showRegionalDashboard(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(mocks.listExpenseApprovalHistoriesForUser).not.toHaveBeenCalled();

      const [view, data] = res.render.mock.calls[0];

      expect(view).toBe("regional/dashboard");
      expect(data.region).toBe("Central");
      expect(data.expenses).toEqual([]);
    });
  });
  describe("Expense submission", () => {
    it("submits an expense using the server-controlled Regional Outreach role", async () => {
      const { req, res, next } = createMocks({
        body: {
          actorRole: "treasurer",
          submittedOffice: "Finance",
          submitted_role: "treasurer",
        },
      });

      await actionSubmitRegionalExpense(req, res, next);

      expect(mocks.createExpense).toHaveBeenCalledWith(
        expect.objectContaining({
          title: expense.title,
          amount: expense.amount,
          category: expense.category,
          description: expense.description,
          requestedBy: "officer-123",
          actorRole: "regional_outreach_officer",
          submittedOffice: "Regional Outreach",
        }),
      );

      expect(mocks.notifyExpenseApprovalRequired).toHaveBeenCalledWith({
        expense,
        stage: "projects_manager",
      });

      expect(mocks.auditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "finance.expense_submitted",
          targetType: "expense",
          targetId: expense.id,
          metadata: expect.objectContaining({
            submittedRole: "regional_outreach_officer",
            submittedOffice: "Regional Outreach",
            approvalStage: "projects_manager",
          }),
        }),
      );

      expect(req.flash).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("submitted successfully"),
      );

      expect(res.redirect).toHaveBeenCalledWith("/regional/dashboard");
      expect(next).not.toHaveBeenCalled();
    });

    it("passes submission errors to Express", async () => {
      const { req, res, next } = createMocks();
      const error = new Error("Database unavailable");

      mocks.createExpense.mockRejectedValue(error);

      await actionSubmitRegionalExpense(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(res.redirect).not.toHaveBeenCalled();
      expect(mocks.auditLog).not.toHaveBeenCalled();
    });
  });

  describe("Expense editing", () => {
    it("loads the officer's own eligible expense for editing", async () => {
      const { req, res, next } = createMocks();

      await showEditRegionalExpenseForm(req, res, next);

      expect(mocks.listExpensesSubmittedByUser).toHaveBeenCalledWith({
        requestedBy: "officer-123",
        limit: 100,
      });

      expect(res.render).toHaveBeenCalledWith(
        "regional/expense-edit",
        expect.objectContaining({
          title: "Edit Expense Request",
          expense,
          layout: "layouts/app",
        }),
      );

      expect(next).not.toHaveBeenCalled();
    });

    it("refuses to load an expense that is not in the initial review stage", async () => {
      const { req, res, next } = createMocks();

      mocks.listExpensesSubmittedByUser.mockResolvedValue([
        {
          ...expense,
          approval_stage: "treasurer",
        },
      ]);

      await showEditRegionalExpenseForm(req, res, next);

      expect(res.render).not.toHaveBeenCalled();

      expect(req.flash).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("cannot be edited"),
      );

      expect(res.redirect).toHaveBeenCalledWith("/regional/dashboard");
      expect(next).not.toHaveBeenCalled();
    });

    it("updates an eligible expense and records an audit event", async () => {
      const { req, res, next } = createMocks();

      await actionUpdateRegionalExpense(req, res, next);

      expect(mocks.updateRegionalExpenseRequest).toHaveBeenCalledWith(
        expense.id,
        "officer-123",
        expect.objectContaining({
          title: expense.title,
          amount: expense.amount,
          category: expense.category,
          description: expense.description,
        }),
      );

      expect(mocks.auditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "finance.regional_expense_updated",
          targetType: "expense",
          targetId: expense.id,
        }),
      );

      expect(req.flash).toHaveBeenCalledWith(
        "success",
        "Expense request updated successfully.",
      );

      expect(res.redirect).toHaveBeenCalledWith("/regional/dashboard");
      expect(next).not.toHaveBeenCalled();
    });

    it("refuses an update when the model reports that the request is no longer eligible", async () => {
      const { req, res, next } = createMocks();

      mocks.updateRegionalExpenseRequest.mockResolvedValue(null);

      await actionUpdateRegionalExpense(req, res, next);

      expect(mocks.auditLog).not.toHaveBeenCalled();

      expect(req.flash).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("cannot be edited"),
      );

      expect(res.redirect).toHaveBeenCalledWith("/regional/dashboard");
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe("Expense deletion", () => {
    it("deletes an eligible expense with atomic audit metadata", async () => {
      const { req, res, next } = createMocks();

      await actionDeleteRegionalExpense(req, res, next);

      expect(mocks.deleteRegionalExpenseRequest).toHaveBeenCalledWith(
        expense.id,
        "officer-123",
        {
          actorEmail: "officer@example.com",
          ipAddress: "127.0.0.1",
          userAgent: "Test browser",
        },
      );

      // The model now inserts the audit event inside the deletion transaction.
      expect(mocks.auditLog).not.toHaveBeenCalled();

      expect(req.flash).toHaveBeenCalledWith(
        "success",
        "Expense request deleted successfully.",
      );

      expect(res.redirect).toHaveBeenCalledWith("/regional/dashboard");
      expect(next).not.toHaveBeenCalled();
    });

    it("refuses deletion when the request is no longer eligible", async () => {
      const { req, res, next } = createMocks();

      mocks.deleteRegionalExpenseRequest.mockResolvedValue(null);

      await actionDeleteRegionalExpense(req, res, next);

      expect(mocks.auditLog).not.toHaveBeenCalled();

      expect(req.flash).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("cannot be deleted"),
      );

      expect(res.redirect).toHaveBeenCalledWith("/regional/dashboard");
      expect(next).not.toHaveBeenCalled();
    });

    it("passes deletion errors to Express", async () => {
      const { req, res, next } = createMocks();
      const error = new Error("Database unavailable");

      mocks.deleteRegionalExpenseRequest.mockRejectedValue(error);

      await actionDeleteRegionalExpense(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(res.redirect).not.toHaveBeenCalled();
      expect(mocks.auditLog).not.toHaveBeenCalled();
    });
  });
});
