import {
  listApprovedBusinesses,
  getBusinessesByUser,
  createBusiness,
  listPendingBusinesses,
  setBusinessStatus,
  hasPostedRecently,
  toggleFeaturedBusiness,
  listAllBusinessesForAdmin,
  getBusinessById,
  updateBusiness,
} from "../models/businessModel.js";
import { removeBusinessLogo, getBusinessLogoPublicUrl } from "../services/logoService.js";
import { createDirectUploadAuthorization, verifyDirectUpload } from "../services/directUploadService.js";
import {
  bindAndConsumeDirectUploadAuthorization,
  consumeDirectUploadAuthorization,
} from "../models/directUploadAuthorizationModel.js";
import { withTransaction } from "../config/db.js";
import { logger } from "../utils/logger.js";
import {
  getActiveCampaign,
  getCampaignBusinesses,
} from "../models/campaignModel.js";

const CATEGORIES = [
  "Agriculture",
  "Retail & Wholesale",
  "Technology",
  "Professional Services",
  "Education",
  "Construction",
  "Transport & Logistics",
  "Food & Hospitality",
  "Health & Wellness",
  "Manufacturing",
  "Finance & Business Support",
  "Other",
];

// --- Public Directory ---
export async function showBusinessDirectory(req, res, next) {
  try {
    const search = req.query.q || "";
    const category = req.query.category || "";

    const [businesses, activeCampaign] = await Promise.all([
      listApprovedBusinesses({ search, category }),
      getActiveCampaign(),
    ]);

    let campaignBusinesses = [];
    if (activeCampaign) {
      campaignBusinesses = await getCampaignBusinesses(activeCampaign.id);
    }

    res.render("public/business-directory", {
      title: "Alumni Business Directory",
      businesses,
      categories: CATEGORIES,
      filters: { search, category },
      activeCampaign,
      campaignBusinesses,
      layout: "layouts/public",
    });
  } catch (err) {
    next(err);
  }
}

