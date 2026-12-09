function normalizeRole(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function getSystemRoles(req) {
  return (req.userRoles || []).map(normalizeRole);
}

function hasExecutiveAppointment(req, officeTitle) {
  return (req.leadershipAppointments || []).some(
    (appointment) =>
      appointment?.category === "Executive Committee" &&
      appointment?.office_title?.trim() === officeTitle,
  );
}

function denyAccess(req, res, message) {
  req.flash("error", message);
  return res.redirect("/dashboard");
}

/**
 * Publicity Dashboard:
 * Super Admin, Executive Committee Chairperson and
 * Executive Committee Publicity receive content-management access.
 *
 * Expense access is deliberately excluded from this middleware.
 */
export function requirePublicityDashboardAccess(req, res, next) {
  const isSuperAdmin = getSystemRoles(req).includes("super_admin");
  const isChairperson = hasExecutiveAppointment(req, "Chairperson");
  const isPublicity = hasExecutiveAppointment(req, "Publicity");

  if (isSuperAdmin || isChairperson || isPublicity) {
    return next();
  }

  return denyAccess(
    req,
    res,
    "Access denied. The Publicity Dashboard is restricted to the Publicity leadership office, Executive Chairperson and Super Admin.",
  );
}

/**
 * Publicity expense requests:
 * Only the active Executive Committee Publicity appointee may
 * access the Publicity Dashboard expense feature.
 *
 * Chairperson and Super Admin deliberately receive no exception.
 */
export function requirePublicityExpenseAccess(req, res, next) {
  if (hasExecutiveAppointment(req, "Publicity")) {
    return next();
  }

  return denyAccess(
    req,
    res,
    "Access denied. Publicity expense requests are restricted to the active Executive Committee Publicity appointee.",
  );
}
