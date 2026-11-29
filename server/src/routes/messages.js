import { Router } from "express";
import {
  showInbox,
  openMemberConversation,
  showConversation,
  postConversationMessage,
} from "../controllers/messageController.js";

const router = Router();

router.get("/", showInbox);
router.get("/new/:memberId", openMemberConversation);
router.get("/:conversationId", showConversation);
router.post("/:conversationId", postConversationMessage);

export default router;
