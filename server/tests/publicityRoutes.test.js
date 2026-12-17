import { describe, expect, it } from "vitest";
import fs from "node:fs";
import router from "../src/routes/admin.js";

const publicityManagementTemplates = [
  { file: "announcements.ejs", label: "← Back" },
  { file: "campaigns.ejs", label: "← Back" },
  { file: "events-list.ejs", label: "← Back" },
  { file: "event-detail.ejs", label: "← Back" },
  { file: "event-edit.ejs", label: "← Back" },
  { file: "publicity-expenses.ejs", label: "Back" },
];

const protectedRoutes = [
  {
    method: "get",
    path: "/admin/publicity",
    handler: "showPublicityDashboard",
  },
  {
    method: "get",
    path: "/admin/publicity/activity",
    handler: "showPublicityActivity",
  },
  {
    method: "get",
    path: "/admin/events",
    handler: "showEventsList",
  },
  {
    method: "get",
    path: "/admin/events/new",
    handler: "showNewEventForm",
  },
  {
    method: "post",
    path: "/admin/events/new",
    handler: "actionCreateEvent",
  },
  {
    method: "get",
    path: "/admin/events/:id",
    handler: "showEventDetail",
  },
  {
    method: "get",
    path: "/admin/events/:id/edit",
    handler: "showEditEventForm",
  },
  {
    method: "post",
    path: "/admin/events/:id/update",
    handler: "actionUpdateEvent",
  },
  {
    method: "post",
    path: "/admin/events/:id/status",
    handler: "actionSetEventStatus",
  },
  {
    method: "get",
    path: "/admin/announcements",
    handler: "showAdminAnnouncements",
  },
  {
    method: "post",
    path: "/admin/announcements",
    handler: "submitAnnouncement",
  },
  {
    method: "post",
    path: "/admin/announcements/:id/delete",
    handler: "removeAnnouncement",
  },
  {
    method: "get",
    path: "/admin/campaigns",
    handler: "showAdminCampaigns",
  },
  {
    method: "post",
    path: "/admin/campaigns",
    handler: "actionCreateCampaign",
  },
  {
    method: "post",
    path: "/admin/campaigns/toggle-business",
    handler: "actionToggleCampaignBusiness",
  },
  {
    method: "post",
    path: "/admin/campaigns/:id/update",
    handler: "actionUpdateCampaign",
  },
  {
    method: "post",
    path: "/admin/campaigns/:id/delete",
    handler: "actionDeleteCampaign",
  },
];

function findRoute(method, path) {
  return router.stack.find(
    (layer) => layer.route?.path === path && layer.route.methods[method],
  );
}

describe("Admin overview route", () => {
  it("registers the admin overview with the existing role protection", () => {
    const layer = findRoute("get", "/admin");

    expect(layer).toBeDefined();

    const names = layer.route.stack.map((middleware) => middleware.name);

    expect(names.at(-1)).toBe("showAdminOverview");
  });
});

describe("Publicity management routes", () => {
  it("places the expense request back button to the left of its heading", () => {
    const source = fs.readFileSync(
      new URL("../src/views/admin/publicity-expenses.ejs", import.meta.url),
      "utf8",
    );

    expect(source.indexOf('href="/admin/publicity"')).toBeLessThan(
      source.indexOf("<h1"),
    );
  });

  it("provides a link back to the Publicity Dashboard on the activity page", () => {
    const source = fs.readFileSync(
      new URL("../src/views/admin/publicity-activity.ejs", import.meta.url),
      "utf8",
    );

    expect(source).toContain('href="/admin/publicity"');
    expect(source).toContain("Publicity Activity Log");
    expect(source).toContain("Back to Publicity Dashboard");
  });

  it.each(publicityManagementTemplates)(
    "$file links back to the Publicity Dashboard",
    ({ file, label }) => {
      const source = fs.readFileSync(
        new URL(`../src/views/admin/${file}`, import.meta.url),
        "utf8",
      );

      expect(source).toContain('href="/admin/publicity"');
      expect(source).toContain(`${label}</a>`);
    },
  );

  it.each(protectedRoutes)("registers $method $path", ({ method, path }) => {
    expect(findRoute(method, path)).toBeDefined();
  });

  it.each(protectedRoutes)(
    "$method $path requires authentication and Publicity dashboard access",
    ({ method, path, handler }) => {
      const layer = findRoute(method, path);

      expect(layer).toBeDefined();

      const names = layer.route.stack.map((middleware) => middleware.name);

      expect(names[0]).toBe("requireAuth");
      expect(names[1]).toBe("requirePublicityDashboardAccess");
      expect(names.at(-1)).toBe(handler);
    },
  );

  it("restricts Publicity expense listing to the Publicity appointee", () => {
    const layer = findRoute("get", "/admin/publicity/expenses");

    expect(layer).toBeDefined();

    const names = layer.route.stack.map((middleware) => middleware.name);

    expect(names).toEqual([
      "requireAuth",
      "requirePublicityExpenseAccess",
      "showPublicityExpenses",
    ]);
  });

  it("restricts Publicity expense submission and enforces CSRF protection", () => {
    const layer = findRoute("post", "/admin/publicity/expenses");

    expect(layer).toBeDefined();

    const names = layer.route.stack.map((middleware) => middleware.name);

    expect(names).toEqual([
      "requireAuth",
      "requirePublicityExpenseAccess",
      "csrfCheck",
      "actionCreatePublicityExpense",
    ]);
  });

  it("restricts Publicity expense details and history to the Publicity appointee", () => {
    const layer = findRoute("get", "/admin/publicity/expenses/:id");

    expect(layer).toBeDefined();

    const names = layer.route.stack.map((middleware) => middleware.name);

    expect(names).toEqual([
      "requireAuth",
      "requirePublicityExpenseAccess",
      "showPublicityExpenseDetail",
    ]);
  });
  it("preserves the existing finance expense submission route", () => {
    const layer = findRoute("post", "/admin/finance/expenses");

    expect(layer).toBeDefined();

    const names = layer.route.stack.map((middleware) => middleware.name);

    expect(names).toContain("requireAuth");
    expect(names).toContain("requireExpenseWorkflowAccess");
    expect(names.at(-1)).toBe("actionCreateExpense");
  });

  it("preserves the existing finance expense approval route", () => {
    const layer = findRoute("post", "/admin/finance/expenses/:id/status");

    expect(layer).toBeDefined();

    const names = layer.route.stack.map((middleware) => middleware.name);

    expect(names).toContain("requireAuth");
    expect(names).toContain("requireExpenseWorkflowAccess");
    expect(names.at(-1)).toBe("actionUpdateExpenseStatus");
  });
});
