import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hasPostedRecently: vi.fn(),
  createBusiness: vi.fn(),
  getBusinessById: vi.fn(),
  updateBusiness: vi.fn(),
  createDirectUploadAuthorization: vi.fn(),
  verifyDirectUpload: vi.fn(),
  getBusinessLogoPublicUrl: vi.fn(),
  removeBusinessLogo: vi.fn(),
  bindAndConsumeDirectUploadAuthorization: vi.fn(),
  consumeDirectUploadAuthorization: vi.fn(),
  withTransaction: vi.fn(),
  transactionClient: {
    query: vi.fn(),
  },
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
  removeBusinessLogo: mocks.removeBusinessLogo,
  getBusinessLogoPublicUrl: mocks.getBusinessLogoPublicUrl,
}));

vi.mock("../src/services/directUploadService.js", () => ({
  createDirectUploadAuthorization: mocks.createDirectUploadAuthorization,
  verifyDirectUpload: mocks.verifyDirectUpload,
}));

vi.mock("../src/models/directUploadAuthorizationModel.js", () => ({
  bindAndConsumeDirectUploadAuthorization:
    mocks.bindAndConsumeDirectUploadAuthorization,
  consumeDirectUploadAuthorization:
    mocks.consumeDirectUploadAuthorization,
}));

vi.mock("../src/config/db.js", () => ({
  withTransaction: mocks.withTransaction,
}));

vi.mock("../src/models/campaignModel.js", () => ({
  getActiveCampaign: vi.fn(),
  getCampaignBusinesses: vi.fn(),
}));

import {
  createBusinessLogoUploadAuthorization,
  createBusinessEditLogoUploadAuthorization,
  actionCreateBusiness,
  actionUpdateBusiness,
} from "../src/controllers/businessController.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const BUSINESS_ID = "22222222-2222-4222-8222-222222222222";

const OLD_LOGO =
  "https://example.supabase.co/storage/v1/object/public/business-logos/user/old.jpg";

const NEW_LOGO =
  "https://example.supabase.co/storage/v1/object/public/business-logos/user/new.jpg";

const UPLOAD_NONCE = "33333333-3333-4333-8333-333333333333";

const VERIFIED_UPLOAD = {
  nonce: UPLOAD_NONCE,
  userId: USER_ID,
  featureKey: "business_logo",
  resourceType: "business",
  resourceId: null,
  bucketId: "business-logos",
  storagePath: `${USER_ID}/new-logo.jpg`,
  originalName: "logo.jpg",
  mimeType: "image/jpeg",
  fileSizeBytes: 1024,
};

function request({ body = {}, params = {} } = {}) {
  return {
    user: { id: USER_ID },
    params: { id: BUSINESS_ID, ...params },
    body,
    flash: vi.fn(),
  };
}

function response() {
  return {
    redirect: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  };
}

function nextFunction() {
  return vi.fn();
}

beforeEach(() => {
  vi.clearAllMocks();

  mocks.hasPostedRecently.mockResolvedValue(false);

  mocks.createBusiness.mockResolvedValue({
    id: BUSINESS_ID,
  });

  mocks.getBusinessById.mockResolvedValue({
    id: BUSINESS_ID,
    user_id: USER_ID,
    logo_path: OLD_LOGO,
  });

  mocks.updateBusiness.mockResolvedValue({
    id: BUSINESS_ID,
  });

  mocks.createDirectUploadAuthorization.mockResolvedValue({
    nonce: UPLOAD_NONCE,
    signedUrl: "https://storage.example.test/signed-upload",
    expiresAt: "2026-12-18T08:00:00.000Z",
    expiresIn: 600,
    fileSizeBytes: 1024,
  });

  mocks.verifyDirectUpload.mockResolvedValue({
    ...VERIFIED_UPLOAD,
  });

  mocks.getBusinessLogoPublicUrl.mockReturnValue(NEW_LOGO);

  mocks.bindAndConsumeDirectUploadAuthorization.mockResolvedValue(true);
  mocks.consumeDirectUploadAuthorization.mockResolvedValue(true);

  mocks.removeBusinessLogo.mockResolvedValue(undefined);

  mocks.withTransaction.mockImplementation(async (callback) =>
    callback(mocks.transactionClient),
  );
});

