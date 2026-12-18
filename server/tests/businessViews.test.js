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


const memberBusinessesTemplate = fs.readFileSync(
  "src/views/dashboard/businesses.ejs",
  "utf8",
);

const memberBusinessEditTemplate = fs.readFileSync(
  "src/views/dashboard/business-edit.ejs",
  "utf8",
);

const appLayoutTemplate = fs.readFileSync(
  "src/views/layouts/app.ejs",
  "utf8",
);

const businessUploadScript = fs.readFileSync(
  "public/js/business-logo-direct-upload.js",
  "utf8",
);

describe("Member business direct-upload forms", () => {
  it("configures the new business form for direct logo uploads", () => {
    expect(memberBusinessesTemplate).toContain(
      'data-upload-authorization-url="/dashboard/businesses/upload-authorization"',
    );
    expect(memberBusinessesTemplate).toContain(
      'name="upload_nonce"',
    );
    expect(memberBusinessesTemplate).toContain(
      "data-business-upload-nonce",
    );
    expect(memberBusinessesTemplate).toContain(
      "data-business-logo-input",
    );
    expect(memberBusinessesTemplate).toContain(
      "data-business-upload-status",
    );
    expect(memberBusinessesTemplate).toContain(
      'accept="image/jpeg,image/png,image/webp"',
    );
  });

  it("does not submit the new business logo through multipart form data", () => {
    const formMatch = memberBusinessesTemplate.match(
      /<form\b[^>]*data-business-direct-upload[^>]*>/s,
    );

    expect(formMatch).not.toBeNull();
    expect(formMatch[0]).not.toContain("enctype=");

    const fileInputMatch = memberBusinessesTemplate.match(
      /<input\b(?=[^>]*type="file")(?=[^>]*data-business-logo-input)[^>]*>/s,
    );

    expect(fileInputMatch).not.toBeNull();
    expect(fileInputMatch[0]).not.toMatch(/\bname\s*=/);
  });

  it("configures the edit form with its business-specific authorization endpoint", () => {
    expect(memberBusinessEditTemplate).toContain(
      'data-upload-authorization-url="/dashboard/businesses/<%= business.id %>/logo-upload-authorization"',
    );
    expect(memberBusinessEditTemplate).toContain(
      "data-business-upload-nonce",
    );
    expect(memberBusinessEditTemplate).toContain(
      "data-business-logo-input",
    );
    expect(memberBusinessEditTemplate).toContain(
      "data-business-upload-status",
    );
  });

  it("does not submit an edited logo through multipart form data", () => {
    expect(memberBusinessEditTemplate).toContain(
      '<form method="POST" action="/dashboard/businesses/<%= business.id %>/edit" data-business-direct-upload',
    );
    expect(memberBusinessEditTemplate).not.toContain(
      'enctype="multipart/form-data"',
    );

    const fileInputMatch = memberBusinessEditTemplate.match(
      /<input\b(?=[^>]*type="file")(?=[^>]*data-business-logo-input)[^>]*>/s,
    );

    expect(fileInputMatch).not.toBeNull();
    expect(fileInputMatch[0]).not.toMatch(/\bname\s*=/);
  });

  it("loads the direct-upload script only for business management pages", () => {
    expect(appLayoutTemplate).toContain("businessManagementPage");
    expect(appLayoutTemplate).toContain("businessEditPage");
    expect(appLayoutTemplate).toContain(
      '<script src="/js/business-logo-direct-upload.js" defer></script>',
    );
  });
});

describe("Business logo direct-upload submission guard", () => {
  it("blocks repeated submissions while an upload is in progress", () => {
    expect(businessUploadScript).toContain("let isSubmitting = false;");
    expect(businessUploadScript).toContain(
      "if (isSubmitting) {",
    );
    expect(businessUploadScript).toContain(
      "event.preventDefault();",
    );
  });

  it("resets the submission guard when an upload fails", () => {
    expect(businessUploadScript).toContain(
      "isSubmitting = false;",
    );
  });
});