import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
  transactionClient: { query: vi.fn() },
  createProject: vi.fn(),
  createDirectUploadAuthorization: vi.fn(),
  verifyDirectUpload: vi.fn(),
  bindAndConsumeDirectUploadAuthorization: vi.fn(),
  createProjectSignedUrl: vi.fn(),
  auditLog: vi.fn(),
  notifyProjectProposalSubmitted: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: mocks.query,
  withTransaction: mocks.withTransaction,
}));

vi.mock("../src/models/projectModel.js", () => ({
  createProject: mocks.createProject,
  listRegionalOfficerProjects: vi.fn(),
}));

vi.mock("../src/services/projectFileService.js", () => ({
  createProjectSignedUrl: mocks.createProjectSignedUrl,
}));

vi.mock("../src/services/directUploadService.js", () => ({
  createDirectUploadAuthorization: mocks.createDirectUploadAuthorization,
  verifyDirectUpload: mocks.verifyDirectUpload,
}));

vi.mock("../src/models/directUploadAuthorizationModel.js", () => ({
  bindAndConsumeDirectUploadAuthorization:
    mocks.bindAndConsumeDirectUploadAuthorization,
}));

vi.mock("../src/services/auditService.js", () => ({
  auditLog: mocks.auditLog,
}));

vi.mock("../src/services/notificationsService.js", () => ({
  notifyProjectProposalSubmitted: mocks.notifyProjectProposalSubmitted,
  notifyExpenseApprovalRequired: vi.fn(),
}));

vi.mock("../src/models/financeModel.js", () => ({
  createExpense: vi.fn(),
  listExpensesSubmittedByUser: vi.fn(),
  listExpenseApprovalHistoryForUser: vi.fn(),
  listExpenseApprovalHistoriesForUser: vi.fn(),
  updateRegionalExpenseRequest: vi.fn(),
  deleteRegionalExpenseRequest: vi.fn(),
}));

vi.mock("../src/services/regionalReportFileService.js", () => ({
  uploadRegionalReportFile: vi.fn(),
  cleanupRegionalReportFile: vi.fn(),
  createRegionalReportSignedUrl: vi.fn(),
}));

vi.mock("../src/models/regionalModel.js", () => ({
  createRegionalReport: vi.fn(),
  listRegionalReports: vi.fn(),
  updateRegionalReport: vi.fn(),
  deleteRegionalReport: vi.fn(),
}));

import {
  createRegionalProposalUploadAuthorization,
  actionSubmitRegionalProposal,
  actionDownloadRegionalProjectImage,
} from "../src/controllers/regionalController.js";

function createMocks({ uploadNonce = "upload-nonce-123" } = {}) {
  const req = {
    user: {
      id: "officer-123",
    },
    body: {
      title: "Community Skills Project",
      description: "A regional community skills initiative.",
      category: "Community Development",
      budget: "5000000",
      ...(uploadNonce ? { upload_nonce: uploadNonce } : {}),
    },
  };

  req.flash = vi.fn();

  const res = {
    redirect: vi.fn().mockReturnThis(),
    status: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
  };

  const next = vi.fn();

  return { req, res, next };
}

