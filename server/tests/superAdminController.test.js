import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: mocks.query,
}));

vi.mock("../src/services/auditService.js", () => ({
  auditLog: vi.fn(),
}));

import { showSystemHealth } from "../src/controllers/superAdminController.js";

function createMocks() {
  return {
    req: {},
    res: {
      render: vi.fn(),
    },
    next: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Super Admin System Health", () => {
  it("renders database connection identity and system statistics", async () => {
    const dbTime = new Date("2026-12-14T02:00:00.000Z");

    mocks.query
      .mockResolvedValueOnce({ rows: [{ now: dbTime }] })
      .mockResolvedValueOnce({
        rows: [{
          currentUser: "hosa_app",
          sessionUser: "hosa_app",
          databaseName: "postgres",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ n: 100 }] })
      .mockResolvedValueOnce({ rows: [{ n: 20 }] })
      .mockResolvedValueOnce({ rows: [{ n: 15 }] });

    const { req, res, next } = createMocks();

    await showSystemHealth(req, res, next);

    expect(mocks.query).toHaveBeenCalledTimes(5);
    expect(mocks.query.mock.calls[1][0]).toContain("current_user");
    expect(mocks.query.mock.calls[1][0]).toContain("session_user");
    expect(mocks.query.mock.calls[1][0]).toContain("current_database");

    expect(res.render).toHaveBeenCalledWith(
      "super/health",
      expect.objectContaining({
        stats: expect.objectContaining({
          dbTime,
          dbIdentity: {
            currentUser: "hosa_app",
            sessionUser: "hosa_app",
            databaseName: "postgres",
          },
          users: 100,
          stories: 20,
          events: 15,
        }),
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("passes database identity query errors to Express error handling", async () => {
    const error = new Error("Database identity query failed");

    mocks.query
      .mockResolvedValueOnce({ rows: [{ now: new Date() }] })
      .mockRejectedValueOnce(error);

    const { req, res, next } = createMocks();

    await showSystemHealth(req, res, next);

    expect(res.render).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(error);
  });
});