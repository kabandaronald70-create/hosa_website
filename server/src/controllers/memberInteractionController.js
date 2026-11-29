import { z } from "zod";
import {
  likeMember,
  unlikeMember,
  followMember,
  unfollowMember,
  getMemberInteractionSummary,
} from "../models/memberInteractionModel.js";

const memberIdSchema = z.uuid();

function validateMemberId(req, res) {
  const result = memberIdSchema.safeParse(req.params.id);

  if (!result.success) {
    res.status(400).json({ error: "Invalid member ID." });
    return null;
  }

  return result.data;
}

function isApprovedActiveMember(user) {
  return (
    user?.status === "active" &&
    user?.membership_approved_at != null
  );
}

function requireApprovedMember(req, res) {
  if (!req.user) {
    res.status(401).json({ error: "Authentication required." });
    return false;
  }

  if (!isApprovedActiveMember(req.user)) {
    res.status(403).json({
      error: "An approved, active HOSA membership is required.",
    });
    return false;
  }

  return true;
}

function handleInteractionError(err, res, next) {
  if (err.status && err.status < 500) {
    return res.status(err.status).json({
      error: err.message || "The interaction could not be completed.",
    });
  }

  return next(err);
}

export async function getMemberInteractions(req, res, next) {
  try {
    const memberId = validateMemberId(req, res);
    if (!memberId) return;

    const viewerId = isApprovedActiveMember(req.user)
      ? req.user.id
      : null;

    const interactions = await getMemberInteractionSummary(
      memberId,
      viewerId,
    );

    return res.json({
      ok: true,
      interactions,
    });
  } catch (err) {
    return handleInteractionError(err, res, next);
  }
}

export async function postMemberLike(req, res, next) {
  if (!requireApprovedMember(req, res)) return;

  try {
    const memberId = validateMemberId(req, res);
    if (!memberId) return;

    const result = await likeMember(req.user.id, memberId);

    return res.json({ ok: true, ...result });
  } catch (err) {
    return handleInteractionError(err, res, next);
  }
}

export async function deleteMemberLike(req, res, next) {
  if (!requireApprovedMember(req, res)) return;

  try {
    const memberId = validateMemberId(req, res);
    if (!memberId) return;

    const result = await unlikeMember(req.user.id, memberId);

    return res.json({ ok: true, ...result });
  } catch (err) {
    return handleInteractionError(err, res, next);
  }
}

export async function postMemberFollow(req, res, next) {
  if (!requireApprovedMember(req, res)) return;

  try {
    const memberId = validateMemberId(req, res);
    if (!memberId) return;

    const result = await followMember(req.user.id, memberId);

    return res.json({ ok: true, ...result });
  } catch (err) {
    return handleInteractionError(err, res, next);
  }
}

export async function deleteMemberFollow(req, res, next) {
  if (!requireApprovedMember(req, res)) return;

  try {
    const memberId = validateMemberId(req, res);
    if (!memberId) return;

    const result = await unfollowMember(req.user.id, memberId);

    return res.json({ ok: true, ...result });
  } catch (err) {
    return handleInteractionError(err, res, next);
  }
}