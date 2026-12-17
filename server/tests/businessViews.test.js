import { describe, it, expect } from "vitest";
import fs from "node:fs";
import ejs from "ejs";

const template = fs.readFileSync(
  "src/views/admin/businesses-pending.ejs",
  "utf8",
);

const business = {
  id: "test-1",
  name: "Test Business",
  category: "Retail",
  location: "Kiganda",
  owner_email: "test@example.com",
};

function renderBusiness(status) {
  return ejs.render(template, {
    businesses: [{ ...business, status }],
    csrfField: "_csrf",
    csrfToken: "test-token",
  });
}

describe("Admin business status labels", () => {
  it("shows approval and rejection actions for pending businesses", () => {
    const html = renderBusiness("pending");

    expect(html).toContain(">Approve</button>");
    expect(html).toContain(">Reject</button>");
  });

  it("shows a success badge for approved businesses", () => {
    const html = renderBusiness("approved");

    expect(html).toContain('badge--success');
    expect(html).toContain(">Approved</span>");
  });

  it("shows a danger badge for rejected businesses", () => {
    const html = renderBusiness("rejected");

    expect(html).toContain('badge--danger');
    expect(html).toContain(">Rejected</span>");
  });

  it("uses a neutral badge for unexpected statuses", () => {
    const html = renderBusiness("archived");

    expect(html).toContain('badge--muted');
    expect(html).toContain(">archived</span>");
  });
});
