export function requireApprovedApi(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Authentication required." });
  }

  const isApprovedActiveMember =
    req.user.status === "active" &&
    req.user.membership_approved_at != null;

  if (!isApprovedActiveMember) {
    return res.status(403).json({
      error: "Active approved HOSA membership is required.",
    });
  }

  next();
}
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
