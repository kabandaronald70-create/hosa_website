import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
  clientQuery: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: db.query,
  withTransaction: db.withTransaction,
}));

import { upsertRsvp } from "../src/models/rsvpModel.js";

const event = {
  id: "event-1",
  capacity: 50,
  registration_deadline: null,
  starts_at: "2027-01-15T10:00:00Z",
  status: "published",
};

function configureSuccessfulRegistration(overrides = {}) {
  const eventRecord = { ...event, ...overrides };

  db.clientQuery.mockImplementation(async (sql) => {
    if (sql.includes("SELECT id, capacity")) {
      return { rows: [eventRecord], rowCount: 1 };
    }

    if (sql.includes("COALESCE(registration_deadline, starts_at)")) {
      return { rows: [{ closed: false }], rowCount: 1 };
    }

    if (sql.includes("SELECT COUNT(*)::int AS n")) {
      return { rows: [{ n: 2 }], rowCount: 1 };
    }

    if (sql.includes("INSERT INTO event_rsvps")) {
      return {
        rows: [{ status: "going", updated_at: "2026-12-07T10:00:00Z" }],
        rowCount: 1,
      };
    }

    throw new Error(`Unexpected SQL: ${sql}`);
  });
}

describe("RSVP model registration", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    db.withTransaction.mockImplementation(async (callback) =>
      callback({ query: db.clientQuery }),
    );

    db.clientQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("rejects an invalid RSVP status before opening a transaction", async () => {
    await expect(
      upsertRsvp("event-1", "member-1", "invalid"),
    ).rejects.toMatchObject({
      code: "INVALID_RSVP_STATUS",
      status: 400,
    });

    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it("locks the event row and creates a Going registration", async () => {
    configureSuccessfulRegistration();

    const result = await upsertRsvp("event-1", "member-1", "going");

    expect(result.status).toBe("going");
    expect(db.withTransaction).toHaveBeenCalledTimes(1);
    expect(db.clientQuery.mock.calls[0][0]).toContain("FOR UPDATE");
    expect(db.clientQuery.mock.calls[0][1]).toEqual(["event-1"]);

    expect(
      db.clientQuery.mock.calls.some(([sql]) =>
        sql.includes("INSERT INTO event_rsvps"),
      ),
    ).toBe(true);
  });

  it("rejects registration when the event is not published", async () => {
    db.clientQuery.mockResolvedValueOnce({
      rows: [{ ...event, status: "draft" }],
      rowCount: 1,
    });

    await expect(
      upsertRsvp("event-1", "member-1", "going"),
    ).rejects.toMatchObject({
      code: "EVENT_UNAVAILABLE",
      status: 404,
    });

    expect(db.clientQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects registration when the event does not exist", async () => {
    db.clientQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await expect(
      upsertRsvp("missing-event", "member-1", "going"),
    ).rejects.toMatchObject({
      code: "EVENT_UNAVAILABLE",
      status: 404,
    });

    expect(db.clientQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects registration after the registration deadline", async () => {
    db.clientQuery
      .mockResolvedValueOnce({
        rows: [event],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ closed: true }],
        rowCount: 1,
      });

    await expect(
      upsertRsvp("event-1", "member-1", "going"),
    ).rejects.toMatchObject({
      code: "REGISTRATION_CLOSED",
      status: 409,
    });

    expect(db.clientQuery).toHaveBeenCalledTimes(2);
  });

  it("rejects Going registration when event capacity is reached", async () => {
    db.clientQuery
      .mockResolvedValueOnce({
        rows: [{ ...event, capacity: 2 }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ closed: false }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ n: 2 }],
        rowCount: 1,
      });

    await expect(
      upsertRsvp("event-1", "member-1", "going"),
    ).rejects.toMatchObject({
      code: "EVENT_FULL",
      status: 409,
    });

    expect(db.clientQuery).toHaveBeenCalledTimes(3);
  });

  it("allows a member to update their own Going RSVP at capacity", async () => {
    db.clientQuery
      .mockResolvedValueOnce({
        rows: [{ ...event, capacity: 2 }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ closed: false }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ n: 1 }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ status: "going" }],
        rowCount: 1,
      });

    const result = await upsertRsvp("event-1", "member-1", "going");

    expect(result.status).toBe("going");
    expect(db.clientQuery.mock.calls[2][0]).toContain("user_id <> $2");
    expect(db.clientQuery.mock.calls[2][1]).toEqual(["event-1", "member-1"]);
  });

  it("allows Maybe registration without applying the Going capacity check", async () => {
    db.clientQuery
      .mockResolvedValueOnce({
        rows: [{ ...event, capacity: 1 }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ closed: false }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ status: "maybe" }],
        rowCount: 1,
      });

    const result = await upsertRsvp("event-1", "member-1", "maybe");

    expect(result.status).toBe("maybe");
    expect(db.clientQuery).toHaveBeenCalledTimes(3);
    expect(
      db.clientQuery.mock.calls.some(([sql]) =>
        sql.includes("SELECT COUNT(*)::int AS n"),
      ),
    ).toBe(false);
  });

  it("allows cancellation after the registration deadline", async () => {
    db.clientQuery
      .mockResolvedValueOnce({
        rows: [event],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ status: "cancelled" }],
        rowCount: 1,
      });

    const result = await upsertRsvp("event-1", "member-1", "cancelled");

    expect(result.status).toBe("cancelled");
    expect(db.clientQuery).toHaveBeenCalledTimes(2);
    expect(
      db.clientQuery.mock.calls.some(([sql]) =>
        sql.includes("COALESCE(registration_deadline, starts_at)"),
      ),
    ).toBe(false);
  });

  it("allows Going registration when capacity is unlimited", async () => {
    db.clientQuery
      .mockResolvedValueOnce({
        rows: [{ ...event, capacity: null }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ closed: false }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ status: "going" }],
        rowCount: 1,
      });

    const result = await upsertRsvp("event-1", "member-1", "going");

    expect(result.status).toBe("going");
    expect(db.clientQuery).toHaveBeenCalledTimes(3);
  });
});