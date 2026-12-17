import { beforeEach, describe, expect, it, vi } from "vitest";

const { query, logger } = vi.hoisted(() => ({
  query: vi.fn(),
  logger: {
    warn: vi.fn(),
  },
}));

vi.mock("../src/config/db.js", () => ({
  query,
}));

vi.mock("../src/utils/logger.js", () => ({
  logger,
}));

import { PostgresRateLimitStore } from "../src/middleware/postgresRateLimitStore.js";

describe("PostgresRateLimitStore", () => {
  let store;

  beforeEach(() => {
    vi.clearAllMocks();

    query.mockResolvedValue({
      rows: [
        {
          total_hits: 1,
          reset_at: "2026-12-16T22:00:00.000Z",
        },
      ],
    });

    store = new PostgresRateLimitStore("login");
    store.init({ windowMs: 15 * 60 * 1000 });
  });

  it("requires a limiter prefix", () => {
    expect(() => new PostgresRateLimitStore()).toThrow(
      "A rate-limit store prefix is required.",
    );
  });

  it("requires a valid window duration", () => {
    expect(() => store.init({ windowMs: 0 })).toThrow(
      "A valid rate-limit windowMs is required.",
    );
  });

  it("identifies itself as a shared store", () => {
    expect(store.localKeys).toBe(false);
  });

  it("increments a namespaced counter atomically", async () => {
    const result = await store.increment("192.0.2.10");

    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][1]).toEqual([
      "login:192.0.2.10",
      15 * 60 * 1000,
    ]);

    expect(query.mock.calls[0][0]).toContain("ON CONFLICT");
    expect(result.totalHits).toBe(1);
    expect(result.resetTime).toBeInstanceOf(Date);
  });

  it("does not increment before initialization", async () => {
    const uninitializedStore = new PostgresRateLimitStore("login");

    await expect(uninitializedStore.increment("192.0.2.10")).rejects.toThrow(
      "Rate-limit store has not been initialized.",
    );

    expect(query).not.toHaveBeenCalled();
  });

  it("decrements only the matching active counter", async () => {
    await store.decrement("192.0.2.10");

    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][1]).toEqual(["login:192.0.2.10"]);
    expect(query.mock.calls[0][0]).toContain("GREATEST");
  });

  it("resets only the matching counter", async () => {
    await store.resetKey("192.0.2.10");

    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][1]).toEqual(["login:192.0.2.10"]);
    expect(query.mock.calls[0][0]).toContain("DELETE");
  });

  it("cleans expired counters in bounded batches", async () => {
    await store.cleanupExpiredCounters();

    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][1]).toEqual([500]);
    expect(query.mock.calls[0][0]).toContain("reset_at <= now()");
  });

  it("continues rate limiting when expired-counter cleanup fails", async () => {
    store.requestCount = 499;

    query
      .mockResolvedValueOnce({
        rows: [
          {
            total_hits: 1,
            reset_at: "2026-12-16T22:00:00.000Z",
          },
        ],
      })
      .mockRejectedValueOnce(new Error("Cleanup unavailable"));

    const result = await store.increment("192.0.2.10");

    expect(result.totalHits).toBe(1);
    expect(result.resetTime).toBeInstanceOf(Date);
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it("isolates counters belonging to different limiters", async () => {
    const registrationStore = new PostgresRateLimitStore("registration");
    registrationStore.init({ windowMs: 60 * 60 * 1000 });

    await store.increment("192.0.2.10");
    await registrationStore.increment("192.0.2.10");

    expect(query.mock.calls[0][1][0]).toBe("login:192.0.2.10");
    expect(query.mock.calls[1][1][0]).toBe("registration:192.0.2.10");
  });
});
