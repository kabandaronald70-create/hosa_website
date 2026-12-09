import {
  listEventSubmissionReviewQueue,
  getEventSubmissionForReviewer,
  startEventSubmissionReview,
  requestEventSubmissionChanges,
  rejectEventSubmission,
  approveAndPublishEventSubmission,
} from "../models/eventSubmissionModel.js";

const QUEUE_PATH = "/admin/event-submissions";

function reviewPath(id) {
  return `${QUEUE_PATH}/${encodeURIComponent(id)}`;
}

function flashReviewError(req, error) {
  switch (error) {
    case "REVIEWER_NOT_AUTHORIZED":
      req.flash("error", "You are not authorised to review event submissions.");
      return;
    case "CANNOT_REVIEW_OWN_SUBMISSION":
      req.flash("error", "You cannot review your own event submission.");
      return;
    case "REVIEWER_ALREADY_DECIDED":
      req.flash(
        "error",
        "You have already made a decision on this submission in the current review cycle.",
      );
      return;
    case "INVALID_STATUS":
      req.flash(
        "error",
        "This submission is no longer available for that review action.",
      );
      return;
    default:
      req.flash("error", "The review action could not be completed.");
  }
}

function hasReviewerDecidedInCurrentCycle(history, reviewerUserId) {
  const entries = Array.isArray(history) ? history : [];
  let latestResubmissionIndex = -1;

  for (let index = 0; index < entries.length; index += 1) {
    if (entries[index].action === "resubmitted") {
      latestResubmissionIndex = index;
    }
  }

  const substantiveActions = new Set(["changes_requested", "approved", "rejected"]);

  return entries.slice(latestResubmissionIndex + 1).some(
    (entry) =>
      entry.reviewer_user_id === reviewerUserId &&
      substantiveActions.has(entry.action),
  );
}

function requireReviewText(value, label, req) {
  const text = typeof value === "string" ? value.trim() : "";

  if (!text) {
    req.flash("error", `${label} is required.`);
    return null;
  }

  if (text.length > 3000) {
    req.flash("error", `${label} must not exceed 3,000 characters.`);
    return null;
  }

  return text;
}

export async function showEventSubmissionReviewQueue(req, res, next) {
  try {
    const result = await listEventSubmissionReviewQueue(req.user.id);

    if (result.error) {
      return res.status(403).send("You are not authorised to review event submissions.");
    }

    return res.render("admin/event-submissions", {
      title: "Event Submissions — Review Queue",
      submissions: result.submissions,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}

export async function showEventSubmissionReview(req, res, next) {
  try {
    const submission = await getEventSubmissionForReviewer(
      req.params.id,
      req.user.id,
    );

    if (submission?.error === "REVIEWER_NOT_AUTHORIZED") {
      return res.status(403).send("You are not authorised to review event submissions.");
    }

    if (!submission) {
      return res.status(404).send("Event submission not found.");
    }

    const reviewerAlreadyDecided = hasReviewerDecidedInCurrentCycle(
      submission.history,
      req.user.id,
    );

    return res.render("admin/event-submission-review", {
      title: `${submission.title} — Event Submission Review`,
      submission,
      reviewerUserId: req.user.id,
      reviewerAlreadyDecided,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}

export async function actionStartEventSubmissionReview(req, res, next) {
  try {
    const result = await startEventSubmissionReview(
      req.params.id,
      req.user.id,
    );

    if (!result || result.error) {
      if (!result) {
        req.flash("error", "Event submission not found.");
      } else {
        flashReviewError(req, result.error);
      }
      return res.redirect(QUEUE_PATH);
    }

    req.flash(
      "success",
      "Review started. Other authorised reviewers may still review this submission.",
    );
    return res.redirect(reviewPath(req.params.id));
  } catch (err) {
    return next(err);
  }
}

export async function actionRequestEventSubmissionChanges(req, res, next) {
  try {
    const comments = requireReviewText(
      req.body?.comments,
      "Review feedback",
      req,
    );

    if (!comments) {
      return res.redirect(reviewPath(req.params.id));
    }

    const result = await requestEventSubmissionChanges(
      req.params.id,
      req.user.id,
      comments,
    );

    if (!result || result.error) {
      if (!result) {
        req.flash("error", "Event submission not found.");
      } else {
        flashReviewError(req, result.error);
      }
      return res.redirect(reviewPath(req.params.id));
    }

    req.flash("success", "Changes requested. The submitter can now update and resubmit the event.");
    return res.redirect(QUEUE_PATH);
  } catch (err) {
    return next(err);
  }
}

export async function actionRejectEventSubmission(req, res, next) {
  try {
    const reason = requireReviewText(
      req.body?.reason,
      "Rejection reason",
      req,
    );

    if (!reason) {
      return res.redirect(reviewPath(req.params.id));
    }

    const result = await rejectEventSubmission(
      req.params.id,
      req.user.id,
      reason,
    );

    if (!result || result.error) {
      if (!result) {
        req.flash("error", "Event submission not found.");
      } else {
        flashReviewError(req, result.error);
      }
      return res.redirect(reviewPath(req.params.id));
    }

    req.flash("success", "Event submission rejected.");
    return res.redirect(QUEUE_PATH);
  } catch (err) {
    return next(err);
  }
}

export async function actionApproveEventSubmission(req, res, next) {
  try {
    const result = await approveAndPublishEventSubmission(
      req.params.id,
      req.user.id,
    );

    if (!result || result.error) {
      if (!result) {
        req.flash("error", "Event submission not found.");
      } else {
        flashReviewError(req, result.error);
      }
      return res.redirect(reviewPath(req.params.id));
    }

    req.flash(
      "success",
      `Event "${result.event.title}" approved and published successfully.`,
    );

    return res.redirect(`/events/${encodeURIComponent(result.event.slug)}`);
  } catch (err) {
    return next(err);
  }
}
