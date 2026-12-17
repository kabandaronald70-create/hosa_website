import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  createProject: vi.fn(),
  uploadProjectImage: vi.fn(),
  cleanupProjectFile: vi.fn(),
  createProjectSignedUrl: vi.fn(),
  auditLog: vi.fn(),
  notifyProjectProposalSubmitted: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: mocks.query,
}));

vi.mock("../src/models/projectModel.js", () => ({
  createProject: mocks.createProject,
  listRegionalOfficerProjects: vi.fn(),
}));

vi.mock("../src/services/projectFileService.js", () => ({
  uploadProjectImage: mocks.uploadProjectImage,
  cleanupProjectFile: mocks.cleanupProjectFile,
  createProjectSignedUrl: mocks.createProjectSignedUrl,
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
  actionSubmitRegionalProposal,
  actionDownloadRegionalProjectImage,
} from "../src/controllers/regionalController.js";

function createMocks({
  file = {
    buffer: Buffer.from("project image"),
    mimetype: "image/png",
    originalname: "project.png",
  },
} = {}) {
  const req = {
    user: {
      id: "officer-123",
    },
    body: {
      title: "Community Skills Project",
      description: "A regional community skills initiative.",
      category: "Community Development",
      budget: "5000000",
    },
    file,
  };

  req.flash = vi.fn();

  const res = {
    redirect: vi.fn().mockReturnThis(),
    status: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
  };

  const next = vi.fn();

  return { req, res, next };
}

describe("Regional Project Proposal Upload Cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.query.mockResolvedValue({
      rows: [
        {
          office_title: "Outreach Officer (Central)",
        },
      ],
    });

    mocks.uploadProjectImage.mockResolvedValue(
      "projects/random-image.png",
    );

    mocks.createProject.mockResolvedValue({
      id: "project-123",
      title: "Community Skills Project",
    });

    mocks.cleanupProjectFile.mockResolvedValue(undefined);
    mocks.createProjectSignedUrl.mockResolvedValue(
      "https://example.com/signed-project-image",
    );
    mocks.auditLog.mockResolvedValue(undefined);
    mocks.notifyProjectProposalSubmitted.mockResolvedValue(undefined);
  });

  it("submits a proposal successfully without cleaning up its image", async () => {
    const { req, res, next } = createMocks();

    await actionSubmitRegionalProposal(req, res, next);

    expect(mocks.query).toHaveBeenCalledOnce();

    expect(mocks.uploadProjectImage).toHaveBeenCalledWith(
      "officer-123",
      req.file.buffer,
      "image/png",
      "project.png",
    );

    expect(mocks.createProject).toHaveBeenCalledWith({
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
    });

    expect(mocks.cleanupProjectFile).not.toHaveBeenCalled();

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

  it("cleans up the uploaded image when database insertion fails", async () => {
    const { req, res, next } = createMocks();
    const databaseError = new Error("Database insertion failed");

    mocks.createProject.mockRejectedValueOnce(databaseError);

    await actionSubmitRegionalProposal(req, res, next);

    expect(mocks.uploadProjectImage).toHaveBeenCalledOnce();

    expect(mocks.cleanupProjectFile).toHaveBeenCalledWith(
      "projects/random-image.png",
    );

    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(mocks.notifyProjectProposalSubmitted).not.toHaveBeenCalled();

    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(databaseError);
  });

  it("does not attempt cleanup when insertion fails without an uploaded image", async () => {
    const { req, res, next } = createMocks({
      file: null,
    });

    const databaseError = new Error("Database insertion failed");

    mocks.createProject.mockRejectedValueOnce(databaseError);

    await actionSubmitRegionalProposal(req, res, next);

    expect(mocks.uploadProjectImage).not.toHaveBeenCalled();

    expect(mocks.createProject).toHaveBeenCalledWith(
      expect.objectContaining({
        imagePath: null,
      }),
    );

    expect(mocks.cleanupProjectFile).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(databaseError);
  });

  it("rejects an officer without an active regional assignment before uploading", async () => {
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

    expect(mocks.uploadProjectImage).not.toHaveBeenCalled();
    expect(mocks.createProject).not.toHaveBeenCalled();
    expect(mocks.cleanupProjectFile).not.toHaveBeenCalled();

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
