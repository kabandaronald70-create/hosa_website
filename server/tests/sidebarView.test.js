import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import ejs from "ejs";

const sidebarTemplate = fs.readFileSync(
  new URL("../src/views/partials/sidebar.ejs", import.meta.url),
  "utf8",
);

function renderSidebar(currentPath) {
  return ejs.render(
    sidebarTemplate,
    {
      currentPath,
      currentUserRoles: ["member"],
      currentLeadershipAppointments: [],
      currentLeadershipRoles: [],
      currentProfile: { first_name: "Test", graduation_year: 2022 },
      currentUser: { email: "test@example.com" },
      csrfField: "_csrf",
      csrfToken: "token",
    },
    { filename: "partials/sidebar.ejs" },
  );
}

describe("Sidebar active links", () => {
  it("renders aria-current as a valid attribute on the current link", () => {
    const html = renderSidebar("/dashboard");

    expect(html).toContain(
      '<a href="/dashboard" class="sidebar__link" aria-current="page">',
    );
    expect(html).not.toContain("aria-current=&#34;page&#34;");
  });

  it("marks the matching nested dashboard page rather than the dashboard root", () => {
    const html = renderSidebar("/dashboard/submissions");

    expect(html).toContain(
      '<a href="/dashboard/submissions" class="sidebar__link" aria-current="page">',
    );
    expect(html).toContain('<a href="/dashboard" class="sidebar__link" >');
  });
});
