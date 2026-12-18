import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  createRegionalReport: vi.fn(),
  createDirectUploadAuthorization: vi.fn(),
  verifyDirectUpload: vi.fn(),
  withTransaction: vi.fn(),
  bindAndConsumeDirectUploadAuthorization: vi.fn(),
  cleanupRegionalReportFile: vi.fn(),
  auditLog: vi.fn(),
  transactionClient: {},
}));

vi.mock("../src/config/db.js", () => ({
  query: mocks.query,
  withTransaction: mocks.withTransaction,
}));

vi.mock("../src/models/projectModel.js", () => ({
  createProject: vi.fn(),
  listProjects: vi.fn(),
}));

vi.mock("../src/services/projectFileService.js", () => ({
  uploadProjectImage: vi.fn(),
}));

vi.mock("../src/services/auditService.js", () => ({
  auditLog: mocks.auditLog,
}));

vi.mock("../src/models/regionalModel.js", () => ({
  createRegionalReport: mocks.createRegionalReport,
  listRegionalReports: vi.fn(),
  updateRegionalReport: vi.fn(),
  deleteRegionalReport: vi.fn(),
}));

vi.mock("../src/services/regionalReportFileService.js", () => ({
  cleanupRegionalReportFile: mocks.cleanupRegionalReportFile,
  createRegionalReportSignedUrl: vi.fn(),
}));

vi.mock("../src/services/directUploadService.js", () => ({
  createDirectUploadAuthorization: mocks.createDirectUploadAuthorization,
  verifyDirectUpload: mocks.verifyDirectUpload,
}));

vi.mock("../src/models/directUploadAuthorizationModel.js", () => ({
  bindAndConsumeDirectUploadAuthorization:
    mocks.bindAndConsumeDirectUploadAuthorization,
}));

import {
  actionSubmitReport,
  createRegionalReportUploadAuthorization,
} from "../src/controllers/regionalController.js";

const verifiedUpload = {
  nonce: "upload-nonce",
  userId: "officer-123",
  featureKey: "regional_report",
  resourceType: "regional_report",
  resourceId: null,
  context: {},
  bucketId: "regional-reports",
  storagePath: "officer-123/random-file.pdf",
  originalName: "monthly-report.pdf",
  mimeType: "application/pdf",
  fileSizeBytes: 12345,
};

