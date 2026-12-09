import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: db.query,
}));

import {
  scheduleUpcomingReminders,
  cancelIneligibleReminders,
  claimDueReminders,
  countRecentlySentReminders,
  markReminderSent,
  markReminderUncertain,
  scheduleReminderRetry,
  markReminderFailed,
} from "../src/models/eventReminderModel.js";

describe("event reminder model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.query.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("schedules reminders for eligible Going RSVPs", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: "reminder-1" }, { id: "reminder-2" }],
      rowCount: 2,
    });

    await expect(scheduleUpcomingReminders()).resolves.toBe(2);

    const [sql] = db.query.mock.calls[0];
    expect(sql).toContain("r.status = 'going'");
    expect(sql).toContain("u.status = 'active'");
    expect(sql).toContain("'24_hour'");
    expect(sql).toContain("'1_hour'");
    expect(sql).toContain("ON CONFLICT");
  });

  it("reactivates cancelled reminders when a member becomes eligible again", async () => {
    await scheduleUpcomingReminders();

    const [sql] = db.query.mock.calls[0];
    expect(sql).toContain("event_reminder_deliveries.status = 'cancelled'");
    expect(sql).toContain("event_reminder_deliveries.status = 'pending'");
    expect(sql).not.toContain("status IN ('pending', 'cancelled')");
  });

  it("does not reschedule reminders that were already sent", async () => {
    await scheduleUpcomingReminders();

    const [sql] = db.query.mock.calls[0];
    expect(sql).toContain("ON CONFLICT (event_id, user_id, reminder_type)");
    expect(sql).toContain("DO UPDATE SET");
    expect(sql).toContain("event_reminder_deliveries.status = 'cancelled'");
  });

  it("cancels reminders when event or RSVP eligibility is lost", async () => {
    db.query.mockResolvedValueOnce({ rows: [], rowCount: 3 });

    await expect(cancelIneligibleReminders()).resolves.toBe(3);

    const [sql] = db.query.mock.calls[0];
    expect(sql).toContain("status IN ('pending', 'processing')");
    expect(sql).toContain("r.status = 'going'");
    expect(sql).toContain("e.status = 'published'");
    expect(sql).toContain("u.status = 'active'");
  });

  it("does not cancel a reminder merely because its delivery time has arrived", async () => {
    await cancelIneligibleReminders();

    const [sql] = db.query.mock.calls[0];
    expect(sql).toContain("d.status IN ('pending', 'processing')");
    expect(sql).toContain("e.starts_at > now()");
    expect(sql).not.toContain("d.scheduled_for <= now()");
  });
  it("claims due reminders with a bounded batch and skip-locked protection", async () => {
    db.query
      .mockResolvedValueOnce({
        rows: [{ id: "reminder-1" }, { id: "reminder-2" }],
        rowCount: 2,
      })
      .mockResolvedValueOnce({
        rows: [{ id: "reminder-1", email: "member@example.com" }],
        rowCount: 1,
      });

    const result = await claimDueReminders(25);

    expect(result).toHaveLength(1);
    expect(db.query.mock.calls[0][1]).toEqual([25]);

    const [claimSql] = db.query.mock.calls[0];
    expect(claimSql).toContain("FOR UPDATE OF d SKIP LOCKED");
    expect(claimSql).toContain("INTERVAL '15 minutes'");
    expect(claimSql).toContain("attempt_count = d.attempt_count + 1");
  });

  it("caps requested claim batches at 100", async () => {
    await claimDueReminders(500);

    expect(db.query.mock.calls[0][1]).toEqual([100]);
  });

  it("does not perform a details lookup when no reminders are claimed", async () => {
    await expect(claimDueReminders(25)).resolves.toEqual([]);

    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it("counts successful sends over the rolling 24-hour period", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ total: 12 }],
      rowCount: 1,
    });

    await expect(countRecentlySentReminders()).resolves.toBe(12);

    expect(db.query.mock.calls[0][0]).toContain("status = 'sent'");
    expect(db.query.mock.calls[0][0]).toContain("INTERVAL '24 hours'");
  });

  it("marks a processing reminder as sent with its provider message ID", async () => {
    db.query.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    await expect(
      markReminderSent("reminder-1", "brevo-message-1"),
    ).resolves.toBe(true);

    expect(db.query.mock.calls[0][1]).toEqual([
      "reminder-1",
      "brevo-message-1",
    ]);
    expect(db.query.mock.calls[0][0]).toContain("status = 'sent'");
    expect(db.query.mock.calls[0][0]).toContain("status = 'processing'");
  });

  it("returns false when a reminder cannot be marked sent", async () => {
    db.query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await expect(
      markReminderSent("reminder-1", "brevo-message-1"),
    ).resolves.toBe(false);
  });

  it("records uncertain delivery with the provider message ID", async () => {
    db.query.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    await expect(
      markReminderUncertain(
        "reminder-1",
        "brevo-message-1",
        "Database confirmation failed",
      ),
    ).resolves.toBe(true);

    expect(db.query.mock.calls[0][1]).toEqual([
      "reminder-1",
      "brevo-message-1",
      "Database confirmation failed",
    ]);
    expect(db.query.mock.calls[0][0]).toContain("status = 'delivery_unknown'");
    expect(db.query.mock.calls[0][0]).toContain("provider_message_id = $2");
    expect(db.query.mock.calls[0][0]).toContain("status = 'processing'");
  });

  it("returns false when an uncertain delivery cannot be recorded", async () => {
    db.query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await expect(
      markReminderUncertain(
        "reminder-1",
        "brevo-message-1",
        "Database confirmation failed",
      ),
    ).resolves.toBe(false);
  });
  it("schedules a retry and limits stored error length", async () => {
    db.query.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const longError = "x".repeat(700);

    await expect(
      scheduleReminderRetry("reminder-1", new Date(), longError),
    ).resolves.toBe(true);

    expect(db.query.mock.calls[0][1][2]).toHaveLength(500);
    expect(db.query.mock.calls[0][0]).toContain("status = 'pending'");
  });

  it("marks permanent delivery failures without retrying", async () => {
    db.query.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    await expect(
      markReminderFailed("reminder-1", "Invalid recipient"),
    ).resolves.toBe(true);

    expect(db.query.mock.calls[0][0]).toContain("status = 'failed'");
    expect(db.query.mock.calls[0][0]).toContain("status = 'processing'");
  });
});