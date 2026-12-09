import { describe, it, expect } from "vitest";

import {
  AUDIT_ACTIONS,
  getEventStatusAuditAction,
} from "../src/services/auditActions.js";

describe("getEventStatusAuditAction", () => {
  it("records an event being published", () => {
    expect(
      getEventStatusAuditAction("draft", "published"),
    ).toBe(AUDIT_ACTIONS.EVENT_PUBLISH);
  });

  it("records an event being unpublished", () => {
    expect(
      getEventStatusAuditAction("published", "draft"),
    ).toBe(AUDIT_ACTIONS.EVENT_UNPUBLISH);
  });

  it("records an event being cancelled", () => {
    expect(
      getEventStatusAuditAction("published", "cancelled"),
    ).toBe(AUDIT_ACTIONS.EVENT_CANCEL);
  });

  it("records an event being archived", () => {
    expect(
      getEventStatusAuditAction("published", "archived"),
    ).toBe(AUDIT_ACTIONS.EVENT_ARCHIVE);
  });

  it("records other status changes as event updates", () => {
    expect(
      getEventStatusAuditAction("draft", "draft"),
    ).toBe(AUDIT_ACTIONS.EVENT_UPDATE);
  });
});
