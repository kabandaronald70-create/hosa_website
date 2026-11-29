export function requireApproved(req, res, next) {
  if (!req.user) {
    return res.redirect("/login");
  }

  const isApprovedActiveMember =
    req.user.status === "active" &&
    req.user.membership_approved_at != null;

  if (!isApprovedActiveMember) {
    return res.redirect("/pending-approval");
  }

  next();
}
