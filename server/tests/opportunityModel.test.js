import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/config/db.js", () => db);

import {
  listActiveOpportunityCategories,
  getActiveOpportunityCategoryByName,
  listApprovedOpportunities,
  createPendingOpportunity,
} from "../src/models/opportunityModel.js";

describe("Opportunity model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("category lookup", () => {
    it("lists only active categories in alphabetical order", async () => {
      const categories = [
        { id: 1, name: "Internships" },
        { id: 2, name: "Jobs" },
      ];
      db.query.mockResolvedValueOnce({ rows: categories });

      await expect(listActiveOpportunityCategories()).resolves.toEqual(
        categories,
      );

      expect(db.query).toHaveBeenCalledOnce();
      expect(db.query.mock.calls[0][0]).toContain("WHERE active = TRUE");
      expect(db.query.mock.calls[0][0]).toContain("ORDER BY name ASC");
    });

    it("finds an active category without case sensitivity", async () => {
      const category = { id: 3, name: "Jobs" };
      db.query.mockResolvedValueOnce({ rows: [category] });

      await expect(
        getActiveOpportunityCategoryByName("jobs"),
      ).resolves.toEqual(category);

      expect(db.query).toHaveBeenCalledOnce();
      expect(db.query.mock.calls[0][0]).toContain("LOWER(name) = LOWER($1)");
      expect(db.query.mock.calls[0][1]).toEqual(["jobs"]);
    });

    it("returns null when the category does not exist", async () => {
      db.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        getActiveOpportunityCategoryByName("Unavailable"),
      ).resolves.toBeNull();
    });
  });

  describe("listApprovedOpportunities", () => {
    it("filters by category and keyword and applies pagination", async () => {
      const opportunities = [
        { id: "job-1", title: "Graduate Developer", category: "Jobs" },
      ];

      db.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ total: 31 }] })
        .mockResolvedValueOnce({ rows: opportunities });

      const result = await listApprovedOpportunities({
        category: "Jobs",
        search: "developer",
        page: 2,
        limit: 10,
      });

      expect(result).toEqual({
        rows: opportunities,
        total: 31,
        page: 2,
        limit: 10,
      });

      expect(db.query).toHaveBeenCalledTimes(3);

      const expiryCall = db.query.mock.calls[0][0];
      expect(expiryCall).toContain("UPDATE opportunities");
      expect(expiryCall).toContain("status = 'closed'");

      const countCall = db.query.mock.calls[1];
      expect(countCall[0]).toContain("o.status = 'approved'");
      expect(countCall[0]).toContain("oc.name = $1");
      expect(countCall[0]).toContain("o.title ILIKE $2");
      expect(countCall[0]).toContain("o.description ILIKE $2");
      expect(countCall[1]).toEqual(["Jobs", "%developer%"]);

      const resultsCall = db.query.mock.calls[2];
      expect(resultsCall[0]).toContain("LEFT JOIN opportunity_categories");
      expect(resultsCall[0]).toContain("LIMIT $3 OFFSET $4");
      expect(resultsCall[0]).toContain("ORDER BY o.deadline DESC NULLS LAST");
      expect(resultsCall[1]).toEqual(["Jobs", "%developer%", 10, 10]);
    });

    it("uses default pagination and returns approved opportunities without optional filters", async () => {
      const opportunities = [{ id: "job-2", title: "Data Analyst" }];

      db.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ total: 1 }] })
        .mockResolvedValueOnce({ rows: opportunities });

      const result = await listApprovedOpportunities();

      expect(result).toEqual({
        rows: opportunities,
        total: 1,
        page: 1,
        limit: 24,
      });

      expect(db.query.mock.calls[1][1]).toEqual([]);
      expect(db.query.mock.calls[1][0]).toContain("o.status = 'approved'");
      expect(db.query.mock.calls[2][1]).toEqual([24, 0]);
      expect(db.query.mock.calls[2][0]).toContain("LIMIT $1 OFFSET $2");
    });
  });

  describe("createPendingOpportunity", () => {
    it("persists the selected category ID and creates a pending opportunity", async () => {
      const opportunity = {
        id: "opportunity-1",
        slug: "graduate-developer",
        title: "Graduate Developer",
        status: "pending",
      };

      db.query.mockResolvedValueOnce({ rows: [opportunity] });

      const result = await createPendingOpportunity({
        slug: "graduate-developer",
        title: "Graduate Developer",
        typeLabel: "Job",
        categoryId: 3,
        employer: "Highway Technologies",
        location: "Kampala",
        description: "A graduate opportunity for a software developer.",
        applicationUrl: "https://example.com/apply",
        deadline: "2027-01-31",
        authorUserId: "user-1",
      });

      expect(result).toEqual(opportunity);

      const [sql, values] = db.query.mock.calls[0];

      expect(sql).toContain("type_label, category_id");
      expect(sql).toContain("'pending'");
      expect(values).toEqual([
        "graduate-developer",
        "Graduate Developer",
        "A graduate opportunity for a software developer.",
        "Highway Technologies",
        "Kampala",
        "Job",
        3,
        "https://example.com/apply",
        "2027-01-31",
        "user-1",
      ]);
    });
  });
});