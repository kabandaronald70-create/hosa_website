import {
  getActiveCampaign,
  getCampaignBusinesses,
  listAllCampaigns,
  createCampaign,
  updateCampaign,
  deleteCampaign,
  addBusinessToCampaign,
  removeBusinessFromCampaign,
} from "../models/campaignModel.js";
import { listAllBusinessesForAdmin } from "../models/businessModel.js";
import { auditLog } from "../services/auditService.js";
import { AUDIT_ACTIONS } from "../services/auditActions.js";

export async function showAdminCampaigns(req, res, next) {
  try {
    const [campaigns, businesses] = await Promise.all([
      listAllCampaigns(),
      listAllBusinessesForAdmin(),
    ]);

    const approvedBusinesses = businesses.filter(
      (b) => b.status === "approved",
    );

    const campaignsWithBusinesses = await Promise.all(
      campaigns.map(async (c) => {
        const participating = await getCampaignBusinesses(c.id);
        return { ...c, participating_businesses: participating };
      }),
    );

    // Separate active/upcoming from past
    const activeCampaigns = campaignsWithBusinesses.filter((c) => !c.is_past);
    const pastCampaigns = campaignsWithBusinesses.filter((c) => c.is_past);

    res.render("admin/campaigns", {
      title: "Marketing Campaigns",
      activeCampaigns,
      pastCampaigns,
      businesses: approvedBusinesses,
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

export async function actionCreateCampaign(req, res, next) {
  try {
    const { title, description, start_date, end_date } = req.body;
    const created = await createCampaign({
      title,
      description,
      startDate: start_date,
      endDate: end_date,
      createdBy: req.user.id,
    });

    if (created) {
      await auditLog({
        req,
        action: AUDIT_ACTIONS.CAMPAIGN_CREATE,
        targetType: "campaign",
        targetId: created.id,
        metadata: { title: created.title },
      });
    }

    req.flash("success", "Campaign created successfully.");
    res.redirect("/admin/campaigns");
  } catch (err) {
    next(err);
  }
}

export async function actionUpdateCampaign(req, res, next) {
  try {
    const { title, description, start_date, end_date } = req.body;
    const updated = await updateCampaign(req.params.id, {
      title,
      description,
      startDate: start_date,
      endDate: end_date,
    });

    if (updated) {
      await auditLog({
        req,
        action: AUDIT_ACTIONS.CAMPAIGN_UPDATE,
        targetType: "campaign",
        targetId: updated.id,
        metadata: { title: updated.title },
      });
    }

    req.flash("success", "Campaign updated successfully.");
    res.redirect("/admin/campaigns");
  } catch (err) {
    next(err);
  }
}

export async function actionDeleteCampaign(req, res, next) {
  try {
    const deleted = await deleteCampaign(req.params.id);

    if (deleted) {
      await auditLog({
        req,
        action: AUDIT_ACTIONS.CAMPAIGN_DELETE,
        targetType: "campaign",
        targetId: deleted.id,
        metadata: { title: deleted.title },
      });
    }

    req.flash("success", "Campaign deleted.");
    res.redirect("/admin/campaigns");
  } catch (err) {
    next(err);
  }
}

export async function actionToggleCampaignBusiness(req, res, next) {
  try {
    const { campaignId, businessId, action } = req.body;
    if (!campaignId || !businessId) {
      req.flash("error", "Missing campaign or business ID.");
      return res.redirect("/admin/campaigns");
    }
    if (action === "add") {
      const added = await addBusinessToCampaign(campaignId, businessId);

      if (added) {
        await auditLog({
          req,
          action: AUDIT_ACTIONS.CAMPAIGN_BUSINESS_ADD,
          targetType: "campaign",
          targetId: campaignId,
          metadata: { businessId },
        });
      }

      req.flash("success", "Business added to campaign.");
    } else if (action === "remove") {
      const removed = await removeBusinessFromCampaign(
        campaignId,
        businessId,
      );

      if (removed) {
        await auditLog({
          req,
          action: AUDIT_ACTIONS.CAMPAIGN_BUSINESS_REMOVE,
          targetType: "campaign",
          targetId: campaignId,
          metadata: { businessId },
        });
      }

      req.flash("success", "Business removed from campaign.");
    } else {
      req.flash("error", "Invalid campaign business action.");
      return res.redirect("/admin/campaigns");
    }
    res.redirect("/admin/campaigns");
  } catch (err) {
    next(err);
  }
}
