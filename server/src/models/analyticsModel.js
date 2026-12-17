import { query } from "../config/db.js";

// --- Membership Analytics ---
export async function getMembershipStats() {
  const result = await query(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (
        WHERE membership_approved_at IS NOT NULL
      )::int AS approved,
      COUNT(*) FILTER (
        WHERE membership_approved_at IS NULL
          AND status = 'active'
      )::int AS pending
    FROM users
  `);

  return {
    total: result.rows[0].total,
    approved: result.rows[0].approved,
    pending: result.rows[0].pending,
  };
}

// --- Financial Analytics ---
export async function getFinancialStats() {
  const result = await query(`
    SELECT
      COALESCE((
        SELECT SUM(amount) FROM contributions
        WHERE status = 'verified'
      ), 0) AS total_income,
      COALESCE((
        SELECT SUM(amount) FROM expenses
        WHERE status IN ('approved', 'paid')
      ), 0) AS total_expenses
  `);

  const row = result.rows[0];
  const totalIncome = Number(row.total_income);
  const totalExpenses = Number(row.total_expenses);

  return {
    totalIncome,
    totalExpenses,
    netBalance: totalIncome - totalExpenses,
  };
}

// --- Project Analytics ---
export async function getProjectStats() {
  const result = await query(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (
        WHERE status IN ('approved', 'in_progress')
      )::int AS active,
      COUNT(*) FILTER (
        WHERE status = 'completed'
      )::int AS completed
    FROM projects
  `);

  return {
    total: result.rows[0].total,
    active: result.rows[0].active,
    completed: result.rows[0].completed,
  };
}

// --- Regional Reports Analytics ---
export async function getRegionalStats() {
  const result = await query(`
    SELECT
      COUNT(*)::int AS total_reports,
      COUNT(*) FILTER (
        WHERE status = 'pending'
      )::int AS pending_reports,
      COUNT(*) FILTER (
        WHERE status = 'reviewed'
      )::int AS reviewed_reports
    FROM regional_reports
  `);

  return {
    totalReports: result.rows[0].total_reports,
    pendingReports: result.rows[0].pending_reports,
    reviewedReports: result.rows[0].reviewed_reports,
  };
}

// --- Business Analytics ---
export async function getBusinessStats() {
  const result = await query(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (
        WHERE status = 'approved'
      )::int AS approved
    FROM businesses
  `);

  return {
    total: result.rows[0].total,
    approved: result.rows[0].approved,
  };
}

// --- Engagement Analytics ---
export async function getEngagementStats() {
  const result = await query(`
    SELECT
      (SELECT COUNT(*)::int FROM events) AS events,
      (SELECT COUNT(*)::int FROM stories) AS stories,
      (SELECT COUNT(*)::int FROM opportunities) AS opportunities
  `);

  return {
    events: result.rows[0].events,
    stories: result.rows[0].stories,
    opportunities: result.rows[0].opportunities,
  };
}
