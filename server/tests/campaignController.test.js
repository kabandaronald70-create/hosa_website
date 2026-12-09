import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getActiveCampaign: vi.fn(),
  getCampaignBusinesses: vi.fn(),
  listAllCampaigns: vi.fn(),
  createCampaign: vi.fn(),
  updateCampaign: vi.fn(),
  deleteCampaign: vi.fn(),
  addBusinessToCampaign: vi.fn(),
  removeBusinessFromCampaign: vi.fn(),
  listAllBusinessesForAdmin: vi.fn(),
  auditLog: vi.fn(),
}));

vi.mock("../src/models/campaignModel.js", () => ({
  getActiveCampaign: mocks.getActiveCampaign,
  getCampaignBusinesses: mocks.getCampaignBusinesses,
  listAllCampaigns: mocks.listAllCampaigns,
  createCampaign: mocks.createCampaign,
  updateCampaign: mocks.updateCampaign,
  deleteCampaign: mocks.deleteCampaign,
  addBusinessToCampaign: mocks.addBusinessToCampaign,
  removeBusinessFromCampaign: mocks.removeBusinessFromCampaign,
}));

vi.mock("../src/models/businessModel.js", () => ({
  listAllBusinessesForAdmin: mocks.listAllBusinessesForAdmin,
}));

vi.mock("../src/services/auditService.js", () => ({
  auditLog: mocks.auditLog,
}));

import {
  actionCreateCampaign,
  actionUpdateCampaign,
  actionDeleteCampaign,
  actionToggleCampaignBusiness,
} from "../src/controllers/campaignController.js";

import { AUDIT_ACTIONS } from "../src/services/auditActions.js";

function createMocks({ body = {}, params = { id: "campaign-123" } } = {}) {
  const req = {
    user: { id: "publicity-user-123" },
    body,
    params,
    flash: vi.fn(),
  };

  const res = {
    redirect: vi.fn(),
  };

  return { req, res, next: vi.fn() };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auditLog.mockResolvedValue(undefined);
});

