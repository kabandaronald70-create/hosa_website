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
  likeMember,
  unlikeMember,
  followMember,
  unfollowMember,
  recordProfileView,
  getMemberInteractionSummary,
  getMemberInteractionSummaries,
  createOrGetConversation,
  listMyConversations,
  listConversationMessages,
  sendConversationMessage,
} from "../src/models/memberInteractionModel.js";

const eligible = (id) => ({ rows: [{ id }] });

describe("Member interaction model", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    db.query.mockResolvedValue({ rows: [], rowCount: 0 });

    db.clientQuery.mockResolvedValue({
      rows: [],
      rowCount: 0,
    });

    db.withTransaction.mockImplementation(async (callback) =>
      callback({ query: db.clientQuery }),
    );
  });

  describe("Likes", () => {
    it("creates a like only after both members are eligible", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce(eligible("member-b"))
        .mockResolvedValueOnce({
          rows: [{ id: "like-1", created_at: "2026-11-29T10:00:00Z" }],
          rowCount: 1,
        });

      await expect(likeMember("member-a", "member-b")).resolves.toEqual({
        liked: true,
        created: true,
      });

      expect(db.withTransaction).toHaveBeenCalledTimes(1);
      expect(db.clientQuery).toHaveBeenCalledTimes(3);

      const [insertSql, insertParams] = db.clientQuery.mock.calls[2];

      expect(insertSql).toContain("INSERT INTO public.member_likes");
      expect(insertSql).toContain("ON CONFLICT");
      expect(insertParams).toEqual(["member-a", "member-b"]);
    });

    it("does not create duplicate likes", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce(eligible("member-b"))
        .mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(likeMember("member-a", "member-b")).resolves.toEqual({
        liked: true,
        created: false,
      });
    });

    it("rejects self-liking before starting a transaction", async () => {
      await expect(likeMember("member-a", "member-a")).rejects.toMatchObject({
        status: 400,
      });

      expect(db.withTransaction).not.toHaveBeenCalled();
    });

    it("rejects a like when the target is not eligible", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(likeMember("member-a", "member-b")).rejects.toMatchObject({
        status: 404,
        code: "MEMBER_UNAVAILABLE",
      });

      expect(db.clientQuery).toHaveBeenCalledTimes(2);
    });

    it("removes an existing like", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce(eligible("member-b"))
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      await expect(unlikeMember("member-a", "member-b")).resolves.toEqual({
        liked: false,
        removed: true,
      });

      expect(db.clientQuery.mock.calls[2][0]).toContain(
        "DELETE FROM public.member_likes",
      );
    });
  });

  describe("Follows", () => {
    it("creates a follow after checking both members", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce(eligible("member-b"))
        .mockResolvedValueOnce({
          rows: [{ id: "follow-1" }],
          rowCount: 1,
        });

      await expect(followMember("member-a", "member-b")).resolves.toEqual({
        following: true,
        created: true,
      });

      expect(db.clientQuery.mock.calls[2][0]).toContain(
        "INSERT INTO public.member_follows",
      );
    });

    it("rejects self-following", async () => {
      await expect(
        followMember("member-a", "member-a"),
      ).rejects.toMatchObject({ status: 400 });

      expect(db.withTransaction).not.toHaveBeenCalled();
    });

    it("does not duplicate an existing follow", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce(eligible("member-b"))
        .mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(followMember("member-a", "member-b")).resolves.toEqual({
        following: true,
        created: false,
      });
    });

    it("removes a follow", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce(eligible("member-b"))
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      await expect(unfollowMember("member-a", "member-b")).resolves.toEqual({
        following: false,
        removed: true,
      });

      expect(db.clientQuery.mock.calls[2][0]).toContain(
        "DELETE FROM public.member_follows",
      );
    });
  });

  describe("Profile views", () => {
    it("records a profile view once per day", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("viewer"))
        .mockResolvedValueOnce(eligible("profile-owner"))
        .mockResolvedValueOnce({ rows: [{ id: "view-1" }], rowCount: 1 });

      await expect(
        recordProfileView("viewer", "profile-owner"),
      ).resolves.toEqual({ recorded: true });

      const [sql, params] = db.clientQuery.mock.calls[2];

      expect(sql).toContain("INSERT INTO public.member_profile_views");
      expect(sql).toContain("ON CONFLICT");
      expect(sql).toContain("DO NOTHING");
      expect(params).toEqual(["viewer", "profile-owner"]);
    });

    it("does not count repeat views on the same day", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("viewer"))
        .mockResolvedValueOnce(eligible("profile-owner"))
        .mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(
        recordProfileView("viewer", "profile-owner"),
      ).resolves.toEqual({ recorded: false });
    });

    it("does not record a self-view", async () => {
      await expect(
        recordProfileView("member-a", "member-a"),
      ).resolves.toEqual({ recorded: false });

      expect(db.withTransaction).not.toHaveBeenCalled();
    });
  });

  describe("Interaction summary", () => {
    it("returns counts and viewer interaction state", async () => {
      const summary = {
        like_count: 5,
        follower_count: 8,
        following_count: 3,
        profile_view_count: 21,
        viewer_liked: true,
        viewer_following: false,
      };

      db.query
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce({ rows: [summary] });

      await expect(
        getMemberInteractionSummary("member-a", "member-b"),
      ).resolves.toEqual(summary);

      expect(db.query).toHaveBeenCalledTimes(2);
      expect(db.query.mock.calls[0][1]).toEqual(["member-a"]);
      expect(db.query.mock.calls[1][1]).toEqual(["member-a", "member-b"]);
    });

    it("uses false interaction state when there is no viewer", async () => {
      db.query
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce({ rows: [{}] });

      await getMemberInteractionSummary("member-a");

      expect(db.query).toHaveBeenCalledTimes(2);
      expect(db.query.mock.calls[0][1]).toEqual(["member-a"]);
      expect(db.query.mock.calls[1][1]).toEqual(["member-a", null]);
    });
  });

  describe("Batch interaction summaries", () => {
    it("loads genuine counts and viewer state for multiple members in one query", async () => {
      const rows = [
        {
          user_id: "member-a",
          like_count: 5,
          follower_count: 8,
          following_count: 3,
          profile_view_count: 21,
          viewer_liked: true,
          viewer_following: false,
        },
        {
          user_id: "member-b",
          like_count: 2,
          follower_count: 4,
          following_count: 1,
          profile_view_count: 9,
          viewer_liked: false,
          viewer_following: true,
        },
      ];

      db.query.mockResolvedValueOnce({ rows });

      const summaries = await getMemberInteractionSummaries(
        ["member-a", "member-b"],
        "viewer-1",
      );

      expect(summaries).toBeInstanceOf(Map);
      expect(summaries.get("member-a")).toEqual(rows[0]);
      expect(summaries.get("member-b")).toEqual(rows[1]);
      expect(db.query).toHaveBeenCalledTimes(1);
      expect(db.query.mock.calls[0][1]).toEqual([
        ["member-a", "member-b"],
        "viewer-1",
      ]);

      const sql = db.query.mock.calls[0][0];
      expect(sql).toContain("mp.public_visibility = TRUE");
      expect(sql).toContain("u.membership_approved_at IS NOT NULL");
      expect(sql).toContain("public.member_likes");
      expect(sql).toContain("public.member_follows");
    });

    it("normalizes and deduplicates member IDs before querying", async () => {
      db.query.mockResolvedValueOnce({ rows: [] });

      await getMemberInteractionSummaries([
        " MEMBER-A ",
        "member-a",
        "",
        null,
        "MEMBER-B",
      ]);

      expect(db.query).toHaveBeenCalledTimes(1);
      expect(db.query.mock.calls[0][1]).toEqual([
        ["member-a", "member-b"],
        null,
      ]);
    });

    it("returns an empty map without querying when no member IDs are supplied", async () => {
      await expect(getMemberInteractionSummaries([])).resolves.toEqual(
        new Map(),
      );

      expect(db.query).not.toHaveBeenCalled();
    });
  });
  describe("Private conversations", () => {
    it("creates a conversation using canonical participant ordering", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("member-b"))
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce({ rows: [], rowCount: 0 })
        .mockResolvedValueOnce({
          rows: [{
            id: "conversation-1",
            participant_one_id: "member-a",
            participant_two_id: "member-b",
          }],
          rowCount: 1,
        });

      const result = await createOrGetConversation("member-b", "member-a");

      expect(result.id).toBe("conversation-1");

      const [insertSql, insertParams] = db.clientQuery.mock.calls[2];

      expect(insertSql).toContain("INSERT INTO public.member_conversations");
      expect(insertParams).toEqual(["member-a", "member-b"]);
    });

    it("rejects a conversation with oneself", async () => {
      await expect(
        createOrGetConversation("member-a", "member-a"),
      ).rejects.toMatchObject({ status: 400 });

      expect(db.withTransaction).not.toHaveBeenCalled();
    });

    it("rejects a conversation with an ineligible member", async () => {
      db.clientQuery
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(
        createOrGetConversation("member-a", "member-b"),
      ).rejects.toMatchObject({
        status: 404,
        code: "MEMBER_UNAVAILABLE",
      });

      expect(db.clientQuery).toHaveBeenCalledTimes(2);
    });

    it("lists only conversations belonging to the requesting member", async () => {
      db.query
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce({
          rows: [{ id: "conversation-1" }],
          rowCount: 1,
        });

      const result = await listMyConversations("member-a");

      expect(result).toEqual([{ id: "conversation-1" }]);
      expect(db.query).toHaveBeenCalledTimes(2);
      expect(db.query.mock.calls[0][1]).toEqual(["member-a"]);
      expect(db.query.mock.calls[1][1]).toEqual(["member-a"]);

      const sql = db.query.mock.calls[1][0];

      expect(sql).toContain("member_conversations");
      expect(sql).toContain("peer_profile.public_visibility = TRUE");
      expect(sql).toContain("peer.membership_approved_at IS NOT NULL");
      expect(sql).toContain("peer.status = 'active'");
    });

    it("does not list conversations for an ineligible requesting member", async () => {
      db.query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(listMyConversations("member-a")).rejects.toMatchObject({
        status: 404,
        code: "MEMBER_UNAVAILABLE",
      });

      expect(db.query).toHaveBeenCalledTimes(1);
    });
  });

  describe("Private messages", () => {
    it("rejects an empty message", async () => {
      await expect(
        sendConversationMessage("conversation-1", "member-a", "   "),
      ).rejects.toMatchObject({ status: 400 });

      expect(db.withTransaction).not.toHaveBeenCalled();
    });

    it("rejects a message exceeding 2000 characters", async () => {
      await expect(
        sendConversationMessage(
          "conversation-1",
          "member-a",
          "x".repeat(2001),
        ),
      ).rejects.toMatchObject({ status: 400 });

      expect(db.withTransaction).not.toHaveBeenCalled();
    });

    it("trims and sends a valid message as the authenticated sender", async () => {
      db.clientQuery
        .mockResolvedValueOnce({
          rows: [{ id: "conversation-1", other_user_id: "member-b" }],
          rowCount: 1,
        })
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce(eligible("member-b"))
        .mockResolvedValueOnce({
          rows: [{
            id: "message-1",
            conversation_id: "conversation-1",
            sender_user_id: "member-a",
            body: "Hello there",
            created_at: "2026-11-29T10:00:00Z",
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      const result = await sendConversationMessage(
        "conversation-1",
        "member-a",
        "  Hello there  ",
      );

      expect(result.body).toBe("Hello there");

      const [insertSql, insertParams] = db.clientQuery.mock.calls[3];

      expect(insertSql).toContain("INSERT INTO public.member_messages");
      expect(insertParams).toEqual([
        "conversation-1",
        "member-a",
        "Hello there",
      ]);

      expect(db.clientQuery.mock.calls[4][0]).toContain(
        "UPDATE public.member_conversations",
      );

      const [notificationSql, notificationParams] =
        db.clientQuery.mock.calls[5];

      expect(notificationSql).toContain(
        "INSERT INTO public.notifications",
      );
      expect(notificationSql).toContain("'message.received'");
      expect(notificationParams).toEqual([
        "member-b",
        "/messages/conversation-1",
        "message-1",
      ]);
    });

    it("rejects a sender who is not a conversation participant", async () => {
      db.clientQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(
        sendConversationMessage("conversation-1", "outsider", "Hello"),
      ).rejects.toMatchObject({
        status: 404,
        code: "CONVERSATION_NOT_FOUND",
      });

      expect(db.clientQuery).toHaveBeenCalledTimes(1);
    });

    it("rejects sending when the recipient is no longer eligible", async () => {
      db.clientQuery
        .mockResolvedValueOnce({
          rows: [{ id: "conversation-1", other_user_id: "member-b" }],
          rowCount: 1,
        })
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(
        sendConversationMessage("conversation-1", "member-a", "Hello"),
      ).rejects.toMatchObject({
        status: 404,
        code: "MEMBER_UNAVAILABLE",
      });

      expect(db.clientQuery).toHaveBeenCalledTimes(3);
    });

    it("checks participation and membership before reading messages", async () => {
      db.clientQuery
        .mockResolvedValueOnce({
          rows: [{ id: "conversation-1", other_user_id: "member-b" }],
          rowCount: 1,
        })
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce(eligible("member-b"))
        .mockResolvedValueOnce({
          rows: [{ id: "message-1" }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({
          rows: [{ id: "message-1" }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 })
        .mockResolvedValueOnce({
          rows: [{ id: "message-1", body: "Hello", read_at: "2026-11-29T10:00:00Z" }],
          rowCount: 1,
        });

      const result = await listConversationMessages(
        "conversation-1",
        "member-a",
      );

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        id: "message-1",
        body: "Hello",
      });

      expect(db.clientQuery).toHaveBeenCalledTimes(7);

      expect(db.clientQuery.mock.calls[3][0]).toContain(
        "SELECT id",
      );
      expect(db.clientQuery.mock.calls[3][1]).toEqual([
        "conversation-1",
        50,
      ]);

      expect(db.clientQuery.mock.calls[4][0]).toContain(
        "UPDATE public.member_messages",
      );
      expect(db.clientQuery.mock.calls[4][0]).toContain("RETURNING id");
      expect(db.clientQuery.mock.calls[4][1]).toEqual([
        ["message-1"],
        "conversation-1",
        "member-a",
      ]);

      expect(db.clientQuery.mock.calls[5][0]).toContain(
        "DELETE FROM public.notifications",
      );
      expect(db.clientQuery.mock.calls[5][0]).toContain(
        "message_id = ANY($2::uuid[])",
      );
      expect(db.clientQuery.mock.calls[5][1]).toEqual([
        "member-a",
        ["message-1"],
      ]);

      expect(db.clientQuery.mock.calls[6][0]).toContain(
        "SELECT id, conversation_id, sender_user_id",
      );
      expect(db.clientQuery.mock.calls[6][1]).toEqual([
        ["message-1"],
        "conversation-1",
      ]);
    });
    it("rejects an outsider attempting to read a conversation", async () => {
      db.clientQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(
        listConversationMessages("conversation-1", "outsider"),
      ).rejects.toMatchObject({
        status: 404,
        code: "CONVERSATION_NOT_FOUND",
      });

      expect(db.clientQuery).toHaveBeenCalledTimes(1);
    });

    it("rejects sending when the sender is no longer eligible", async () => {
      db.clientQuery
        .mockResolvedValueOnce({
          rows: [{ id: "conversation-1", other_user_id: "member-b" }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 0 });

      await expect(
        sendConversationMessage("conversation-1", "member-a", "Hello"),
      ).rejects.toMatchObject({
        status: 404,
        code: "MEMBER_UNAVAILABLE",
      });

      expect(db.clientQuery).toHaveBeenCalledTimes(2);
    });
    it("caps message retrieval at 50 records", async () => {
      db.clientQuery
        .mockResolvedValueOnce({
          rows: [{ id: "conversation-1", other_user_id: "member-b" }],
          rowCount: 1,
        })
        .mockResolvedValueOnce(eligible("member-a"))
        .mockResolvedValueOnce(eligible("member-b"))
        .mockResolvedValueOnce({
          rows: [{ id: "message-1" }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 0 })
        .mockResolvedValueOnce({
          rows: [{ id: "message-1", body: "Hello" }],
          rowCount: 1,
        });

      await listConversationMessages("conversation-1", "member-a", 500);

      expect(db.clientQuery.mock.calls[3][0]).toContain("LIMIT $2");
      expect(db.clientQuery.mock.calls[3][1]).toEqual([
        "conversation-1",
        50,
      ]);
    });
  });

  describe("Transaction failures", () => {
    it("propagates transaction errors", async () => {
      const failure = new Error("Database unavailable");

      db.withTransaction.mockRejectedValueOnce(failure);

      await expect(
        likeMember("member-a", "member-b"),
      ).rejects.toBe(failure);
    });
  });
});