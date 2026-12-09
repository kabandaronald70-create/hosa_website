import {
  listMyAttendanceEvents,
  getEventAttendance,
  setEventAttendance,
} from "../models/eventAttendanceModel.js";

function attendanceRedirectPath(req, leadership = false) {
  return leadership
    ? `/admin/events/${req.params.eventId || req.params.id}/attendance`
    : `/dashboard/my-events/${req.params.eventId}/attendance`;
}

function requestMetadata(req) {
  return {
    actorUserId: req.user.id,
    actorEmail: req.user.email || null,
    ipAddress: req.ip || null,
    userAgent: req.get("user-agent") || null,
  };
}

export async function showAdminEventAttendance(req, res, next) {
  try {
    const attendance = await getEventAttendance(req.params.eventId);

    if (!attendance) {
      return res.status(404).send("Event not found.");

    }

    return res.render("admin/event-attendance", {
      title: `Attendance: ${attendance.event.title}`,
      ...attendance,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}

export async function actionMarkAdminEventAttendance(req, res, next) {
  const redirectPath = attendanceRedirectPath(req, true);

  try {
    const result = await setEventAttendance({
      eventId: req.params.eventId,
      attendeeUserId: req.body.attendeeUserId,
      status: req.body.status,
      ...requestMetadata(req),
    });

    if (!result) {
      req.flash("error", "Event or eligible attendee not found.");
      return res.redirect(redirectPath);
    }

    req.flash("success", "Attendance record saved.");
    return res.redirect(redirectPath);
  } catch (err) {
    if (err.message === "Invalid attendance status.") {
      req.flash("error", err.message);
      return res.redirect(redirectPath);
    }

    return next(err);
  }
}

export async function showMyAttendanceEvents(req, res, next) {
  try {
    const events = await listMyAttendanceEvents(req.user.id);

    return res.render("member/my-event-attendance-list", {
      title: "My Event Attendance",
      events,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}

export async function showMyEventAttendance(req, res, next) {
  try {
    const attendance = await getEventAttendance(
      req.params.eventId,
      req.user.id,
    );

    if (!attendance) {
      return res.status(404).send("Event not found.");

    }

    return res.render("member/my-event-attendance", {
      title: `Attendance: ${attendance.event.title}`,
      ...attendance,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}

export async function actionMarkMyEventAttendance(req, res, next) {
  const redirectPath = attendanceRedirectPath(req);

  try {
    const result = await setEventAttendance({
      eventId: req.params.eventId,
      attendeeUserId: req.body.attendeeUserId,
      status: req.body.status,
      submitterId: req.user.id,
      ...requestMetadata(req),
    });

    if (!result) {
      req.flash(
        "error",
        "Event or eligible attendee not found. You can only manage attendance for your own published events.",
      );
      return res.redirect(redirectPath);
    }

    req.flash("success", "Attendance record saved.");
    return res.redirect(redirectPath);
  } catch (err) {
    if (err.message === "Invalid attendance status.") {
      req.flash("error", err.message);
      return res.redirect(redirectPath);
    }

    return next(err);
  }
}