// --- Member Dashboard (My Businesses) ---
export async function showMyBusinesses(req, res, next) {
  try {
    const businesses = await getBusinessesByUser(req.user.id);

    let canSubmit = true;
    let waitDays = 0;

    if (businesses.length > 0) {
      const lastPost = new Date(businesses[0].created_at);
      const now = new Date();
      const diffInDays = Math.floor((now - lastPost) / (1000 * 60 * 60 * 24));

      if (diffInDays < 30) {
        canSubmit = false;
        waitDays = 30 - diffInDays;
      }
    }

    res.render("dashboard/businesses", {
      title: "My Businesses",
      businesses,
      categories: CATEGORIES,
      canSubmit,
      waitDays,
      businessManagementPage: true,
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

export async function createBusinessLogoUploadAuthorization(req, res, next) {
  try {
    const recentlyPosted = await hasPostedRecently(req.user.id);

    if (recentlyPosted) {
      return res.status(429).json({
        ok: false,
        message: "You can only submit one business per month. Please try again in 30 days.",
      });
    }

    const authorization = await createDirectUploadAuthorization({
      userId: req.user.id,
      featureKey: "business_logo",
      originalName: req.body.originalName,
      fileSizeBytes: req.body.fileSizeBytes,
      mimeType: req.body.mimeType,
      resourceType: "business",
      resourceId: null,
      context: {},
    });

    return res.status(201).json({
      ok: true,
      ...authorization,
    });
  } catch (err) {
    if (err.status && err.status < 500) {
      return res.status(err.status).json({
        ok: false,
        message: err.message,
      });
    }

    logger.error({ err }, "Business logo upload authorization failed");
    return next(err);
  }
}

export async function createBusinessEditLogoUploadAuthorization(req, res, next) {
  try {
    const business = await getBusinessById(req.params.id);

    if (!business || business.user_id !== req.user.id) {
      return res.status(404).json({
        ok: false,
        message: "Business not found or you don't have permission.",
      });
    }

    const authorization = await createDirectUploadAuthorization({
      userId: req.user.id,
      featureKey: "business_logo",
      originalName: req.body.originalName,
      fileSizeBytes: req.body.fileSizeBytes,
      mimeType: req.body.mimeType,
      resourceType: "business",
      resourceId: business.id,
      context: {},
    });

    return res.status(201).json({
      ok: true,
      ...authorization,
    });
  } catch (err) {
    if (err.status && err.status < 500) {
      return res.status(err.status).json({
        ok: false,
        message: err.message,
      });
    }

    logger.error({ err }, "Business logo replacement authorization failed");
    return next(err);
  }
}

export async function actionCreateBusiness(req, res, next) {
  try {
    const recentlyPosted = await hasPostedRecently(req.user.id);

    if (recentlyPosted) {
      req.flash(
        "error",
        "You can only submit one business per month. Please try again in 30 days.",
      );
      return res.redirect("/dashboard/businesses");
    }

    const {
      name,
      category,
      description,
      location,
      website,
      phone,
      email,
      upload_nonce: uploadNonce,
    } = req.body;

    let business;

    if (uploadNonce) {
      const verified = await verifyDirectUpload({
        nonce: uploadNonce,
        userId: req.user.id,
        featureKey: "business_logo",
        resourceType: "business",
        resourceId: null,
        context: {},
      });

      const logoUrl = getBusinessLogoPublicUrl(verified.storagePath);

      business = await withTransaction(async (client) => {
        const created = await createBusiness({
          userId: req.user.id,
          name,
          category,
          description,
          location,
          website,
          phone,
          email,
          logoPath: logoUrl,
        }, client);

        if (!created) {
          const error = new Error("Business creation did not return a saved record.");
          error.status = 500;
          throw error;
        }

        const consumed = await bindAndConsumeDirectUploadAuthorization(client, {
          nonce: verified.nonce,
          userId: req.user.id,
          featureKey: "business_logo",
          bucketId: verified.bucketId,
          storagePath: verified.storagePath,
          resourceType: "business",
          resourceId: created.id,
        });

        if (!consumed) {
          const error = new Error("The business logo authorization is invalid or has expired.");
          error.status = 409;
          throw error;
        }

        return created;
      });
    } else {
      business = await createBusiness({
        userId: req.user.id,
        name,
        category,
        description,
        location,
        website,
        phone,
        email,
        logoPath: null,
      });

      if (!business) {
        const error = new Error("Business creation did not return a saved record.");
        error.status = 500;
        throw error;
      }
    }

    req.flash("success", "Business submitted! It is pending admin approval.");
    return res.redirect("/dashboard/businesses");
  } catch (err) {
    next(err);
  }
}

// --- Edit Business ---
export async function showEditBusinessForm(req, res, next) {
  try {
    const business = await getBusinessById(req.params.id);

    if (!business || business.user_id !== req.user.id) {
      req.flash("error", "Business not found or you don't have permission.");
      return res.redirect("/dashboard/businesses");
    }

    res.render("dashboard/business-edit", {
      title: "Edit Business",
      business,
      categories: CATEGORIES,
      businessEditPage: true,
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

export async function actionUpdateBusiness(req, res, next) {
  try {
    const business = await getBusinessById(req.params.id);

    if (!business || business.user_id !== req.user.id) {
      req.flash("error", "Permission denied.");
      return res.redirect("/dashboard/businesses");
    }

    const previousLogoPath = business.logo_path;
    const {
      name,
      category,
      description,
      location,
      website,
      phone,
      email,
      upload_nonce: uploadNonce,
    } = req.body;

    const updateData = {
      name,
      category,
      description,
      location,
      website,
      phone,
      email,
      logoPath: previousLogoPath,
    };

    let updatedBusiness;
    let newLogoUrl = null;

    if (uploadNonce) {
      const verified = await verifyDirectUpload({
        nonce: uploadNonce,
        userId: req.user.id,
        featureKey: "business_logo",
        resourceType: "business",
        resourceId: business.id,
        context: {},
      });

      newLogoUrl = getBusinessLogoPublicUrl(verified.storagePath);
      updateData.logoPath = newLogoUrl;

      updatedBusiness = await withTransaction(async (client) => {
        const updated = await updateBusiness(
          req.params.id,
          req.user.id,
          updateData,
          client,
        );

        if (!updated) {
          const error = new Error("Business update did not return a saved record.");
          error.status = 500;
          throw error;
        }

        const consumed = await consumeDirectUploadAuthorization(client, {
          nonce: verified.nonce,
          userId: req.user.id,
          featureKey: "business_logo",
          bucketId: verified.bucketId,
          storagePath: verified.storagePath,
          resourceType: "business",
          resourceId: business.id,
        });

        if (!consumed) {
          const error = new Error("The business logo authorization is invalid or has expired.");
          error.status = 409;
          throw error;
        }

        return updated;
      });
    } else {
      updatedBusiness = await updateBusiness(
        req.params.id,
        req.user.id,
        updateData,
      );

      if (!updatedBusiness) {
        const error = new Error("Business update did not return a saved record.");
        error.status = 500;
        throw error;
      }
    }

    if (newLogoUrl && previousLogoPath && previousLogoPath !== newLogoUrl) {
      await removeBusinessLogo(previousLogoPath, req.user.id);
    }

    req.flash("success", "Business updated! It is pending admin re-approval.");
    return res.redirect("/dashboard/businesses");
  } catch (err) {
    next(err);
  }
}
// --- Admin Moderation ---
export async function showPendingBusinesses(req, res, next) {
  try {
    const businesses = await listAllBusinessesForAdmin();

    res.render("admin/businesses-pending", {
      title: "Business Approvals",
      businesses,
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

export async function actionApproveBusiness(req, res, next) {
  try {
    await setBusinessStatus(req.params.id, "approved");
    req.flash("success", "Business approved.");
    res.redirect("/admin/businesses");
  } catch (err) {
    next(err);
  }
}

export async function actionRejectBusiness(req, res, next) {
  try {
    await setBusinessStatus(req.params.id, "rejected");
    req.flash("success", "Business rejected.");
    res.redirect("/admin/businesses");
  } catch (err) {
    next(err);
  }
}

export async function actionToggleFeatured(req, res, next) {
  try {
    const { days } = req.body;
    await toggleFeaturedBusiness(req.params.id, parseInt(days) || 0);
    req.flash("success", "Business feature status updated.");
    res.redirect("/admin/businesses");
  } catch (err) {
    next(err);
  }
}
