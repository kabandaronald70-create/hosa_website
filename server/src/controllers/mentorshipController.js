import {
  getMentorPublicById,
  createRequest,
  getRequestById,
  setRequestStatus,
  listMyRequests,
} from "../models/mentorshipModel.js";
import { logger } from "../utils/logger.js";
import {
  notifyMentorshipAccepted,
  notifyMentorshipDeclined,
} from "../services/notificationsService.js";

export function showNewRequestForm(req, res, next) {
  getMentorPublicById(req.query.mentor)
    .then((mentor) => {
      if (!mentor) {
        req.flash("error", "Mentor not found or not accepting requests.");
        return res.redirect("/directory");
      }
      res.render("mentorship/request-new", {
        title: `Request mentorship from ${mentor.display_name || mentor.first_name}`,
        mentor,
        values: {},
        fieldErrors: {},
        layout: "layouts/app", // ← Added
      });
    })
    .catch(next);
}

export async function submitNewRequest(req, res, next) {
  try {
    const mentorId = req.body.mentor_id;
    const mentor = await getMentorPublicById(mentorId);
    if (!mentor) {
      req.flash("error", "Mentor not found.");
      return res.redirect("/directory");
    }

    const fieldOfInterest = (req.body.field_of_interest || "")
      .trim()
      .slice(0, 200);
    const goals = (req.body.goals || "").trim().slice(0, 2000);

    const fieldErrors = {};
    if (!fieldOfInterest)
      fieldErrors.field_of_interest =
        "Describe the area you want mentorship in.";
    if (goals.length < 20)
      fieldErrors.goals =
        "Please write at least 20 characters about your goals.";

    if (Object.keys(fieldErrors).length > 0) {
      return res.status(400).render("mentorship/request-new", {
        title: `Request mentorship from ${mentor.display_name || mentor.first_name}`,
        mentor,
        values: req.body,
        fieldErrors,
        layout: "layouts/app", // ← Added
      });
    }

    await createRequest({
      requesterId: req.user.id,
      mentorId,
      fieldOfInterest,
      goals,
    });
    req.flash("success", "Mentorship request sent.");
    res.redirect("/dashboard/mentorship/requests");
  } catch (err) {
    if (err.status === 409 || err.status === 400) {
      req.flash("error", err.message);
      return res.redirect("/directory");
    }
    logger.error({ err }, "Mentorship request failed");
    next(err);
  }
}

export async function showMyRequests(req, res, next) {
  try {
    const { sent, received } = await listMyRequests(req.user.id);
    res.render("mentorship/requests-list", {
      title: "Mentorship requests",
      sent,
      received,
      layout: "layouts/app", // ← Added
    });
  } catch (err) {
    next(err);
  }
}

export async function actionAccept(req, res, next) {
  return transition(
    req,
    res,
    next,
    "accepted",
    "mentor",
    "Accepted.",
  );
}

export async function actionDecline(req, res, next) {
  return transition(
    req,
    res,
    next,
    "declined",
    "mentor",
    "Declined.",
  );
}

export async function actionCancel(req, res, next) {
  return transition(
    req,
    res,
    next,
    "cancelled",
    "requester",
    "Cancelled.",
  );
}

export async function actionComplete(req, res, next) {
  return transition(
    req,
    res,
    next,
    "completed",
    "participant",
    "Mentorship marked as completed.",
  );
}

async function transition(req, res, next, nextStatus, owner, successMsg) {
  try {
    const request = await getRequestById(req.params.id);

    if (!request) {
      req.flash("error", "Request not found.");
      return res.redirect("/dashboard/mentorship/requests");
    }

    const isOwner =
      owner === "mentor"
        ? request.mentor_user_id === req.user.id
        : owner === "requester"
          ? request.requester_user_id === req.user.id
          : request.requester_user_id === req.user.id ||
            request.mentor_user_id === req.user.id;

    if (!isOwner) {
      req.flash("error", "You do not have permission to do that.");
      return res.redirect("/dashboard/mentorship/requests");
    }

    if (
      ["accepted", "declined"].includes(nextStatus) &&
      request.status !== "pending"
    ) {
      req.flash("error", "Only pending requests can be accepted or declined.");
      return res.redirect("/dashboard/mentorship/requests");
    }

    if (
      nextStatus === "cancelled" &&
      !["pending", "accepted"].includes(request.status)
    ) {
      req.flash("error", "This request can no longer be cancelled.");
      return res.redirect("/dashboard/mentorship/requests");
    }

    if (nextStatus === "completed" && request.status !== "accepted") {
      req.flash("error", "Only accepted mentorship requests can be completed.");
      return res.redirect("/dashboard/mentorship/requests");
    }

    const updatedRequest = await setRequestStatus({
      id: request.id,
      nextStatus,
      actorId: req.user.id,
    });

    if (!updatedRequest) {
      req.flash(
        "error",
        "This request has already changed or the action is no longer permitted. Please refresh and try again.",
      );
      return res.redirect("/dashboard/mentorship/requests");
    }

    const mentorName =
      req.profile?.display_name ||
      `${req.profile?.first_name || ""} ${req.profile?.last_name || ""}`.trim() ||
      "Your mentor";

    if (nextStatus === "accepted") {
      await notifyMentorshipAccepted({
        requesterId: request.requester_user_id,
        mentorName,
      });
    } else if (nextStatus === "declined") {
      await notifyMentorshipDeclined({
        requesterId: request.requester_user_id,
        mentorName,
      });
    }

    req.flash("success", successMsg);
    res.redirect("/dashboard/mentorship/requests");
  } catch (err) {
    next(err);
  }
}