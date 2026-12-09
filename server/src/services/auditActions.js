export const AUDIT_ACTIONS = Object.freeze({
  // Members
  MEMBER_VERIFY: "member.verify",
  MEMBER_UNVERIFY: "member.unverify",
  MEMBER_SUSPEND: "member.suspend",
  MEMBER_REACTIVATE: "member.reactivate",

  // Stories
  STORY_APPROVE: "story.approve",
  STORY_REJECT: "story.reject",
  STORY_ARCHIVE: "story.archive",

  // Opportunities
  OPPORTUNITY_APPROVE: "opportunity.approve",
  OPPORTUNITY_REJECT: "opportunity.reject",
  OPPORTUNITY_ARCHIVE: "opportunity.archive",

  // Events
  EVENT_CREATE: "event.create",
  EVENT_UPDATE: "event.update",
  EVENT_PUBLISH: "event.publish",
  EVENT_UNPUBLISH: "event.unpublish",
  EVENT_CANCEL: "event.cancel",
  EVENT_ARCHIVE: "event.archive",
  EVENT_ATTENDANCE_MARK: "event.attendance.mark",
  EVENT_SUPPORTING_DOCUMENT_DOWNLOAD: "event.supporting_document.download",
  EVENT_SUBMISSION_REVIEW_DOCUMENT_DOWNLOAD: "event_submission.review_document.download",
  EVENT_SUBMISSION_MEMBER_DOCUMENT_DOWNLOAD: "event_submission.member_document.download",

  // Publicity campaigns
  CAMPAIGN_CREATE: "campaign.create",
  CAMPAIGN_UPDATE: "campaign.update",
  CAMPAIGN_DELETE: "campaign.delete",
  CAMPAIGN_BUSINESS_ADD: "campaign.business_add",
  CAMPAIGN_BUSINESS_REMOVE: "campaign.business_remove",
});

/**
 * Resolve the audit action for an event status transition.
 */
export function getEventStatusAuditAction(previousStatus, nextStatus) {
  if (nextStatus === "published") {
    return AUDIT_ACTIONS.EVENT_PUBLISH;
  }

  if (previousStatus === "published" && nextStatus === "draft") {
    return AUDIT_ACTIONS.EVENT_UNPUBLISH;
  }

  if (nextStatus === "cancelled") {
    return AUDIT_ACTIONS.EVENT_CANCEL;
  }

  if (nextStatus === "archived") {
    return AUDIT_ACTIONS.EVENT_ARCHIVE;
  }

  return AUDIT_ACTIONS.EVENT_UPDATE;
}