describe("Campaign Controller - Audit Logging", () => {
  it("audits successful campaign creation", async () => {
    const created = {
      id: "campaign-123",
      title: "HOSA Business Week",
    };

    mocks.createCampaign.mockResolvedValue(created);

    const { req, res, next } = createMocks({
      body: {
        title: "HOSA Business Week",
        description: "Promoting member businesses.",
        start_date: "2026-12-01",
        end_date: "2026-12-07",
      },
    });

    await actionCreateCampaign(req, res, next);

    expect(mocks.createCampaign).toHaveBeenCalledWith({
      title: "HOSA Business Week",
      description: "Promoting member businesses.",
      startDate: "2026-12-01",
      endDate: "2026-12-07",
      createdBy: "publicity-user-123",
    });

    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        req,
        action: AUDIT_ACTIONS.CAMPAIGN_CREATE,
        targetType: "campaign",
        targetId: created.id,
        metadata: { title: created.title },
      }),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/campaigns");
    expect(next).not.toHaveBeenCalled();
  });

  it("audits successful campaign updates", async () => {
    const updated = {
      id: "campaign-123",
      title: "Updated HOSA Business Week",
    };

    mocks.updateCampaign.mockResolvedValue(updated);

    const { req, res, next } = createMocks({
      body: {
        title: updated.title,
        description: "Updated description.",
        start_date: "2026-12-02",
        end_date: "2026-12-08",
      },
    });

    await actionUpdateCampaign(req, res, next);

    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        req,
        action: AUDIT_ACTIONS.CAMPAIGN_UPDATE,
        targetType: "campaign",
        targetId: updated.id,
        metadata: { title: updated.title },
      }),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/campaigns");
    expect(next).not.toHaveBeenCalled();
  });

  it("audits successful campaign deletion", async () => {
    const deleted = {
      id: "campaign-123",
      title: "HOSA Business Week",
    };

    mocks.deleteCampaign.mockResolvedValue(deleted);

    const { req, res, next } = createMocks();

    await actionDeleteCampaign(req, res, next);

    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        req,
        action: AUDIT_ACTIONS.CAMPAIGN_DELETE,
        targetType: "campaign",
        targetId: deleted.id,
        metadata: { title: deleted.title },
      }),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/campaigns");
    expect(next).not.toHaveBeenCalled();
  });

  it("audits a successful business addition", async () => {
    mocks.addBusinessToCampaign.mockResolvedValue({
      campaign_id: "campaign-123",
      business_id: "business-456",
    });

    const { req, res, next } = createMocks({
      body: {
        campaignId: "campaign-123",
        businessId: "business-456",
        action: "add",
      },
    });

    await actionToggleCampaignBusiness(req, res, next);

    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        req,
        action: AUDIT_ACTIONS.CAMPAIGN_BUSINESS_ADD,
        targetType: "campaign",
        targetId: "campaign-123",
        metadata: { businessId: "business-456" },
      }),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/campaigns");
    expect(next).not.toHaveBeenCalled();
  });

  it("audits a successful business removal", async () => {
    mocks.removeBusinessFromCampaign.mockResolvedValue({
      campaign_id: "campaign-123",
      business_id: "business-456",
    });

    const { req, res, next } = createMocks({
      body: {
        campaignId: "campaign-123",
        businessId: "business-456",
        action: "remove",
      },
    });

    await actionToggleCampaignBusiness(req, res, next);

    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        req,
        action: AUDIT_ACTIONS.CAMPAIGN_BUSINESS_REMOVE,
        targetType: "campaign",
        targetId: "campaign-123",
        metadata: { businessId: "business-456" },
      }),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/campaigns");
    expect(next).not.toHaveBeenCalled();
  });

  it("does not audit a duplicate business addition", async () => {
    mocks.addBusinessToCampaign.mockResolvedValue(null);

    const { req, res, next } = createMocks({
      body: {
        campaignId: "campaign-123",
        businessId: "business-456",
        action: "add",
      },
    });

    await actionToggleCampaignBusiness(req, res, next);

    expect(mocks.addBusinessToCampaign).toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/admin/campaigns");
    expect(next).not.toHaveBeenCalled();
  });

  it("does not audit a business removal when no relationship existed", async () => {
    mocks.removeBusinessFromCampaign.mockResolvedValue(null);

    const { req, res, next } = createMocks({
      body: {
        campaignId: "campaign-123",
        businessId: "business-456",
        action: "remove",
      },
    });

    await actionToggleCampaignBusiness(req, res, next);

    expect(mocks.removeBusinessFromCampaign).toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/admin/campaigns");
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects unsupported business actions without changing data", async () => {
    const { req, res, next } = createMocks({
      body: {
        campaignId: "campaign-123",
        businessId: "business-456",
        action: "delete",
      },
    });

    await actionToggleCampaignBusiness(req, res, next);

    expect(mocks.addBusinessToCampaign).not.toHaveBeenCalled();
    expect(mocks.removeBusinessFromCampaign).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "Invalid campaign business action.",
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/campaigns");
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects business actions with missing IDs", async () => {
    const { req, res, next } = createMocks({
      body: {
        campaignId: "",
        businessId: "business-456",
        action: "add",
      },
    });

    await actionToggleCampaignBusiness(req, res, next);

    expect(mocks.addBusinessToCampaign).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "Missing campaign or business ID.",
    );
    expect(res.redirect).toHaveBeenCalledWith("/admin/campaigns");
    expect(next).not.toHaveBeenCalled();
  });

  it("forwards campaign creation errors to error middleware", async () => {
    const error = new Error("Campaign database failure");
    mocks.createCampaign.mockRejectedValue(error);

    const { req, res, next } = createMocks({
      body: {
        title: "HOSA Business Week",
        description: "Campaign description.",
        start_date: "2026-12-01",
        end_date: "2026-12-07",
      },
    });

    await actionCreateCampaign(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
  });
});
