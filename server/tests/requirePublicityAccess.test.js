import { describe, expect, it, vi } from "vitest";
import {
  requirePublicityDashboardAccess,
  requirePublicityExpenseAccess,
} from "../src/middleware/requirePublicityAccess.js";

function createMocks({
  userRoles = ["member"],
  leadershipAppointments = [],
} = {}) {
  const req = {
    userRoles,
    leadershipAppointments,
    flash: vi.fn(),
  };

  const res = {
    redirect: vi.fn(),
  };

  const next = vi.fn();

  return { req, res, next };
}

describe("requirePublicityDashboardAccess", () => {
  it("allows an Executive Committee Publicity appointee", () => {
    const { req, res, next } = createMocks({
      leadershipAppointments: [
        { office_title: "Publicity", category: "Executive Committee" },
      ],
    });

    requirePublicityDashboardAccess(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("allows an Executive Committee Chairperson", () => {
    const { req, res, next } = createMocks({
      leadershipAppointments: [
        { office_title: "Chairperson", category: "Executive Committee" },
      ],
    });

    requirePublicityDashboardAccess(req, res, next);

    expect(next).toHaveBeenCalledOnce();
  });

  it("allows a Super Admin without a leadership appointment", () => {
    const { req, res, next } = createMocks({
      userRoles: ["super_admin"],
    });

    requirePublicityDashboardAccess(req, res, next);

    expect(next).toHaveBeenCalledOnce();
  });

  it("denies an ordinary administrator without a Publicity appointment", () => {
    const { req, res, next } = createMocks({
      userRoles: ["admin"],
    });

    requirePublicityDashboardAccess(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/dashboard");
  });

  it("denies a moderator without a Publicity appointment", () => {
    const { req, res, next } = createMocks({
      userRoles: ["moderator"],
    });

    requirePublicityDashboardAccess(req, res, next);

    expect(next).not.toHaveBeenCalled();
  });

  it("does not accept Publicity from another leadership category", () => {
    const { req, res, next } = createMocks({
      leadershipAppointments: [
        { office_title: "Publicity", category: "Secretariat" },
      ],
    });

    requirePublicityDashboardAccess(req, res, next);

    expect(next).not.toHaveBeenCalled();
  });
});

describe("requirePublicityExpenseAccess", () => {
  it("allows the Executive Committee Publicity appointee", () => {
    const { req, res, next } = createMocks({
      leadershipAppointments: [
        { office_title: "Publicity", category: "Executive Committee" },
      ],
    });

    requirePublicityExpenseAccess(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("denies the Chairperson", () => {
    const { req, res, next } = createMocks({
      leadershipAppointments: [
        { office_title: "Chairperson", category: "Executive Committee" },
      ],
    });

    requirePublicityExpenseAccess(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/dashboard");
  });

  it("denies Super Admin without the Publicity appointment", () => {
    const { req, res, next } = createMocks({
      userRoles: ["super_admin"],
    });

    requirePublicityExpenseAccess(req, res, next);

    expect(next).not.toHaveBeenCalled();
  });

  it("denies ordinary administrators", () => {
    const { req, res, next } = createMocks({
      userRoles: ["admin"],
    });

    requirePublicityExpenseAccess(req, res, next);

    expect(next).not.toHaveBeenCalled();
  });

  it("denies Publicity appointments from another category", () => {
    const { req, res, next } = createMocks({
      leadershipAppointments: [
        { office_title: "Publicity", category: "Secretariat" },
      ],
    });

    requirePublicityExpenseAccess(req, res, next);

    expect(next).not.toHaveBeenCalled();
  });
});
