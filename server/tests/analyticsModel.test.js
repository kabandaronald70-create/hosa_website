import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/config/db.js", () => db);

import {
  getMembershipStats,
  getFinancialStats,
  getProjectStats,
  getRegionalStats,
  getBusinessStats,
  getEngagementStats,
} from "../src/models/analyticsModel.js";

describe("Analytics model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("membership analytics", () => {
    it("returns membership counts using one query", async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ total: 19, approved: 12, pending: 3 }],
      });

      await expect(getMembershipStats()).resolves.toEqual({
        total: 19,
        approved: 12,
        pending: 3,
      });

      expect(db.query).toHaveBeenCalledOnce();
      expect(db.query.mock.calls[0][0]).toContain("membership_approved_at");
      expect(db.query.mock.calls[0][0]).toContain("status = 'active'");
    });
  });

  describe("financial analytics", () => {
    it("returns income, expenses and balance", async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ total_income: "1500000", total_expenses: "450000" }],
      });

      await expect(getFinancialStats()).resolves.toEqual({
        totalIncome: 1500000,
        totalExpenses: 450000,
        netBalance: 1050000,
      });

      expect(db.query).toHaveBeenCalledOnce();
      expect(db.query.mock.calls[0][0]).toContain("contributions");
      expect(db.query.mock.calls[0][0]).toContain("expenses");
      expect(db.query.mock.calls[0][0]).toContain("'verified'");
      expect(db.query.mock.calls[0][0]).toContain("'paid'");
    });
  });

  describe("project analytics", () => {
    it("returns total, active and completed project counts", async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ total: 8, active: 3, completed: 3 }],
      });

      await expect(getProjectStats()).resolves.toEqual({
        total: 8,
        active: 3,
        completed: 3,
      });

      expect(db.query).toHaveBeenCalledOnce();
      expect(db.query.mock.calls[0][0]).toContain("'approved'");
      expect(db.query.mock.calls[0][0]).toContain("'in_progress'");
      expect(db.query.mock.calls[0][0]).toContain("'completed'");
    });
  });

  describe("regional analytics", () => {
    it("returns regional report counts using one query", async () => {
      db.query.mockResolvedValueOnce({
        rows: [
          {
            total_reports: 5,
            pending_reports: 2,
            reviewed_reports: 3,
          },
        ],
      });

      await expect(getRegionalStats()).resolves.toEqual({
        totalReports: 5,
        pendingReports: 2,
        reviewedReports: 3,
      });

      expect(db.query).toHaveBeenCalledOnce();
      expect(db.query.mock.calls[0][0]).toContain("regional_reports");
      expect(db.query.mock.calls[0][0]).toContain("'pending'");
      expect(db.query.mock.calls[0][0]).toContain("'reviewed'");
    });
  });

  describe("business analytics", () => {
    it("returns total and approved business counts", async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ total: 7, approved: 4 }],
      });

      await expect(getBusinessStats()).resolves.toEqual({
        total: 7,
        approved: 4,
      });

      expect(db.query).toHaveBeenCalledOnce();
      expect(db.query.mock.calls[0][0]).toContain("businesses");
      expect(db.query.mock.calls[0][0]).toContain("'approved'");
      expect(db.query.mock.calls[0][0]).not.toContain("'pending'");
    });
  });

  describe("engagement analytics", () => {
    it("returns event, story and opportunity counts", async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ events: 6, stories: 7, opportunities: 5 }],
      });

      await expect(getEngagementStats()).resolves.toEqual({
        events: 6,
        stories: 7,
        opportunities: 5,
      });

      expect(db.query).toHaveBeenCalledOnce();
      expect(db.query.mock.calls[0][0]).toContain("events");
      expect(db.query.mock.calls[0][0]).toContain("stories");
      expect(db.query.mock.calls[0][0]).toContain("opportunities");
      expect(db.query.mock.calls[0][0]).not.toContain("mentorship_requests");
    });
  });
});