describe("Business logo upload authorization", () => {
  it("creates an authorization for a new business logo", async () => {
    const req = request({
      body: {
        originalName: "logo.jpg",
        fileSizeBytes: 1024,
        mimeType: "image/jpeg",
      },
    });

    const res = response();
    const next = nextFunction();

    await createBusinessLogoUploadAuthorization(req, res, next);

    expect(mocks.createDirectUploadAuthorization).toHaveBeenCalledWith({
      userId: USER_ID,
      featureKey: "business_logo",
      originalName: "logo.jpg",
      fileSizeBytes: 1024,
      mimeType: "image/jpeg",
      resourceType: "business",
      resourceId: null,
      context: {},
    });

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        nonce: UPLOAD_NONCE,
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("blocks new logo authorization when the monthly submission limit applies", async () => {
    mocks.hasPostedRecently.mockResolvedValue(true);

    const req = request({
      body: {
        originalName: "logo.jpg",
        fileSizeBytes: 1024,
        mimeType: "image/jpeg",
      },
    });

    const res = response();
    const next = nextFunction();

    await createBusinessLogoUploadAuthorization(req, res, next);

    expect(mocks.createDirectUploadAuthorization).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("creates a replacement authorization only for the business owner", async () => {
    const req = request({
      body: {
        originalName: "logo.jpg",
        fileSizeBytes: 1024,
        mimeType: "image/jpeg",
      },
    });

    const res = response();
    const next = nextFunction();

    await createBusinessEditLogoUploadAuthorization(req, res, next);

    expect(mocks.createDirectUploadAuthorization).toHaveBeenCalledWith({
      userId: USER_ID,
      featureKey: "business_logo",
      originalName: "logo.jpg",
      fileSizeBytes: 1024,
      mimeType: "image/jpeg",
      resourceType: "business",
      resourceId: BUSINESS_ID,
      context: {},
    });

    expect(res.status).toHaveBeenCalledWith(201);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects replacement authorization when the user does not own the business", async () => {
    mocks.getBusinessById.mockResolvedValue({
      id: BUSINESS_ID,
      user_id: "another-user",
    });

    const req = request();
    const res = response();
    const next = nextFunction();

    await createBusinessEditLogoUploadAuthorization(req, res, next);

    expect(mocks.createDirectUploadAuthorization).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false }),
    );
    expect(next).not.toHaveBeenCalled();
  });
});

describe("Business creation with direct uploads", () => {
  it("creates a business and atomically binds and consumes its logo authorization", async () => {
    const req = request({
      body: {
        name: "Example Business",
        category: "Technology",
        description: "Example description",
        location: "Kiganda",
        website: "https://example.com",
        phone: "0700000000",
        email: "business@example.com",
        upload_nonce: UPLOAD_NONCE,
      },
    });

    const res = response();
    const next = nextFunction();

    await actionCreateBusiness(req, res, next);

    expect(mocks.verifyDirectUpload).toHaveBeenCalledWith({
      nonce: UPLOAD_NONCE,
      userId: USER_ID,
      featureKey: "business_logo",
      resourceType: "business",
      resourceId: null,
      context: {},
    });

    expect(mocks.getBusinessLogoPublicUrl).toHaveBeenCalledWith(
      VERIFIED_UPLOAD.storagePath,
    );

    expect(mocks.withTransaction).toHaveBeenCalledOnce();

    expect(mocks.createBusiness).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER_ID,
        name: "Example Business",
        logoPath: NEW_LOGO,
      }),
      mocks.transactionClient,
    );

    expect(mocks.bindAndConsumeDirectUploadAuthorization).toHaveBeenCalledWith(
      mocks.transactionClient,
      {
        nonce: UPLOAD_NONCE,
        userId: USER_ID,
        featureKey: "business_logo",
        bucketId: VERIFIED_UPLOAD.bucketId,
        storagePath: VERIFIED_UPLOAD.storagePath,
        resourceType: "business",
        resourceId: BUSINESS_ID,
      },
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/businesses");
  });

  it("does not commit business creation when authorization consumption fails", async () => {
    mocks.bindAndConsumeDirectUploadAuthorization.mockResolvedValue(false);

    const req = request({
      body: {
        name: "Example Business",
        upload_nonce: UPLOAD_NONCE,
      },
    });

    const res = response();
    const next = nextFunction();

    await actionCreateBusiness(req, res, next);

    expect(mocks.createBusiness).toHaveBeenCalledOnce();
    expect(mocks.bindAndConsumeDirectUploadAuthorization).toHaveBeenCalledOnce();

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("authorization is invalid or has expired"),
      }),
    );

    expect(res.redirect).not.toHaveBeenCalled();
    expect(mocks.removeBusinessLogo).not.toHaveBeenCalled();
  });

  it("does not delete the uploaded logo after an ambiguous transaction failure", async () => {
    const databaseError = new Error("Connection lost during commit");

    mocks.withTransaction.mockImplementation(async (callback) => {
      await callback(mocks.transactionClient);
      throw databaseError;
    });

    const req = request({
      body: {
        name: "Example Business",
        upload_nonce: UPLOAD_NONCE,
      },
    });

    const res = response();
    const next = nextFunction();

    await actionCreateBusiness(req, res, next);

    expect(next).toHaveBeenCalledWith(databaseError);
    expect(mocks.removeBusinessLogo).not.toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("creates a business without a logo when no upload nonce is provided", async () => {
    const req = request({
      body: {
        name: "Example Business",
        category: "Technology",
      },
    });

    const res = response();
    const next = nextFunction();

    await actionCreateBusiness(req, res, next);

    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
    expect(mocks.withTransaction).not.toHaveBeenCalled();

    expect(mocks.createBusiness).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER_ID,
        name: "Example Business",
        logoPath: null,
      }),
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/businesses");
  });

  it("enforces the monthly submission limit before verifying an upload", async () => {
    mocks.hasPostedRecently.mockResolvedValue(true);

    const req = request({
      body: {
        name: "Example Business",
        upload_nonce: UPLOAD_NONCE,
      },
    });

    const res = response();
    const next = nextFunction();

    await actionCreateBusiness(req, res, next);

    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
    expect(mocks.createBusiness).not.toHaveBeenCalled();
    expect(mocks.withTransaction).not.toHaveBeenCalled();

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("one business per month"),
    );

    expect(res.redirect).toHaveBeenCalledWith("/dashboard/businesses");
    expect(next).not.toHaveBeenCalled();
  });
});