describe("Regional Project Proposal Direct Upload", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.query.mockResolvedValue({
      rows: [
        {
          office_title: "Outreach Officer (Central)",
        },
      ],
    });

    mocks.withTransaction.mockImplementation(async (callback) =>
      callback(mocks.transactionClient),
    );

    mocks.createProject.mockResolvedValue({
      id: "project-123",
      title: "Community Skills Project",
    });

    mocks.createDirectUploadAuthorization.mockResolvedValue({
      nonce: "upload-nonce-123",
      signedUrl: "https://example.com/signed-upload",
      expiresAt: "2026-12-18T10:00:00.000Z",
      expiresIn: 600,
      fileSizeBytes: 1024,
    });

    mocks.verifyDirectUpload.mockResolvedValue({
      nonce: "upload-nonce-123",
      userId: "officer-123",
      featureKey: "project_image",
      resourceType: "project",
      resourceId: null,
      context: {},
      bucketId: "project-files",
      storagePath: "projects/random-image.png",
      originalName: "project.png",
      mimeType: "image/png",
      fileSizeBytes: 1024,
    });

    mocks.bindAndConsumeDirectUploadAuthorization.mockResolvedValue(true);
    mocks.createProjectSignedUrl.mockResolvedValue(
      "https://example.com/signed-project-image",
    );
    mocks.auditLog.mockResolvedValue(undefined);
    mocks.notifyProjectProposalSubmitted.mockResolvedValue(undefined);
  });

  it("creates a direct-upload authorization for a regional proposal image", async () => {
    const { req, res, next } = createMocks();

    req.body = {
      originalName: "project.png",
      fileSizeBytes: 1024,
      mimeType: "image/png",
    };

    await createRegionalProposalUploadAuthorization(req, res, next);

    expect(mocks.createDirectUploadAuthorization).toHaveBeenCalledWith({
      userId: "officer-123",
      featureKey: "project_image",
      originalName: "project.png",
      fileSizeBytes: 1024,
      mimeType: "image/png",
      resourceType: "project",
      resourceId: null,
      context: {},
    });

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        nonce: "upload-nonce-123",
        signedUrl: "https://example.com/signed-upload",
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("submits a proposal and consumes its image authorization transactionally", async () => {
    const { req, res, next } = createMocks();

    await actionSubmitRegionalProposal(req, res, next);

    expect(mocks.query).toHaveBeenCalledOnce();

    expect(mocks.verifyDirectUpload).toHaveBeenCalledWith({
      nonce: "upload-nonce-123",
      userId: "officer-123",
      featureKey: "project_image",
      resourceType: "project",
      resourceId: null,
      context: {},
    });

    expect(mocks.withTransaction).toHaveBeenCalledOnce();

    expect(mocks.createProject).toHaveBeenCalledWith(
      {
        title: "Community Skills Project",
        description: "A regional community skills initiative.",
        region: "Central",
        category: "Community Development",
        budget: 5000000,
        startDate: null,
        endDate: null,
        leadUserId: "officer-123",
        createdBy: "officer-123",
        proposalSource: "regional_outreach",
        imagePath: "projects/random-image.png",
      },
      mocks.transactionClient,
    );

    expect(mocks.bindAndConsumeDirectUploadAuthorization).toHaveBeenCalledWith(
      mocks.transactionClient,
      {
        nonce: "upload-nonce-123",
        userId: "officer-123",
        featureKey: "project_image",
        bucketId: "project-files",
        storagePath: "projects/random-image.png",
        resourceType: "project",
        resourceId: "project-123",
      },
    );

    expect(mocks.auditLog).toHaveBeenCalledOnce();
    expect(mocks.notifyProjectProposalSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "project-123",
      }),
    );

    expect(req.flash).toHaveBeenCalledWith(
      "success",
      "Proposal submitted successfully. Awaiting Projects Manager review.",
    );

    expect(res.redirect).toHaveBeenCalledWith("/regional/dashboard");
    expect(next).not.toHaveBeenCalled();
  });

  it("submits a proposal without an image when no upload nonce is supplied", async () => {
    const { req, res, next } = createMocks({ uploadNonce: null });

    await actionSubmitRegionalProposal(req, res, next);

    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();

    expect(mocks.createProject).toHaveBeenCalledWith(
      expect.objectContaining({
        imagePath: null,
      }),
      mocks.transactionClient,
    );

    expect(mocks.bindAndConsumeDirectUploadAuthorization).not.toHaveBeenCalled();
    expect(mocks.auditLog).toHaveBeenCalledOnce();
    expect(res.redirect).toHaveBeenCalledWith("/regional/dashboard");
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an invalid upload authorization before creating a project", async () => {
    const { req, res, next } = createMocks();
    const authorizationError = new Error("Upload authorization expired");

    mocks.verifyDirectUpload.mockRejectedValueOnce(authorizationError);

    await actionSubmitRegionalProposal(req, res, next);

    expect(mocks.verifyDirectUpload).toHaveBeenCalledOnce();
    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.createProject).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(mocks.notifyProjectProposalSubmitted).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(authorizationError);
  });

  it("rejects the proposal transaction when authorization consumption fails", async () => {
    const { req, res, next } = createMocks();
    const consumptionError = Object.assign(
      new Error("Upload authorization could not be consumed"),
      { status: 409 },
    );

    mocks.bindAndConsumeDirectUploadAuthorization.mockResolvedValueOnce(false);

    mocks.withTransaction.mockImplementationOnce(async (callback) => {
      try {
        return await callback(mocks.transactionClient);
      } catch (error) {
        throw consumptionError;
      }
    });

    await actionSubmitRegionalProposal(req, res, next);

    expect(mocks.createProject).toHaveBeenCalledOnce();
    expect(mocks.bindAndConsumeDirectUploadAuthorization).toHaveBeenCalledOnce();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(mocks.notifyProjectProposalSubmitted).not.toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(consumptionError);
  });

  it("rejects an officer without an active regional assignment", async () => {
    const { req, res, next } = createMocks();

    mocks.query.mockResolvedValueOnce({
      rows: [],
    });

    await actionSubmitRegionalProposal(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "You are not assigned as an Outreach Officer.",
    );

    expect(res.redirect).toHaveBeenCalledWith("/dashboard");
    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.createProject).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });
});
describe("Regional Project Protected Image Downloads", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.createProjectSignedUrl.mockResolvedValue(
      "https://example.com/signed-project-image",
    );
  });

  it("signs an image only for the officer's own project in their assigned region", async () => {
    const { req, res, next } = createMocks();

    mocks.query
      .mockResolvedValueOnce({
        rows: [{ office_title: "Outreach Officer (Central)" }],
      })
      .mockResolvedValueOnce({
        rows: [{ image_path: "projects/central-project.png" }],
      });

    await actionDownloadRegionalProjectImage(
      { ...req, params: { id: "project-123" } },
      res,
      next,
    );

    expect(mocks.query).toHaveBeenCalledTimes(2);

    expect(mocks.query.mock.calls[1][1]).toEqual([
      "project-123",
      "officer-123",
      "Central",
    ]);

    expect(mocks.query.mock.calls[1][0]).toContain(
      "created_by = $2",
    );
    expect(mocks.query.mock.calls[1][0]).toContain(
      "proposal_source = 'regional_outreach'",
    );

    expect(mocks.createProjectSignedUrl).toHaveBeenCalledWith(
      "projects/central-project.png",
    );

    expect(res.set).toHaveBeenCalledWith(
      "Cache-Control",
      "private, no-store",
    );
    expect(res.redirect).toHaveBeenCalledWith(
      302,
      "https://example.com/signed-project-image",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an officer without an active regional appointment", async () => {
    const { req, res, next } = createMocks();

    mocks.query.mockResolvedValueOnce({ rows: [] });

    await actionDownloadRegionalProjectImage(
      { ...req, params: { id: "project-123" } },
      res,
      next,
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith("Project image not found.");
    expect(mocks.query).toHaveBeenCalledOnce();
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects a project that does not belong to the officer's active region", async () => {
    const { req, res, next } = createMocks();

    mocks.query
      .mockResolvedValueOnce({
        rows: [{ office_title: "Outreach Officer (Central)" }],
      })
      .mockResolvedValueOnce({ rows: [] });

    await actionDownloadRegionalProjectImage(
      { ...req, params: { id: "another-project" } },
      res,
      next,
    );

    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith("Project image not found.");
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("passes signing errors to the error handler", async () => {
    const { req, res, next } = createMocks();
    const signingError = new Error("Signing failed");

    mocks.query
      .mockResolvedValueOnce({
        rows: [{ office_title: "Outreach Officer (Central)" }],
      })
      .mockResolvedValueOnce({
        rows: [{ image_path: "projects/central-project.png" }],
      });

    mocks.createProjectSignedUrl.mockRejectedValueOnce(signingError);

    await actionDownloadRegionalProjectImage(
      { ...req, params: { id: "project-123" } },
      res,
      next,
    );

    expect(next).toHaveBeenCalledWith(signingError);
    expect(res.redirect).not.toHaveBeenCalled();
  });
});
