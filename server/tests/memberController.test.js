import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  getProfileByUserId: vi.fn(),
  profileCompletion: vi.fn(),
  listMyUpcomingRsvps: vi.fn(),
  listMyRequests: vi.fn(),
  listOnlineMembers: vi.fn(),
  getFinancialSummary: vi.fn(),
  getPublicExpenseDetailsById: vi.fn(),
  listPublicExpenseSummaries: vi.fn(),
  listPublicCompletedExpenseSummaries: vi.fn(),
  listMySavedEnriched: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: mocks.query,
}));

vi.mock("../src/models/profileModel.js", () => ({
  getProfileByUserId: mocks.getProfileByUserId,
  profileCompletion: mocks.profileCompletion,
}));

vi.mock("../src/models/rsvpModel.js", () => ({
  listMyUpcomingRsvps: mocks.listMyUpcomingRsvps,
}));

vi.mock("../src/models/mentorshipModel.js", () => ({
  listMyRequests: mocks.listMyRequests,
}));

vi.mock("../src/models/directoryModel.js", () => ({
  listOnlineMembers: mocks.listOnlineMembers,
}));

vi.mock("../src/models/financeModel.js", () => ({
  getFinancialSummary: mocks.getFinancialSummary,
  getPublicExpenseDetailsById: mocks.getPublicExpenseDetailsById,
  listPublicExpenseSummaries: mocks.listPublicExpenseSummaries,
  listPublicCompletedExpenseSummaries:
    mocks.listPublicCompletedExpenseSummaries,
}));

vi.mock("../src/models/savedItemModel.js", () => ({
  listMySavedEnriched: mocks.listMySavedEnriched,
}));

import {
  showDashboard,
  showFinancialStatus,
  showPublicExpenseDetail,
  showPublicExpenseList,
  showCompletedExpenseList,
} from "../src/controllers/memberController.js";

describe("Member dashboard", () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      user: { id: "member-id" },
    };

    res = {
      render: vi.fn(),
    };

    next = vi.fn();

    mocks.getProfileByUserId.mockResolvedValue({
      first_name: "Test",
      last_name: "Member",
    });

    mocks.profileCompletion.mockReturnValue(80);

    mocks.listMyUpcomingRsvps.mockResolvedValue([]);

    mocks.listMyRequests.mockResolvedValue({
      received: [],
      sent: [],
    });
    mocks.listOnlineMembers.mockResolvedValue([]);

    mocks.getFinancialSummary.mockResolvedValue({
      totalIncome: 500000,
      totalExpenses: 100000,
      netBalance: 400000,
      approvedUnpaidCommitments: 50000,
      pendingIncome: 25000,
    });

    mocks.listPublicExpenseSummaries.mockResolvedValue([
      {
        id: "active-expense-id",
        title: "School outreach transport",
        status: "pending",
      },
    ]);

    mocks.listMySavedEnriched.mockResolvedValue({
      events: [],
      stories: [],
      opportunities: [],
    });
    mocks.listPublicCompletedExpenseSummaries.mockResolvedValue([
      {
        id: "completed-expense-id",
        title: "School materials",
        status: "paid",
        approval_stage: "completed",
      },
    ]);
  });

  it("does not load expense lists on the dashboard", async () => {
    const onlineMembers = [
      { user_id: "member-2", full_name: "Online Member", avatar_path: null },
    ];
    mocks.listOnlineMembers.mockResolvedValue(onlineMembers);

    await showDashboard(req, res, next);

    expect(mocks.listOnlineMembers).toHaveBeenCalledWith("member-id");
    expect(mocks.listPublicExpenseSummaries).not.toHaveBeenCalled();
    expect(mocks.listPublicCompletedExpenseSummaries).not.toHaveBeenCalled();

    const [view, data] = res.render.mock.calls[0];
    expect(view).toBe("dashboard");
    expect(data).toEqual(expect.objectContaining({
      onlineMembers,
      layout: "layouts/app",
    }));
    expect(data).not.toHaveProperty("publicExpenses");
    expect(data).not.toHaveProperty("completedExpenses");
    expect(next).not.toHaveBeenCalled();
  });

  it("preserves the existing dashboard data", async () => {
    await showDashboard(req, res, next);

    expect(res.render).toHaveBeenCalledWith(
      "dashboard",
      expect.objectContaining({
        completion: 80,
        rsvps: [],
        activeMentorship: 0,
      }),
    );
  });

  it("forwards errors when loading dashboard data fails", async () => {
    const error = new Error("Unable to load online members");
    mocks.listOnlineMembers.mockRejectedValue(error);

    await showDashboard(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });

  it("renders the active public expense list", async () => {
    const expenses = [
      { id: "active-expense-id", title: "School outreach transport", status: "pending" },
    ];
    mocks.listPublicExpenseSummaries.mockResolvedValue(expenses);

    await showPublicExpenseList(req, res, next);

    expect(mocks.listPublicExpenseSummaries).toHaveBeenCalledWith({ limit: 100 });
    expect(res.render).toHaveBeenCalledWith(
      "member/expense-list",
      expect.objectContaining({
        title: "Active Expense Requests — HOSA",
        heading: "Active Expense Requests",
        expenses,
        completed: false,
        layout: "layouts/app",
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("forwards errors when loading the active public expense list fails", async () => {
    const error = new Error("Unable to load active expenses");
    mocks.listPublicExpenseSummaries.mockRejectedValue(error);

    await showPublicExpenseList(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });

  it("renders the completed public expense list", async () => {
    const expenses = [
      { id: "completed-expense-id", title: "School materials", status: "paid" },
    ];
    mocks.listPublicCompletedExpenseSummaries.mockResolvedValue(expenses);

    await showCompletedExpenseList(req, res, next);

    expect(mocks.listPublicCompletedExpenseSummaries).toHaveBeenCalledWith({
      limit: 100,
    });
    expect(res.render).toHaveBeenCalledWith(
      "member/expense-list",
      expect.objectContaining({
        title: "Completed Expense Requests — HOSA",
        heading: "Completed Expense Requests",
        expenses,
        completed: true,
        layout: "layouts/app",
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("forwards errors when loading the completed public expense list fails", async () => {
    const error = new Error("Unable to load completed expenses");
    mocks.listPublicCompletedExpenseSummaries.mockRejectedValue(error);

    await showCompletedExpenseList(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });
  it("renders the financial details using the current summary", async () => {
    await showFinancialStatus(req, res, next);

    expect(res.render).toHaveBeenCalledWith(
      "member/financial-status",
      expect.objectContaining({
        finance: expect.objectContaining({
          totalIncome: 500000,
          approvedUnpaidCommitments: 50000,
        }),
        layout: "layouts/app",
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("renders a public expense detail for a signed-in member", async () => {
    const expense = {
      id: "expense-id",
      title: "School outreach transport",
      status: "pending",
    };
    req.params = { id: "expense-id" };
    mocks.getPublicExpenseDetailsById.mockResolvedValue(expense);

    await showPublicExpenseDetail(req, res, next);

    expect(mocks.getPublicExpenseDetailsById).toHaveBeenCalledWith("expense-id");
    expect(res.render).toHaveBeenCalledWith(
      "member/expense-detail",
      expect.objectContaining({
        expense,
        layout: "layouts/app",
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });
});