describe("Business logo replacement", () => {
  it("replaces the logo and removes the old logo after a successful transaction", async () => {
    const req = request({
      body: {
        name: "Updated Business",
        upload_nonce: UPLOAD_NONCE,
      },
    });

    const res = response();
    const next = nextFunction();

    await actionUpdateBusiness(req, res, next);

    expect(mocks.verifyDirectUpload).toHaveBeenCalledWith({
      nonce: UPLOAD_NONCE,
      userId: USER_ID,
      featureKey: "business_logo",
      resourceType: "business",
      resourceId: BUSINESS_ID,
      context: {},
    });

    expect(mocks.updateBusiness).toHaveBeenCalledWith(
      BUSINESS_ID,
      USER_ID,
      expect.objectContaining({
        name: "Updated Business",
        logoPath: NEW_LOGO,
      }),
      mocks.transactionClient,
    );

    expect(mocks.consumeDirectUploadAuthorization).toHaveBeenCalledWith(
      mocks.transactionClient,
      {
        nonce: UPLOAD_NONCE,
        userId: USER_ID,
        featureKey: "business_logo",
        bucketId: VERIFIED_UPLOAD.bucketId,
        storagePath: VERIFIED_UPLOAD.storagePath,
        resourceType: "business",
        resourceId: BUSINESS_ID,
      },
    );

    expect(mocks.removeBusinessLogo).toHaveBeenCalledOnce();
    expect(mocks.removeBusinessLogo).toHaveBeenCalledWith(OLD_LOGO, USER_ID);

    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/businesses");
  });

  it("does not remove either logo after an ambiguous replacement transaction failure", async () => {
    const databaseError = new Error("Connection lost during commit");

    mocks.withTransaction.mockImplementation(async (callback) => {
      await callback(mocks.transactionClient);
      throw databaseError;
    });

    const req = request({
      body: {
        name: "Updated Business",
        upload_nonce: UPLOAD_NONCE,
      },
    });

    const res = response();
    const next = nextFunction();

    await actionUpdateBusiness(req, res, next);

    expect(next).toHaveBeenCalledWith(databaseError);
    expect(mocks.removeBusinessLogo).not.toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("does not remove the old logo when authorization consumption fails", async () => {
    mocks.consumeDirectUploadAuthorization.mockResolvedValue(false);

    const req = request({
      body: {
        name: "Updated Business",
        upload_nonce: UPLOAD_NONCE,
      },
    });

    const res = response();
    const next = nextFunction();

    await actionUpdateBusiness(req, res, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("authorization is invalid or has expired"),
      }),
    );

    expect(mocks.removeBusinessLogo).not.toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("retains the existing logo when no replacement is uploaded", async () => {
    const req = request({
      body: {
        name: "Updated Business",
      },
    });

    const res = response();
    const next = nextFunction();

    await actionUpdateBusiness(req, res, next);

    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
    expect(mocks.withTransaction).not.toHaveBeenCalled();

    expect(mocks.updateBusiness).toHaveBeenCalledWith(
      BUSINESS_ID,
      USER_ID,
      expect.objectContaining({
        logoPath: OLD_LOGO,
      }),
    );

    expect(mocks.removeBusinessLogo).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/businesses");
  });

  it("does not verify, update, or remove logos when the user does not own the business", async () => {
    mocks.getBusinessById.mockResolvedValue({
      id: BUSINESS_ID,
      user_id: "another-user",
      logo_path: OLD_LOGO,
    });

    const req = request({
      body: {
        upload_nonce: UPLOAD_NONCE,
      },
    });

    const res = response();
    const next = nextFunction();

    await actionUpdateBusiness(req, res, next);

    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
    expect(mocks.updateBusiness).not.toHaveBeenCalled();
    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.removeBusinessLogo).not.toHaveBeenCalled();

    expect(req.flash).toHaveBeenCalledWith("error", "Permission denied.");
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/businesses");
    expect(next).not.toHaveBeenCalled();
  });
});