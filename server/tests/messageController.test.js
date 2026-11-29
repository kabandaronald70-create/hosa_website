import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = {
  createOrGetConversation: vi.fn(),
  listMyConversations: vi.fn(),
  listConversationMessages: vi.fn(),
  sendConversationMessage: vi.fn(),
};

vi.doMock("../src/models/memberInteractionModel.js", () => mocks);

const {
  showInbox,
  openMemberConversation,
  showConversation,
  postConversationMessage,
} = await import("../src/controllers/messageController.js");

const USER_ID = "123e4567-e89b-42d3-a456-426614174000";
const MEMBER_ID = "123e4567-e89b-42d3-a456-426614174001";
const CONVERSATION_ID = "123e4567-e89b-42d3-a456-426614174002";

describe("Message controller", () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      params: {},
      body: {},
      user: { id: USER_ID },
      flash: vi.fn(),
    };

    res = {
      render: vi.fn(),
      redirect: vi.fn(),
    };

    next = vi.fn();
  });

  describe("showInbox", () => {
    it("renders the inbox with the user's conversations", async () => {
      const conversations = [
        { id: CONVERSATION_ID, peer_name: "Member One" },
      ];

      mocks.listMyConversations.mockResolvedValue(conversations);

      await showInbox(req, res, next);

      expect(mocks.listMyConversations).toHaveBeenCalledWith(USER_ID);
      expect(res.render).toHaveBeenCalledWith(
        "messages/inbox",
        expect.objectContaining({
          title: "Private Messages",
          layout: "layouts/app",
          messagePage: true,
          conversations,
        }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it("forwards unexpected errors", async () => {
      const error = new Error("Database unavailable.");
      mocks.listMyConversations.mockRejectedValue(error);

      await showInbox(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(res.render).not.toHaveBeenCalled();
    });

    it("redirects on model client errors", async () => {
      mocks.listMyConversations.mockRejectedValue(
        Object.assign(new Error("Member unavailable."), { status: 403 }),
      );

      await showInbox(req, res, next);

      expect(req.flash).toHaveBeenCalledWith("error", "Member unavailable.");
      expect(res.redirect).toHaveBeenCalledWith("/dashboard");
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe("openMemberConversation", () => {
    it("creates or retrieves a conversation and redirects to it", async () => {
      req.params.memberId = MEMBER_ID;
      mocks.createOrGetConversation.mockResolvedValue({
        id: CONVERSATION_ID,
      });

      await openMemberConversation(req, res, next);

      expect(mocks.createOrGetConversation).toHaveBeenCalledWith(
        USER_ID,
        MEMBER_ID,
      );
      expect(res.redirect).toHaveBeenCalledWith(
        `/messages/${CONVERSATION_ID}`,
      );
    });

    it("rejects malformed member IDs", async () => {
      req.params.memberId = "not-a-uuid";

      await openMemberConversation(req, res, next);

      expect(mocks.createOrGetConversation).not.toHaveBeenCalled();
      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "Invalid member profile.",
      );
      expect(res.redirect).toHaveBeenCalledWith("/directory");
    });

    it("handles unavailable members without exposing internal errors", async () => {
      req.params.memberId = MEMBER_ID;
      mocks.createOrGetConversation.mockRejectedValue(
        Object.assign(new Error("Member unavailable."), { status: 404 }),
      );

      await openMemberConversation(req, res, next);

      expect(req.flash).toHaveBeenCalledWith("error", "Member unavailable.");
      expect(res.redirect).toHaveBeenCalledWith("/directory");
    });

    it("forwards unexpected errors", async () => {
      req.params.memberId = MEMBER_ID;
      const error = new Error("Database unavailable.");
      mocks.createOrGetConversation.mockRejectedValue(error);

      await openMemberConversation(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe("showConversation", () => {
    it("renders a conversation and its messages for a participant", async () => {
      req.params.conversationId = CONVERSATION_ID;

      const conversation = {
        id: CONVERSATION_ID,
        peer_name: "Member One",
      };
      const conversations = [conversation];
      const messages = [{ id: "message-1", body: "Hello" }];

      mocks.listMyConversations.mockResolvedValue(conversations);
      mocks.listConversationMessages.mockResolvedValue(messages);

      await showConversation(req, res, next);

      expect(mocks.listMyConversations).toHaveBeenCalledWith(USER_ID);
      expect(mocks.listConversationMessages).toHaveBeenCalledWith(
        CONVERSATION_ID,
        USER_ID,
      );
      expect(res.render).toHaveBeenCalledWith(
        "messages/conversation",
        expect.objectContaining({
          title: "Conversation with Member One",
          layout: "layouts/app",
          messagePage: true,
          conversation,
          messages,
          currentUserId: USER_ID,
        }),
      );
    });

    it("rejects malformed conversation IDs", async () => {
      req.params.conversationId = "invalid";

      await showConversation(req, res, next);

      expect(mocks.listMyConversations).not.toHaveBeenCalled();
      expect(mocks.listConversationMessages).not.toHaveBeenCalled();
      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "Invalid conversation.",
      );
      expect(res.redirect).toHaveBeenCalledWith("/messages");
    });

    it("does not render a conversation absent from the user's inbox", async () => {
      req.params.conversationId = CONVERSATION_ID;
      mocks.listMyConversations.mockResolvedValue([]);

      await showConversation(req, res, next);

      expect(mocks.listConversationMessages).not.toHaveBeenCalled();
      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "Conversation not found.",
      );
      expect(res.redirect).toHaveBeenCalledWith("/messages");
      expect(res.render).not.toHaveBeenCalled();
    });

    it("forwards unexpected errors", async () => {
      req.params.conversationId = CONVERSATION_ID;
      const error = new Error("Database unavailable.");
      mocks.listMyConversations.mockRejectedValue(error);

      await showConversation(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe("postConversationMessage", () => {
    it("sends the submitted message and redirects to the conversation", async () => {
      req.params.conversationId = CONVERSATION_ID;
      req.body.body = "Hello there.";

      mocks.sendConversationMessage.mockResolvedValue({
        id: "message-1",
      });

      await postConversationMessage(req, res, next);

      expect(mocks.sendConversationMessage).toHaveBeenCalledWith(
        CONVERSATION_ID,
        USER_ID,
        "Hello there.",
      );
      expect(res.redirect).toHaveBeenCalledWith(
        `/messages/${CONVERSATION_ID}`,
      );
    });

    it("rejects malformed conversation IDs", async () => {
      req.params.conversationId = "invalid";

      await postConversationMessage(req, res, next);

      expect(mocks.sendConversationMessage).not.toHaveBeenCalled();
      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "Invalid conversation.",
      );
      expect(res.redirect).toHaveBeenCalledWith("/messages");
    });

    it("redirects with a validation message when the model rejects a message", async () => {
      req.params.conversationId = CONVERSATION_ID;
      req.body.body = " ";

      mocks.sendConversationMessage.mockRejectedValue(
        Object.assign(new Error("Message cannot be empty."), { status: 400 }),
      );

      await postConversationMessage(req, res, next);

      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "Message cannot be empty.",
      );
      expect(res.redirect).toHaveBeenCalledWith(
        `/messages/${CONVERSATION_ID}`,
      );
    });

    it("forwards unexpected sending errors", async () => {
      req.params.conversationId = CONVERSATION_ID;
      req.body.body = "Hello.";

      const error = new Error("Database unavailable.");
      mocks.sendConversationMessage.mockRejectedValue(error);

      await postConversationMessage(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
    });
  });
});
