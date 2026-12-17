import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hasPostedRecently: vi.fn(),
  createBusiness: vi.fn(),
  getBusinessById: vi.fn(),
  updateBusiness: vi.fn(),
  uploadBusinessLogo: vi.fn(),
  removeBusinessLogo: vi.fn(),
}));

vi.mock("../src/models/businessModel.js", () => ({
  listApprovedBusinesses: vi.fn(),
  getBusinessesByUser: vi.fn(),
  createBusiness: mocks.createBusiness,
  listPendingBusinesses: vi.fn(),
  setBusinessStatus: vi.fn(),
  hasPostedRecently: mocks.hasPostedRecently,
  toggleFeaturedBusiness: vi.fn(),
  listAllBusinessesForAdmin: vi.fn(),
  getBusinessById: mocks.getBusinessById,
  updateBusiness: mocks.updateBusiness,
}));

vi.mock("../src/services/logoService.js", () => ({
  uploadBusinessLogo: mocks.uploadBusinessLogo,
  removeBusinessLogo: mocks.removeBusinessLogo,
}));

vi.mock("../src/models/campaignModel.js", () => ({
  getActiveCampaign: vi.fn(),
  getCampaignBusinesses: vi.fn(),
}));

import {
  actionCreateBusiness,
  actionUpdateBusiness,
} from "../src/controllers/businessController.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const BUSINESS_ID = "business-1";
const OLD_LOGO = "https://example.supabase.co/storage/v1/object/public/business-logos/user/old.jpg";
const NEW_LOGO = "https://example.supabase.co/storage/v1/object/public/business-logos/user/new.jpg";

function request({ file = null, body = {} } = {}) {
  return {
    user: { id: USER_ID },
    params: { id: BUSINESS_ID },
    body,
    file,
    flash: vi.fn(),
  };
}

function response() {
  return {
    redirect: vi.fn(),
  };
}

function uploadedFile() {
  return {
    buffer: Buffer.from("test-image"),
    mimetype: "image/jpeg",
    originalname: "logo.jpg",
  };
}

beforeEach(() => {
  vi.clearAllMocks();

  mocks.hasPostedRecently.mockResolvedValue(false);
  mocks.uploadBusinessLogo.mockResolvedValue(NEW_LOGO);
  mocks.removeBusinessLogo.mockResolvedValue(undefined);

  mocks.createBusiness.mockResolvedValue({ id: BUSINESS_ID });

  mocks.getBusinessById.mockResolvedValue({
    id: BUSINESS_ID,
    user_id: USER_ID,
    logo_path: OLD_LOGO,
  });

  mocks.updateBusiness.mockResolvedValue({ id: BUSINESS_ID });
});

describe("Business controller logo lifecycle", () => {
  it("removes a newly uploaded logo when business creation fails", async () => {
    const databaseError = new Error("Database insert failed");
    mocks.createBusiness.mockRejectedValue(databaseError);

    const req = request({ file: uploadedFile() });
    const res = response();
    const next = vi.fn();

    await actionCreateBusiness(req, res, next);

    expect(mocks.uploadBusinessLogo).toHaveBeenCalledOnce();
    expect(mocks.removeBusinessLogo).toHaveBeenCalledWith(NEW_LOGO, USER_ID);
    expect(next).toHaveBeenCalledWith(databaseError);
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("removes a newly uploaded logo when business creation returns no record", async () => {
    mocks.createBusiness.mockResolvedValue(undefined);

    const req = request({ file: uploadedFile() });
    const res = response();
    const next = vi.fn();

    await actionCreateBusiness(req, res, next);

    expect(mocks.removeBusinessLogo).toHaveBeenCalledWith(NEW_LOGO, USER_ID);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("did not return a saved record"),
      }),
    );
  });

  it("removes a replacement logo when the database update fails", async () => {
    const databaseError = new Error("Database update failed");
    mocks.updateBusiness.mockRejectedValue(databaseError);

    const req = request({ file: uploadedFile() });
    const res = response();
    const next = vi.fn();

    await actionUpdateBusiness(req, res, next);

    expect(mocks.uploadBusinessLogo).toHaveBeenCalledOnce();
    expect(mocks.removeBusinessLogo).toHaveBeenCalledTimes(1);
    expect(mocks.removeBusinessLogo).toHaveBeenCalledWith(NEW_LOGO, USER_ID);
    expect(next).toHaveBeenCalledWith(databaseError);
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("removes the previous logo only after a successful replacement", async () => {
    const req = request({ file: uploadedFile() });
    const res = response();
    const next = vi.fn();

    await actionUpdateBusiness(req, res, next);

    expect(mocks.updateBusiness).toHaveBeenCalledWith(
      BUSINESS_ID,
      USER_ID,
      expect.objectContaining({ logoPath: NEW_LOGO }),
    );

    expect(mocks.removeBusinessLogo).toHaveBeenCalledOnce();
    expect(mocks.removeBusinessLogo).toHaveBeenCalledWith(OLD_LOGO, USER_ID);
    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/businesses");
  });

  it("retains the existing logo when no replacement is uploaded", async () => {
    const req = request();
    const res = response();
    const next = vi.fn();

    await actionUpdateBusiness(req, res, next);

    expect(mocks.uploadBusinessLogo).not.toHaveBeenCalled();
    expect(mocks.updateBusiness).toHaveBeenCalledWith(
      BUSINESS_ID,
      USER_ID,
      expect.objectContaining({ logoPath: OLD_LOGO }),
    );
    expect(mocks.removeBusinessLogo).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/businesses");
  });

  it("does not upload or remove logos when the user does not own the business", async () => {
    mocks.getBusinessById.mockResolvedValue({
      id: BUSINESS_ID,
      user_id: "another-user",
      logo_path: OLD_LOGO,
    });

    const req = request({ file: uploadedFile() });
    const res = response();
    const next = vi.fn();

    await actionUpdateBusiness(req, res, next);

    expect(mocks.uploadBusinessLogo).not.toHaveBeenCalled();
    expect(mocks.updateBusiness).not.toHaveBeenCalled();
    expect(mocks.removeBusinessLogo).not.toHaveBeenCalled();
    expect(req.flash).toHaveBeenCalledWith("error", "Permission denied.");
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/businesses");
    expect(next).not.toHaveBeenCalled();
  });
});