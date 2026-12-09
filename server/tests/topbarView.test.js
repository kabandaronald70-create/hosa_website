import { describe, expect, it } from "vitest";
import fs from "node:fs";
import ejs from "ejs";

const topbarTemplate = fs.readFileSync(
  new URL("../src/views/partials/topbar.ejs", import.meta.url),
  "utf8",
);

function renderTopbar(currentPath) {
  return ejs.render(topbarTemplate, {
    currentPath,
    isAuthenticated: false,
    currentUser: null,
    currentProfile: null,
    activeAnnouncements: 0,
  });
}

describe("Topbar active navigation", () => {
  it("marks the matching route as current for accessible active styling", () => {
    const html = renderTopbar("/events/12");

    expect(html).toContain(
      '<a href="/events" class="active" aria-current="page">Events</a>',
    );
    expect(html).toMatch(/<a href="\/" class=""\s*>Home<\/a>/);
  });
});
