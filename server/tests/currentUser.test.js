import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUserById: vi.fn(),
  getRolesForUser: vi.fn(),
  getProfileForUser: vi.fn(),
  countUnread: vi.fn(),
  countAnnouncementBadge: vi.fn(),
  query: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("../src/models/userModel.js", () => ({
  findUserById: mocks.findUserById,
  getRolesForUser: mocks.getRolesForUser,
  getProfileForUser: mocks.getProfileForUser,
}));

vi.mock("../src/models/notificationModel.js", () => ({
  countUnread: mocks.countUnread,
}));

vi.mock("../src/models/announcementModel.js", () => ({
  countAnnouncementBadge: mocks.countAnnouncementBadge,
}));

vi.mock("../src/config/db.js", () => ({
  query: mocks.query,
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: { error: mocks.loggerError },
}));

import { currentUser } from "../src/middleware/currentUser.js";

const activeUser = {
  id: "member-123",
  email: "member@example.com",
  status: "active",
  membership_approved_at: new Date(),
};

function createRequest(userId = "member-123") {
  return {
    session: userId ? { userId } : {},
  };
}

function createResponse() {
  return { locals: {} };
}

describe("Current User Middleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.findUserById.mockResolvedValue(activeUser);
    mocks.getRolesForUser.mockResolvedValue(["member"]);
    mocks.getProfileForUser.mockResolvedValue({ first_name: "Member" });
    mocks.countUnread.mockResolvedValue(2);
    mocks.countAnnouncementBadge.mockResolvedValue(1);
    mocks.query.mockResolvedValue({ rows: [] });
  });

  it("initializes a guest when there is no session", async () => {
    const req = createRequest(null);
    const res = createResponse();
    const next = vi.fn();

    await currentUser(req, res, next);

    expect(req.user).toBeNull();
    expect(req.userRoles).toEqual([]);
    expect(res.locals.isAuthenticated).toBe(false);
    expect(mocks.findUserById).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
  });

  it("clears a session when its account no longer exists", async () => {
    mocks.findUserById.mockResolvedValue(null);

    const req = createRequest();
    const res = createResponse();
    const next = vi.fn();

    await currentUser(req, res, next);

    expect(req.session.userId).toBeNull();
    expect(req.user).toBeNull();
    expect(res.locals.isAuthenticated).toBe(false);
    expect(next).toHaveBeenCalledOnce();
  });

  it.each(["suspended", "deactivated"])(
    "clears an existing session for a %s account",
    async (status) => {
      mocks.findUserById.mockResolvedValue({
        ...activeUser,
        status,
      });

      const req = createRequest();
      const res = createResponse();
      const next = vi.fn();

      await currentUser(req, res, next);

      expect(req.session.userId).toBeNull();
      expect(req.user).toBeNull();
      expect(res.locals.currentUser).toBeNull();
      expect(res.locals.isAuthenticated).toBe(false);
      expect(mocks.getRolesForUser).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledOnce();
    },
  );

  it("loads an active approved member and their associated data", async () => {
    const req = createRequest();
    const res = createResponse();
    const next = vi.fn();

    await currentUser(req, res, next);

    expect(req.user).toEqual(activeUser);
    expect(req.userRoles).toEqual(["member"]);
    expect(req.profile).toEqual({ first_name: "Member" });
    expect(res.locals.currentUser).toEqual(activeUser);
    expect(res.locals.isAuthenticated).toBe(true);
    expect(res.locals.unreadNotifications).toBe(2);
    expect(res.locals.activeAnnouncements).toBe(1);
    expect(next).toHaveBeenCalledOnce();
  });

  it("loads pending applicants as authenticated users", async () => {
    const pendingUser = {
      ...activeUser,
      status: "pending_approval",
      membership_approved_at: null,
    };

    mocks.findUserById.mockResolvedValue(pendingUser);

    const req = createRequest();
    const res = createResponse();
    const next = vi.fn();

    await currentUser(req, res, next);

    expect(req.user).toEqual(pendingUser);
    expect(res.locals.isAuthenticated).toBe(true);
    expect(next).toHaveBeenCalledOnce();
  });

  it("fails closed when loading user data throws an error", async () => {
    mocks.findUserById.mockRejectedValue(new Error("Database unavailable"));

    const req = createRequest();
    const res = createResponse();
    const next = vi.fn();

    await currentUser(req, res, next);

    expect(req.user).toBeNull();
    expect(res.locals.isAuthenticated).toBe(false);
    expect(mocks.loggerError).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledOnce();
  });
});