function createMocks({ uploadNonce = "upload-nonce" } = {}) {
  const req = {
    user: {
      id: "officer-123",
    },
    body: {
      title: "Monthly Report",
      report_type: "Monthly Report",
      content: "Monthly regional activities.",
      upload_nonce: uploadNonce,
    },
  };

  const res = {
    redirect: vi.fn().mockReturnThis(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };

  const next = vi.fn();

  req.flash = vi.fn();

  return { req, res, next };
}

describe("Regional Report Submission", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.query.mockResolvedValue({
      rows: [
        {
          office_title: "Outreach Officer (Central)",
        },
      ],
    });

    mocks.createRegionalReport.mockResolvedValue({
      id: "report-123",
    });

    mocks.createDirectUploadAuthorization.mockResolvedValue({
      nonce: "upload-nonce",
      signedUrl: "https://storage.example/signed-upload",
      expiresIn: 600,
    });

    mocks.verifyDirectUpload.mockResolvedValue(verifiedUpload);

    mocks.withTransaction.mockImplementation(async (callback) =>
      callback(mocks.transactionClient),
    );

    mocks.bindAndConsumeDirectUploadAuthorization.mockResolvedValue(true);

    mocks.cleanupRegionalReportFile.mockResolvedValue(undefined);
    mocks.auditLog.mockResolvedValue(undefined);
  });

  it("creates a regional report upload authorization", async () => {
    const { req, res, next } = createMocks();

    req.body = {
      originalName: "monthly-report.pdf",
      fileSizeBytes: 12345,
      mimeType: "application/pdf",
    };

    await createRegionalReportUploadAuthorization(req, res, next);

    expect(mocks.createDirectUploadAuthorization).toHaveBeenCalledWith({
      userId: "officer-123",
      featureKey: "regional_report",
      originalName: "monthly-report.pdf",
      fileSizeBytes: 12345,
      mimeType: "application/pdf",
      resourceType: "regional_report",
      resourceId: null,
      context: {},
    });

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        nonce: "upload-nonce",
        signedUrl: "https://storage.example/signed-upload",
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("submits a report with a verified attachment successfully", async () => {
    const { req, res, next } = createMocks();

    await actionSubmitReport(req, res, next);

    expect(mocks.verifyDirectUpload).toHaveBeenCalledWith({
      nonce: "upload-nonce",
      userId: "officer-123",
      featureKey: "regional_report",
      resourceType: "regional_report",
      resourceId: null,
      context: {},
    });

    expect(mocks.withTransaction).toHaveBeenCalledOnce();

    expect(mocks.createRegionalReport).toHaveBeenCalledWith(
      {
        region: "Central",
        title: "Monthly Report",
        reportType: "Monthly Report",
        content: "Monthly regional activities.",
        filePath: "officer-123/random-file.pdf",
        fileName: "monthly-report.pdf",
        submittedBy: "officer-123",
      },
      mocks.transactionClient,
    );

    expect(
      mocks.bindAndConsumeDirectUploadAuthorization,
    ).toHaveBeenCalledWith(mocks.transactionClient, {
      nonce: "upload-nonce",
      userId: "officer-123",
      featureKey: "regional_report",
      bucketId: "regional-reports",
      storagePath: "officer-123/random-file.pdf",
      resourceType: "regional_report",
      resourceId: "report-123",
    });

    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "regional_report.submitted",
        targetId: "report-123",
      }),
    );

    expect(req.flash).toHaveBeenCalledWith(
      "success",
      "Report submitted successfully.",
    );

    expect(res.redirect).toHaveBeenCalledWith("/regional/reports");
    expect(mocks.cleanupRegionalReportFile).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("submits a report without an optional attachment", async () => {
    const { req, res, next } = createMocks({
      uploadNonce: "",
    });

    await actionSubmitReport(req, res, next);

    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();

    expect(mocks.createRegionalReport).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: null,
        fileName: null,
      }),
      mocks.transactionClient,
    );

    expect(
      mocks.bindAndConsumeDirectUploadAuthorization,
    ).not.toHaveBeenCalled();

    expect(mocks.auditLog).toHaveBeenCalledOnce();
    expect(res.redirect).toHaveBeenCalledWith("/regional/reports");
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an invalid or expired upload authorization", async () => {
    const { req, res, next } = createMocks();

    const authorizationError = new Error(
      "The regional report attachment authorization is invalid or has expired.",
    );

    mocks.verifyDirectUpload.mockRejectedValueOnce(authorizationError);

    await actionSubmitReport(req, res, next);

    expect(mocks.createRegionalReport).not.toHaveBeenCalled();
    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(mocks.cleanupRegionalReportFile).not.toHaveBeenCalled();

    expect(next).toHaveBeenCalledWith(authorizationError);
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("rejects a report when authorization consumption fails", async () => {
    const { req, res, next } = createMocks();

    mocks.bindAndConsumeDirectUploadAuthorization.mockResolvedValueOnce(false);

    await actionSubmitReport(req, res, next);

    expect(mocks.createRegionalReport).toHaveBeenCalledOnce();
    expect(
      mocks.bindAndConsumeDirectUploadAuthorization,
    ).toHaveBeenCalledOnce();

    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(mocks.cleanupRegionalReportFile).not.toHaveBeenCalled();

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 409,
        message: expect.stringContaining("authorization is invalid or has expired"),
      }),
    );

    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("does not delete an uploaded object when the database transaction fails", async () => {
    const { req, res, next } = createMocks();

    const databaseError = new Error("Database transaction failed");

    mocks.withTransaction.mockRejectedValueOnce(databaseError);

    await actionSubmitReport(req, res, next);

    expect(mocks.verifyDirectUpload).toHaveBeenCalledOnce();
    expect(mocks.createRegionalReport).not.toHaveBeenCalled();
    expect(mocks.cleanupRegionalReportFile).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();

    expect(next).toHaveBeenCalledWith(databaseError);
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("rejects an invalid report type before querying the officer assignment", async () => {
    const { req, res, next } = createMocks();

    req.body.report_type = "Unknown Report";

    await actionSubmitReport(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "Select a valid report type.",
    );

    expect(res.redirect).toHaveBeenCalledWith("/regional/reports/new");
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
    expect(mocks.createRegionalReport).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an empty report title before querying the officer assignment", async () => {
    const { req, res, next } = createMocks();

    req.body.title = "   ";

    await actionSubmitReport(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "Report title and content are required.",
    );

    expect(res.redirect).toHaveBeenCalledWith("/regional/reports/new");
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
    expect(mocks.createRegionalReport).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an officer without an active regional assignment", async () => {
    const { req, res, next } = createMocks();

    mocks.query.mockResolvedValueOnce({
      rows: [],
    });

    await actionSubmitReport(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "You are not assigned as an Outreach Officer.",
    );

    expect(res.redirect).toHaveBeenCalledWith("/dashboard");
    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
    expect(mocks.createRegionalReport).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });
});