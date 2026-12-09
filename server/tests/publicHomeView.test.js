import { describe, expect, it } from "vitest";
import fs from "node:fs";
import ejs from "ejs";

const homeTemplate = fs.readFileSync(
  new URL("../src/views/public/home.ejs", import.meta.url),
  "utf8",
);

describe("Public homepage", () => {
  function renderHome(currentUser) {
    return ejs.render(homeTemplate, {
      currentUser,
      stats: { members: 12, events: 3, jobs: 5 },
      latestAnnouncement: null,
    });
  }

  it("places all three statistics inside the full-page hero and omits Explore HOSA", () => {
    const html = renderHome(null);

    expect(html).toContain('<section class="home-hero">');
    expect(html).not.toContain("Explore HOSA");
    expect(html).not.toContain("Browse directory");
    expect(html).not.toContain('href="/directory"');
    expect(html.match(/class="home-hero__stat"/g)).toHaveLength(3);
    expect(html.indexOf("home-hero__stats")).toBeLessThan(
      html.indexOf("</section>"),
    );
    expect(html).toContain("Upcoming Events");
    expect(html).toContain("Open Opportunities");
  });

  it("keeps the business network link without the promotional card content", () => {
    const html = renderHome({ id: "member-1" });

    expect(html).toContain('href="/business-network"');
    expect(html).toContain("Visit the Network Board");
    expect(html).not.toContain("Grow Your Business Network");
    expect(html).not.toContain("Connect with fellow alumni");
  });
});
