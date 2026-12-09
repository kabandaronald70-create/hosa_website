import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import ejs from "ejs";

vi.mock("../src/models/adminModel.js", () => ({
  listPublicityActivity: vi.fn(),
}));

import { listPublicityActivity } from "../src/models/adminModel.js";

import {
  showPublicityDashboard,
  showPublicityActivity,
} from "../src/controllers/publicityController.js";

const dashboardTemplate = fs.readFileSync(
  new URL("../src/views/admin/publicity-dashboard.ejs", import.meta.url),
  "utf8",
);

describe("Publicity Dashboard Controller", () => {
  let req;
  let res;

  beforeEach(() => {
    req = {
      leadershipAppointments: [],
    };

    res = {
      render: vi.fn(),
    };
  });

  it("renders the Publicity Dashboard with the application layout", async () => {
    await showPublicityDashboard(req, res);

    expect(res.render).toHaveBeenCalledWith(
      "admin/publicity-dashboard",
      expect.objectContaining({
        title: "Publicity Dashboard — HOSA",
        canManagePublicityExpenses: false,
        layout: "layouts/app",
      }),
    );
  });

  it("enables expense requests for the Executive Committee Publicity appointee", async () => {
    req.leadershipAppointments = [
      {
        office_title: "Publicity",
        category: "Executive Committee",
      },
    ];

    await showPublicityDashboard(req, res);

    expect(res.render).toHaveBeenCalledWith(
      "admin/publicity-dashboard",
      expect.objectContaining({
        canManagePublicityExpenses: true,
      }),
    );
  });

  it("does not enable expense requests for the Executive Chairperson", async () => {
    req.leadershipAppointments = [
      {
        office_title: "Chairperson",
        category: "Executive Committee",
      },
    ];

    await showPublicityDashboard(req, res);

    expect(res.render).toHaveBeenCalledWith(
      "admin/publicity-dashboard",
      expect.objectContaining({
        canManagePublicityExpenses: false,
      }),
    );
  });

  it("does not enable expense requests for Super Admin without a Publicity appointment", async () => {
    req.userRoles = ["super_admin"];

    await showPublicityDashboard(req, res);

    expect(res.render).toHaveBeenCalledWith(
      "admin/publicity-dashboard",
      expect.objectContaining({
        canManagePublicityExpenses: false,
      }),
    );
  });

  it("renders the expense requests card only when Publicity expense access is enabled", () => {
    const publicityHtml = ejs.render(dashboardTemplate, {
      canManagePublicityExpenses: true,
    });

    const chairpersonHtml = ejs.render(dashboardTemplate, {
      canManagePublicityExpenses: false,
    });

    expect(publicityHtml).toContain("Expense Requests");
    expect(chairpersonHtml).not.toContain("Expense Requests");
  });

  it("does not grant expense access to a Publicity appointment in another category", async () => {
    req.leadershipAppointments = [
      {
        office_title: "Publicity",
        category: "Secretariat",
      },
    ];

    await showPublicityDashboard(req, res);

    expect(res.render).toHaveBeenCalledWith(
      "admin/publicity-dashboard",
      expect.objectContaining({
        canManagePublicityExpenses: false,
      }),
    );
  });
});

describe("Publicity Activity Controller", () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    vi.clearAllMocks();

    req = { query: {} };
    res = { render: vi.fn() };
    next = vi.fn();

    listPublicityActivity.mockResolvedValue({
      rows: [],
      total: 0,
      page: 1,
      limit: 25,
      pages: 1,
    });
  });

  it("renders the activity log with page 1 by default", async () => {
    await showPublicityActivity(req, res, next);

    expect(listPublicityActivity).toHaveBeenCalledWith({
      page: 1,
      limit: 25,
    });

    expect(res.render).toHaveBeenCalledWith(
      "admin/publicity-activity",
      expect.objectContaining({
        title: "Publicity Activity Log — HOSA",
        activity: expect.objectContaining({
          page: 1,
          limit: 25,
        }),
        layout: "layouts/app",
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("passes a valid requested page to the activity model", async () => {
    req.query.page = "3";

    await showPublicityActivity(req, res, next);

    expect(listPublicityActivity).toHaveBeenCalledWith({
      page: 3,
      limit: 25,
    });
  });

  it.each(["0", "-2", "invalid", "1.5"])(
    "defaults invalid page value %s to page 1",
    async (page) => {
      req.query.page = page;

      await showPublicityActivity(req, res, next);

      expect(listPublicityActivity).toHaveBeenCalledWith({
        page: 1,
        limit: 25,
      });
    },
  );

  it("forwards activity model errors to Express error handling", async () => {
    const error = new Error("Activity query failed");
    listPublicityActivity.mockRejectedValueOnce(error);

    await showPublicityActivity(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });
});
