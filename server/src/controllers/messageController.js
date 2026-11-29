import { z } from "zod";
import {
  createOrGetConversation,
  listMyConversations,
  listConversationMessages,
  sendConversationMessage,
} from "../models/memberInteractionModel.js";

const uuidSchema = z.uuid();

function validId(value) {
  return uuidSchema.safeParse(value);
}

function handlePageError(err, req, res, next, fallback) {
  if (err.status && err.status < 500) {
    req.flash("error", err.message || "The messaging request could not be completed.");
    return res.redirect(fallback);
  }

  return next(err);
}

export async function showInbox(req, res, next) {
  try {
    const conversations = await listMyConversations(req.user.id);

    return res.render("messages/inbox", {
      title: "Private Messages",
      layout: "layouts/app",
      messagePage: true,
      conversations,
    });
  } catch (err) {
    return handlePageError(err, req, res, next, "/dashboard");
  }
}

export async function openMemberConversation(req, res, next) {
  const parsed = validId(req.params.memberId);

  if (!parsed.success) {
    req.flash("error", "Invalid member profile.");
    return res.redirect("/directory");
  }

  try {
    const conversation = await createOrGetConversation(
      req.user.id,
      parsed.data,
    );

    return res.redirect(`/messages/${conversation.id}`);
  } catch (err) {
    return handlePageError(err, req, res, next, "/directory");
  }
}

export async function showConversation(req, res, next) {
  const parsed = validId(req.params.conversationId);

  if (!parsed.success) {
    req.flash("error", "Invalid conversation.");
    return res.redirect("/messages");
  }

  try {
    const conversations = await listMyConversations(req.user.id);
    const conversation = conversations.find(
      (item) => item.id === parsed.data,
    );

    if (!conversation) {
      req.flash("error", "Conversation not found.");
      return res.redirect("/messages");
    }

    const messages = await listConversationMessages(
      parsed.data,
      req.user.id,
    );

    return res.render("messages/conversation", {
      title: `Conversation with ${conversation.peer_name}`,
      layout: "layouts/app",
      messagePage: true,
      conversation,
      messages,
      currentUserId: req.user.id,
    });
  } catch (err) {
    return handlePageError(err, req, res, next, "/messages");
  }
}

export async function postConversationMessage(req, res, next) {
  const parsed = validId(req.params.conversationId);

  if (!parsed.success) {
    req.flash("error", "Invalid conversation.");
    return res.redirect("/messages");
  }

  try {
    await sendConversationMessage(
      parsed.data,
      req.user.id,
      req.body?.body,
    );

    return res.redirect(`/messages/${parsed.data}`);
  } catch (err) {
    return handlePageError(err, req, res, next, `/messages/${parsed.data}`);
  }
}
