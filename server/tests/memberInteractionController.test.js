import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  likeMember: vi.fn(),
  unlikeMember: vi.fn(),
  followMember: vi.fn(),
  unfollowMember: vi.fn(),
  getMemberInteractionSummary: vi.fn(),
}));

vi.mock("../src/models/memberInteractionModel.js", () => mocks);

import {
  getMemberInteractions,
  postMemberLike,
  deleteMemberLike,
  postMemberFollow,
  deleteMemberFollow,
} from "../src/controllers/memberInteractionController.js";

const MEMBER_ID = "123e4567-e89b-42d3-a456-426614174000";
const VIEWER_ID = "123e4567-e89b-42d3-a456-426614174001";

describe("Member interaction controller", () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      params: { id: MEMBER_ID },
      user: null,
      body: {},
    };

    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };

    next = vi.fn();
  });

  describe("GET interactions", () => {
    it("allows guests to retrieve public interaction counts", async () => {
      const summary = {
        like_count: 4,
        follower_count: 8,
        following_count: 2,
        profile_view_count: 15,
        viewer_liked: false,
        viewer_following: false,
      };

      mocks.getMemberInteractionSummary.mockResolvedValue(summary);

      await getMemberInteractions(req, res, next);

      expect(mocks.getMemberInteractionSummary).toHaveBeenCalledWith(
        MEMBER_ID,
        null,
      );
      expect(res.json).toHaveBeenCalledWith({
        ok: true,
        interactions: summary,
      });
    });

    it("passes the approved viewer ID for an active member", async () => {
      req.user = {
        id: VIEWER_ID,
        status: "active",
        membership_approved_at: "2026-01-01",
      };

      mocks.getMemberInteractionSummary.mockResolvedValue({});

      await getMemberInteractions(req, res, next);

      expect(mocks.getMemberInteractionSummary).toHaveBeenCalledWith(
        MEMBER_ID,
        VIEWER_ID,
      );
    });

    it("does not expose viewer state to pending members", async () => {
      req.user = {
        id: VIEWER_ID,
        status: "pending_approval",
        membership_approved_at: null,
      };

      mocks.getMemberInteractionSummary.mockResolvedValue({});

      await getMemberInteractions(req, res, next);

      expect(mocks.getMemberInteractionSummary).toHaveBeenCalledWith(
        MEMBER_ID,
        null,
      );
    });

    it("rejects malformed member UUIDs", async () => {
      req.params.id = "not-a-uuid";

      await getMemberInteractions(req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(mocks.getMemberInteractionSummary).not.toHaveBeenCalled();
    });

    it("returns model client errors as JSON", async () => {
      mocks.getMemberInteractionSummary.mockRejectedValue(
        Object.assign(new Error("Member unavailable."), {
          status: 404,
          code: "MEMBER_UNAVAILABLE",
        }),
      );

      await getMemberInteractions(req, res, next);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({
        error: "Member unavailable.",
      });
    });

    it("forwards unexpected errors", async () => {
      const error = new Error("Database unavailable.");
      mocks.getMemberInteractionSummary.mockRejectedValue(error);

      await getMemberInteractions(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe("Authenticated write actions", () => {
    const actions = [
      ["like", postMemberLike, "likeMember", { liked: true, created: true }],
      ["unlike", deleteMemberLike, "unlikeMember", { liked: false, removed: true }],
      ["follow", postMemberFollow, "followMember", { following: true, created: true }],
      ["unfollow", deleteMemberFollow, "unfollowMember", { following: false, removed: true }],
    ];

    it.each(actions)(
      "%s requires authentication",
      async (_name, action) => {
        await action(req, res, next);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(res.json).toHaveBeenCalledWith({
          error: "Authentication required.",
        });
      },
    );

    it.each(actions)(
      "%s rejects pending members",
      async (_name, action) => {
        req.user = {
          id: VIEWER_ID,
          status: "pending_approval",
          membership_approved_at: null,
        };

        await action(req, res, next);

        expect(res.status).toHaveBeenCalledWith(403);
      },
    );

    it.each(actions)(
      "%s rejects suspended members",
      async (_name, action) => {
        req.user = {
          id: VIEWER_ID,
          status: "suspended",
          membership_approved_at: "2026-01-01",
        };

        await action(req, res, next);

        expect(res.status).toHaveBeenCalledWith(403);
      },
    );

    it.each(actions)(
      "%s calls its model method for an approved member",
      async (_name, action, modelName, result) => {
        req.user = {
          id: VIEWER_ID,
          status: "active",
          membership_approved_at: "2026-01-01",
        };

        mocks[modelName].mockResolvedValue(result);

        await action(req, res, next);

        expect(mocks[modelName]).toHaveBeenCalledWith(
          VIEWER_ID,
          MEMBER_ID,
        );
        expect(res.json).toHaveBeenCalledWith({
          ok: true,
          ...result,
        });
      },
    );

    it.each(actions)(
      "%s rejects malformed member UUIDs before model access",
      async (_name, action, modelName) => {
        req.params.id = "invalid";
        req.user = {
          id: VIEWER_ID,
          status: "active",
          membership_approved_at: "2026-01-01",
        };

        await action(req, res, next);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mocks[modelName]).not.toHaveBeenCalled();
      },
    );
  });
});