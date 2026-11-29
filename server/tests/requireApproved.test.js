import { describe, expect, it, vi } from "vitest";
import { requireApproved } from "../src/middleware/requireApproved.js";

function createResponse() {
  return { redirect: vi.fn() };
}

describe("Require Approved Middleware", () => {
  it("redirects guests to login", () => {
    const req = { user: null };
    const res = createResponse();
    const next = vi.fn();

    requireApproved(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith("/login");
    expect(next).not.toHaveBeenCalled();
  });

  it("allows an active approved member", () => {
    const req = {
      user: {
        id: "member-123",
        status: "active",
        membership_approved_at: new Date(),
      },
    };
    const res = createResponse();
    const next = vi.fn();

    requireApproved(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("redirects pending applicants even if an approval timestamp exists", () => {
    const req = {
      user: {
        id: "member-123",
        status: "pending_approval",
        membership_approved_at: new Date(),
      },
    };
    const res = createResponse();
    const next = vi.fn();

    requireApproved(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith("/pending-approval");
    expect(next).not.toHaveBeenCalled();
  });

  it("redirects active accounts without an approval timestamp", () => {
    const req = {
      user: {
        id: "member-123",
        status: "active",
        membership_approved_at: null,
      },
    };
    const res = createResponse();
    const next = vi.fn();

    requireApproved(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith("/pending-approval");
    expect(next).not.toHaveBeenCalled();
  });

  it.each(["suspended", "deactivated", "pending_verification"])(
    "rejects a %s account even if an approval timestamp exists",
    (status) => {
      const req = {
        user: {
          id: "member-123",
          status,
          membership_approved_at: new Date(),
        },
      };
      const res = createResponse();
      const next = vi.fn();

      requireApproved(req, res, next);

      expect(res.redirect).toHaveBeenCalledWith("/pending-approval");
      expect(next).not.toHaveBeenCalled();
    },
  );
});
