import { query } from "../config/db.js";
import {
  getProfileByUserId,
  profileCompletion,
} from "../models/profileModel.js";
import { listMyUpcomingRsvps } from "../models/rsvpModel.js";
import { listMyRequests } from "../models/mentorshipModel.js";
import { listOnlineMembers } from "../models/directoryModel.js";
import {
  getFinancialSummary,
  getPublicExpenseDetailsById,
  listPublicExpenseSummaries,
  listPublicCompletedExpenseSummaries,
} from "../models/financeModel.js";
import { listMySavedEnriched } from "../models/savedItemModel.js";

export async function showDashboard(req, res, next) {
  try {
    const [
      profile,
      rsvps,
      requests,
      saved,
      onlineMembers,
    ] = await Promise.all([
      getProfileByUserId(req.user.id),
      listMyUpcomingRsvps(req.user.id, 5),
      listMyRequests(req.user.id),
      listMySavedEnriched(req.user.id),
      listOnlineMembers(req.user.id),
    ]);

    const completion = profileCompletion(profile);

    const activeMentorship =
      requests.received.filter((r) => r.status === "pending").length +
      requests.sent.filter((r) => ["pending", "accepted"].includes(r.status))
        .length;

    res.render("dashboard", {
      title: "Dashboard — HOSA",
      completion,
      rsvps,
      activeMentorship,
      savedEvents: saved.events,
      onlineMembers,
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

export async function showFinancialStatus(req, res, next) {
  try {
    const finance = await getFinancialSummary();

    return res.render("member/financial-status", {
      title: "HOSA Financial Status — HOSA",
      finance,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}

export async function showPublicExpenseList(req, res, next) {
  try {
    const expenses = await listPublicExpenseSummaries({ limit: 100 });

    return res.render("member/expense-list", {
      title: "Active Expense Requests — HOSA",
      heading: "Active Expense Requests",
      description: "Review expense requests that are still in progress.",
      expenses,
      completed: false,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}

export async function showCompletedExpenseList(req, res, next) {
  try {
    const expenses = await listPublicCompletedExpenseSummaries({ limit: 100 });

    return res.render("member/expense-list", {
      title: "Completed Expense Requests — HOSA",
      heading: "Completed Expense Requests",
      description: "Review expense requests that have been paid and closed.",
      expenses,
      completed: true,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}
export async function showPublicExpenseDetail(req, res, next) {
  try {
    const expense = await getPublicExpenseDetailsById(req.params.id);

    if (!expense) {
      return res.status(404).render("public/404", {
        title: "Expense Request Not Found",
        layout: "layouts/app",
      });
    }

    return res.render("member/expense-detail", {
      title: `${expense.title} — Expense Request`,
      expense,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}

export async function showPendingApproval(req, res, next) {
  try {
    const result = await query(`
      SELECT DISTINCT
        u.email,
        mp.first_name,
        mp.last_name,
        mp.phone
      FROM users u
      JOIN user_roles ur ON u.id = ur.user_id
      JOIN roles r ON ur.role_id = r.id
      LEFT JOIN member_profiles mp ON u.id = mp.user_id
      WHERE r.name IN ('admin', 'super_admin')
      AND u.status = 'active'
      ORDER BY mp.first_name ASC
    `);

    res.render("pending-approval", {
      title: "Pending Approval — HOSA",
      user: req.user,
      profile: req.profile,
      admins: result.rows,
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}
