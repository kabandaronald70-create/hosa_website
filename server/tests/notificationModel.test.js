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

import {
  createNotification,
  listMyNotifications,
  countUnread,
  markRead,
  markAllRead,
} from "../src/models/notificationModel.js";

describe("Notification model", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    db.query.mockResolvedValue({ rows: [], rowCount: 0 });

    db.withTransaction.mockImplementation(async (callback) =>
      callback({ query: db.clientQuery }),
    );

    db.clientQuery.mockResolvedValue({ rows: [], rowCount: 1 });
  });

  describe("createNotification", () => {
    it("creates a notification for its recipient", async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ id: "notification-1", created_at: "2026-11-29" }],
        rowCount: 1,
      });

      const result = await createNotification({
        userId: "member-a",
        type: "story.approved",
        title: "Story approved",
      });

      expect(result.id).toBe("notification-1");
      expect(db.query.mock.calls[0][0]).toContain(
        "INSERT INTO notifications",
      );
      expect(db.query.mock.calls[0][1]).toEqual([
        "member-a",
        "story.approved",
        "Story approved",
        null,
        null,
      ]);
    });
  });

  describe("listMyNotifications", () => {
    it("limits results to the requesting member", async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ id: "notification-1", message_id: null }],
        rowCount: 1,
      });

      await listMyNotifications("member-a");

      expect(db.query.mock.calls[0][0]).toContain("message_id");
      expect(db.query.mock.calls[0][1]).toEqual(["member-a", 50]);
    });

    it("caps the requested limit at 100", async () => {
      await listMyNotifications("member-a", { limit: 500 });

      expect(db.query.mock.calls[0][1]).toEqual(["member-a", 100]);
    });

    it("supports unread-only filtering", async () => {
      await listMyNotifications("member-a", { unreadOnly: true });

      expect(db.query.mock.calls[0][0]).toContain("read_at IS NULL");
    });
  });

  describe("countUnread", () => {
    it("counts unread notifications for the member", async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ n: 3 }],
        rowCount: 1,
      });

      await expect(countUnread("member-a")).resolves.toBe(3);
      expect(db.query.mock.calls[0][1]).toEqual(["member-a"]);
    });
  });

  describe("markRead", () => {
    it("returns false when the notification is not owned by the member", async () => {
      db.clientQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(
        markRead("member-a", "notification-1"),
      ).resolves.toBe(false);

      expect(db.clientQuery).toHaveBeenCalledTimes(1);
    });

    it("marks an ordinary notification as read", async () => {
      db.clientQuery
        .mockResolvedValueOnce({
          rows: [{ id: "notification-1", type: "story.approved", message_id: null }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      await expect(
        markRead("member-a", "notification-1"),
      ).resolves.toBe(true);

      expect(db.clientQuery.mock.calls[1][0]).toContain(
        "UPDATE notifications",
      );
      expect(db.clientQuery.mock.calls[1][1]).toEqual([
        "notification-1",
        "member-a",
      ]);
    });

    it("marks an incoming message read and deletes its notification", async () => {
      db.clientQuery
        .mockResolvedValueOnce({
          rows: [{
            id: "notification-1",
            type: "message.received",
            message_id: "message-1",
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({
          rows: [{ id: "message-1" }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      await expect(
        markRead("member-a", "notification-1"),
      ).resolves.toBe(true);

      expect(db.clientQuery.mock.calls[1][0]).toContain(
        "FROM public.member_conversations mc",
      );
      expect(db.clientQuery.mock.calls[1][0]).toContain(
        "$2 IN (mc.participant_one_id, mc.participant_two_id)",
      );
      expect(db.clientQuery.mock.calls[1][0]).toContain(
        "mm.sender_user_id <> $2",
      );
      expect(db.clientQuery.mock.calls[1][1]).toEqual([
        "message-1",
        "member-a",
      ]);

      expect(db.clientQuery.mock.calls[2][0]).toContain(
        "DELETE FROM notifications",
      );
      expect(db.clientQuery.mock.calls[2][1]).toEqual([
        "notification-1",
        "member-a",
      ]);
    });

    it("preserves the notification when its message is not associated with the member", async () => {
      db.clientQuery
        .mockResolvedValueOnce({
          rows: [{
            id: "notification-1",
            type: "message.received",
            message_id: "message-1",
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(
        markRead("member-a", "notification-1"),
      ).resolves.toBe(false);

      expect(db.clientQuery).toHaveBeenCalledTimes(2);
      expect(db.clientQuery.mock.calls[1][0]).toContain(
        "mm.sender_user_id <> $2",
      );
    });

    it("does not delete the notification when the member sent the message", async () => {
      db.clientQuery
        .mockResolvedValueOnce({
          rows: [{
            id: "notification-1",
            type: "message.received",
            message_id: "message-1",
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(
        markRead("member-a", "notification-1"),
      ).resolves.toBe(false);

      expect(db.clientQuery).toHaveBeenCalledTimes(2);
    });
  });

  describe("markAllRead", () => {
    it("updates incoming messages, deletes message notifications and marks other notifications read", async () => {
      db.clientQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 2 })
        .mockResolvedValueOnce({ rows: [], rowCount: 2 })
        .mockResolvedValueOnce({ rows: [], rowCount: 3 });

      await expect(markAllRead("member-a")).resolves.toBe(5);

      expect(db.clientQuery).toHaveBeenCalledTimes(3);
      expect(db.clientQuery.mock.calls[0][0]).toContain(
        "UPDATE public.member_messages",
      );
      expect(db.clientQuery.mock.calls[0][1]).toEqual(["member-a"]);
      expect(db.clientQuery.mock.calls[1][0]).toContain(
        "DELETE FROM notifications",
      );
      expect(db.clientQuery.mock.calls[2][0]).toContain(
        "UPDATE notifications",
      );
    });
  });
});