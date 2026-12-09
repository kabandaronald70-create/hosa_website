import {
  findUserById,
  getRolesForUser,
  getProfileForUser,
} from "../models/userModel.js";
import { logger } from "../utils/logger.js";
import { countUnread } from "../models/notificationModel.js";
import { countAnnouncementBadge } from "../models/announcementModel.js";
import { query } from "../config/db.js";

export async function currentUser(req, res, next) {
  res.locals.currentUser = null;
  res.locals.currentUserRoles = [];
  res.locals.currentProfile = null;
  res.locals.isAuthenticated = false;
  res.locals.currentLeadershipRoles = [];
  res.locals.currentLeadershipAppointments = [];
  req.user = null;
  req.userRoles = [];
  req.profile = null;
  req.leadershipRoles = [];
  req.leadershipAppointments = [];

  try {
    if (!req.session?.userId) {
      res.locals.activeAnnouncements = await countAnnouncementBadge();
      return next();
    }

    const user = await findUserById(req.session.userId);

    if (!user || ["suspended", "deactivated"].includes(user.status)) {
      req.session.userId = null;
      res.locals.activeAnnouncements = await countAnnouncementBadge();
      return next();
    }

    const [roles, profile, unread, unreadAnnouncements, leadershipRes] =
      await Promise.all([
        getRolesForUser(user.id),
        getProfileForUser(user.id),
        countUnread(user.id),
        countAnnouncementBadge(user.id),
        query(
          `SELECT office_title, category
   FROM leadership_roles
   WHERE user_id = $1
     AND status = 'active'
     AND (term_start IS NULL OR term_start <= CURRENT_DATE)
     AND (term_end IS NULL OR term_end >= CURRENT_DATE)`,
          [user.id],
        ),
      ]);

    const leadershipAppointments = leadershipRes.rows
      .map((row) => ({
        office_title: row.office_title?.trim(),
        category: row.category?.trim(),
      }))
      .filter((appointment) => appointment.office_title && appointment.category);

    const leadershipRoles = leadershipAppointments.map(
      (appointment) => appointment.office_title,
    );

    req.user = user;
    req.userRoles = roles;
    req.profile = profile;
    req.leadershipRoles = leadershipRoles;
    req.leadershipAppointments = leadershipAppointments;

    res.locals.currentUser = user;
    res.locals.currentUserRoles = roles;
    res.locals.currentProfile = profile;
    res.locals.isAuthenticated = true;
    res.locals.unreadNotifications = unread;
    res.locals.activeAnnouncements = unreadAnnouncements;
    res.locals.currentLeadershipRoles = leadershipRoles;
    res.locals.currentLeadershipAppointments = leadershipAppointments;
  } catch (err) {
    logger.error({ err }, "Failed to load current user; treating as guest");
  }

  next();
}
