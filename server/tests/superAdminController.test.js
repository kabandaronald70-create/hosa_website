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
  it("renders system health statistics without database identity details", async () => {
    const dbTime = new Date("2026-12-14T02:00:00.000Z");

    mocks.query
      .mockResolvedValueOnce({ rows: [{ now: dbTime }] })
      .mockResolvedValueOnce({ rows: [{ n: 100 }] })
      .mockResolvedValueOnce({ rows: [{ n: 20 }] })
      .mockResolvedValueOnce({ rows: [{ n: 15 }] });

    const { req, res, next } = createMocks();

    await showSystemHealth(req, res, next);

    expect(mocks.query).toHaveBeenCalledTimes(4);

    expect(res.render).toHaveBeenCalledWith(
      "super/health",
      expect.objectContaining({
        title: "System Health — Super Admin",
        layout: "layouts/app",
        stats: expect.objectContaining({
          dbTime,
          users: 100,
          stories: 20,
          events: 15,
          nodeVersion: process.version,
          uptime: expect.any(Number),
          memory: expect.stringMatching(/^\d+ MB$/),
        }),
      }),
    );

    const renderedStats = res.render.mock.calls[0][1].stats;

    expect(renderedStats).not.toHaveProperty("dbIdentity");
    expect(next).not.toHaveBeenCalled();
  });

  it("passes database query errors to Express error handling", async () => {
    const error = new Error("Database health query failed");

    mocks.query.mockRejectedValueOnce(error);

    const { req, res, next } = createMocks();

    await showSystemHealth(req, res, next);

    expect(res.render).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(error);
  });
});
