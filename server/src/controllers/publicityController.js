import {
  listPublicityExpenses,
  getPublicityExpenseById,
  listPublicityExpenseApprovalHistory,
} from "../models/financeModel.js";

import { listPublicityActivity } from "../models/adminModel.js";

export async function showPublicityDashboard(req, res) {
  const appointments = req.leadershipAppointments || [];

  const isPublicity = appointments.some(
    (appointment) =>
      appointment?.category === "Executive Committee" &&
      appointment?.office_title?.trim() === "Publicity",
  );

  res.render("admin/publicity-dashboard", {
    title: "Publicity Dashboard — HOSA",
    canManagePublicityExpenses: isPublicity,
    layout: "layouts/app",
  });
}

export async function showPublicityExpenses(req, res, next) {
  try {
    const expenses = await listPublicityExpenses({ limit: 50 });

    return res.render("admin/publicity-expenses", {
      title: "Publicity Expense Requests — HOSA",
      expenses,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}

export async function showPublicityExpenseDetail(req, res, next) {
  try {
    const expense = await getPublicityExpenseById(req.params.id);

    if (!expense) {
      req.flash("error", "Publicity expense request was not found.");
      return res.redirect("/admin/publicity/expenses");
    }

    const history = await listPublicityExpenseApprovalHistory({
      expenseId: expense.id,
    });

    return res.render("admin/publicity-expense-detail", {
      title: `${expense.title} — Publicity Expense`,
      expense,
      history,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}
export async function showPublicityActivity(req, res, next) {
  try {
    const requestedPage = Number.parseInt(req.query.page, 10);
    const page =
      Number.isInteger(requestedPage) && requestedPage > 0
        ? requestedPage
        : 1;

    const activity = await listPublicityActivity({
      page,
      limit: 25,
    });

    return res.render("admin/publicity-activity", {
      title: "Publicity Activity Log — HOSA",
      activity,
      layout: "layouts/app",
    });
  } catch (err) {
    return next(err);
  }
}
