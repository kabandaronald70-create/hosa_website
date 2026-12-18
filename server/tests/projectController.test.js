import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listProjects: vi.fn(),
  getProjectById: vi.fn(),
  createProject: vi.fn(),
  updateProjectStatus: vi.fn(),
  listMilestones: vi.fn(),
  createMilestone: vi.fn(),
  updateMilestoneStatus: vi.fn(),
  createAttachment: vi.fn(),
  listAttachments: vi.fn(),
  getAttachmentById: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  listOutreachOfficers: vi.fn(),
  updateFundsRaised: vi.fn(),
  listProjectApprovalQueue: vi.fn(),
  isProjectInApprovalQueue: vi.fn(),
  getProjectApprovalHistory: vi.fn(),
  decideProjectApproval: vi.fn(),
  listRegionalExpensesForProjectsManagerReview: vi.fn(),

  createProjectSignedUrl: vi.fn(),
  createDirectUploadAuthorization: vi.fn(),
  verifyDirectUpload: vi.fn(),
  bindAndConsumeDirectUploadAuthorization: vi.fn(),
  consumeDirectUploadAuthorization: vi.fn(),
  transactionClient: { query: vi.fn() },
  withTransaction: vi.fn(async (callback) =>
    callback(mocks.transactionClient)
  ),

  auditLog: vi.fn(),
  notifyProjectProposalSubmitted: vi.fn(),
  notifyProjectApprovalDecision: vi.fn(),
}));

vi.mock("../src/models/projectModel.js", () => ({
  listProjects: mocks.listProjects,
  getProjectById: mocks.getProjectById,
  createProject: mocks.createProject,
  updateProjectStatus: mocks.updateProjectStatus,
  listMilestones: mocks.listMilestones,
  createMilestone: mocks.createMilestone,
  updateMilestoneStatus: mocks.updateMilestoneStatus,
  createAttachment: mocks.createAttachment,
  listAttachments: mocks.listAttachments,
  getAttachmentById: mocks.getAttachmentById,
  updateProject: mocks.updateProject,
  deleteProject: mocks.deleteProject,
  listOutreachOfficers: mocks.listOutreachOfficers,
  updateFundsRaised: mocks.updateFundsRaised,
  listProjectApprovalQueue: mocks.listProjectApprovalQueue,
  isProjectInApprovalQueue: mocks.isProjectInApprovalQueue,
  getProjectApprovalHistory: mocks.getProjectApprovalHistory,
  decideProjectApproval: mocks.decideProjectApproval,
}));

vi.mock("../src/models/financeModel.js", () => ({
  listRegionalExpensesForProjectsManagerReview:
    mocks.listRegionalExpensesForProjectsManagerReview,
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
  consumeDirectUploadAuthorization:
    mocks.consumeDirectUploadAuthorization,
}));

vi.mock("../src/config/db.js", () => ({
  withTransaction: mocks.withTransaction,
}));

vi.mock("../src/services/auditService.js", () => ({
  auditLog: mocks.auditLog,
}));

vi.mock("../src/services/notificationsService.js", () => ({
  notifyProjectProposalSubmitted: mocks.notifyProjectProposalSubmitted,
  notifyProjectApprovalDecision: mocks.notifyProjectApprovalDecision,
}));

import {
  showAdminProjects,
  showProjectApprovalQueue,
  showProjectProposalReview,
  actionDecideProjectProposal,
  actionCreateProject,
  actionUploadProjectFile,
  createProjectImageUploadAuthorization,
  createProjectAttachmentUploadAuthorization,
  downloadPublicProjectAttachment,
  downloadAdminProjectAttachment,
  downloadProjectProposalAttachment,
  downloadPublicProjectImage,
  downloadAdminProjectImage,
  downloadProjectProposalImage,
} from "../src/controllers/projectController.js";

const project = {
  id: "project-123",
  title: "Regional Computer Lab",
  proposal_source: "regional_outreach",
  approval_status: "pending",
  approval_stage: "projects_manager",
  status: "proposed",
  created_by: "regional-officer-id",
  region: "Central",
  created_at: "2026-11-21T10:00:00.000Z",
};

function createMocks({
  userId = "reviewer-id",
  userRoles = ["admin"],
  leadershipRoles = ["Projects Manager"],
  params = { id: project.id },
  body = {},
} = {}) {
  const req = {
    user: { id: userId },
    userRoles,
    leadershipRoles,
    params,
    body,
    flash: vi.fn(),
  };

  const res = {
    render: vi.fn(),
    redirect: vi.fn(),
    status: vi.fn(),
    set: vi.fn(),
    json: vi.fn(),
  };

  res.status.mockReturnValue(res);
  res.set.mockReturnValue(res);

  return {
    req,
    res,
    next: vi.fn(),
  };
}

describe("Project Controller - Approval Queue", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.listProjectApprovalQueue.mockResolvedValue([]);
  });

  it("denies access to users without an eligible approval role", async () => {
    const { req, res, next } = createMocks({
      userRoles: ["member"],
      leadershipRoles: [],
    });

    await showProjectApprovalQueue(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("not authorized"),
    );

    expect(res.redirect).toHaveBeenCalledWith("/dashboard");
    expect(mocks.listProjectApprovalQueue).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("loads queues for every eligible approval stage", async () => {
    const pmProject = {
      ...project,
      approval_stage: "projects_manager",
      created_at: "2026-11-20T10:00:00.000Z",
    };

    const chairProject = {
      ...project,
      id: "project-456",
      approval_stage: "chairperson",
      created_at: "2026-11-21T10:00:00.000Z",
    };

    mocks.listProjectApprovalQueue.mockImplementation(async (stage) => {
      if (stage === "projects_manager") return [pmProject];
      if (stage === "chairperson") return [chairProject];
      return [];
    });

    const { req, res, next } = createMocks({
      leadershipRoles: ["Projects Manager", "Chairperson"],
    });

    await showProjectApprovalQueue(req, res, next);

    expect(mocks.listProjectApprovalQueue).toHaveBeenCalledTimes(2);

    expect(mocks.listProjectApprovalQueue).toHaveBeenCalledWith(
      "projects_manager",
      "reviewer-id",
    );

    expect(mocks.listProjectApprovalQueue).toHaveBeenCalledWith(
      "chairperson",
      "reviewer-id",
    );

    expect(res.render).toHaveBeenCalledWith(
      "admin/project-proposals",
      expect.objectContaining({
        projects: [pmProject, chairProject],
        eligibleStages: ["chairperson", "projects_manager"],
        layout: "layouts/app",
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("forwards queue-loading errors to error middleware", async () => {
    const error = new Error("Queue query failed");

    mocks.listProjectApprovalQueue.mockRejectedValue(error);

    const { req, res, next } = createMocks();

    await showProjectApprovalQueue(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });
});

describe("Project Controller - Proposal Review", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getProjectById.mockResolvedValue(project);

    mocks.isProjectInApprovalQueue.mockResolvedValue(true);

    mocks.getProjectApprovalHistory.mockResolvedValue([]);
  });

  it("renders a proposal and its approval history for an eligible reviewer", async () => {
    const history = [
      {
        actor_name: "Projects Manager",
        actor_role: "projects_manager",
        decision: "approved",
      },
    ];

    mocks.getProjectApprovalHistory.mockResolvedValue(history);

    const { req, res, next } = createMocks();

    await showProjectProposalReview(req, res, next);

    expect(mocks.getProjectById).toHaveBeenCalledWith(project.id);

    expect(mocks.isProjectInApprovalQueue).toHaveBeenCalledWith(
      "projects_manager",
      "reviewer-id",
      project.id,
    );

    expect(mocks.getProjectApprovalHistory).toHaveBeenCalledWith(project.id);

    expect(res.render).toHaveBeenCalledWith(
      "admin/project-proposal-review",
      expect.objectContaining({
        project,
        history,
        currentStage: "Projects Manager",
        layout: "layouts/app",
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("returns a 404 when the proposal does not exist", async () => {
    mocks.getProjectById.mockResolvedValue(null);

    const { req, res, next } = createMocks();

    await showProjectProposalReview(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.render).toHaveBeenCalledWith(
      "admin/404",
      expect.objectContaining({
        layout: "layouts/app",
      }),
    );

    expect(mocks.isProjectInApprovalQueue).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("prevents a reviewer from opening a proposal at another stage", async () => {
    mocks.getProjectById.mockResolvedValue({
      ...project,
      approval_stage: "chairperson",
    });

    const { req, res, next } = createMocks();

    await showProjectProposalReview(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("not awaiting review"),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(mocks.isProjectInApprovalQueue).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("prevents a reviewer who already participated from reopening the proposal", async () => {
    mocks.isProjectInApprovalQueue.mockResolvedValue(false);

    const { req, res, next } = createMocks();

    await showProjectProposalReview(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("already participated"),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(mocks.getProjectApprovalHistory).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });
});

describe("Project Controller - Proposal Decisions", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getProjectById.mockResolvedValue(project);

    mocks.isProjectInApprovalQueue.mockResolvedValue(true);

    mocks.decideProjectApproval.mockResolvedValue({
      ok: true,
      project: {
        ...project,
        approval_stage: "chairperson",
      },
      nextStage: "chairperson",
      completed: false,
      rejected: false,
    });

    mocks.auditLog.mockResolvedValue(undefined);
    mocks.notifyProjectApprovalDecision.mockResolvedValue(undefined);
  });

  it("rejects an invalid decision before loading the proposal", async () => {
    const { req, res, next } = createMocks({
      body: { decision: "maybe" },
    });

    await actionDecideProjectProposal(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("valid approval decision"),
    );

    expect(res.redirect).toHaveBeenCalledWith(
      `/admin/project-proposals/${project.id}`,
    );

    expect(mocks.getProjectById).not.toHaveBeenCalled();
    expect(mocks.decideProjectApproval).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("requires a reason when rejecting a proposal", async () => {
    const { req, res, next } = createMocks({
      body: {
        decision: "rejected",
        comments: "   ",
      },
    });

    await actionDecideProjectProposal(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("reason is required"),
    );

    expect(res.redirect).toHaveBeenCalledWith(
      `/admin/project-proposals/${project.id}`,
    );

    expect(mocks.getProjectById).not.toHaveBeenCalled();
    expect(mocks.decideProjectApproval).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("records approval and notifies the next approval stage", async () => {
    const { req, res, next } = createMocks({
      body: {
        decision: "approved",
        comments: "The proposal meets the requirements.",
      },
    });

    await actionDecideProjectProposal(req, res, next);

    expect(mocks.decideProjectApproval).toHaveBeenCalledWith({
      projectId: project.id,
      actorId: "reviewer-id",
      actorRole: "projects_manager",
      decision: "approved",
      comments: "The proposal meets the requirements.",
    });

    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "project.proposal_stage_approved",
        targetType: "project",
        targetId: project.id,
      }),
    );

    expect(mocks.notifyProjectApprovalDecision).toHaveBeenCalledWith({
      project: expect.objectContaining({
        id: project.id,
      }),
      actorUserId: "reviewer-id",
      decision: "approved",
      nextStage: "chairperson",
    });

    expect(req.flash).toHaveBeenCalledWith(
      "success",
      expect.stringContaining("Chairperson"),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(next).not.toHaveBeenCalled();
  });

  it("records rejection with the reason and notifies the submitter", async () => {
    const rejectedProject = {
      ...project,
      approval_status: "rejected",
      approval_stage: "rejected",
      rejection_reason: "The budget needs further justification.",
    };

    mocks.decideProjectApproval.mockResolvedValue({
      ok: true,
      project: rejectedProject,
      nextStage: null,
      completed: false,
      rejected: true,
    });

    const { req, res, next } = createMocks({
      body: {
        decision: "rejected",
        comments: "  The budget needs further justification.  ",
      },
    });

    await actionDecideProjectProposal(req, res, next);

    expect(mocks.decideProjectApproval).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: "rejected",
        comments: "The budget needs further justification.",
      }),
    );

    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "project.proposal_rejected",
      }),
    );

    expect(mocks.notifyProjectApprovalDecision).toHaveBeenCalledWith({
      project: rejectedProject,
      actorUserId: "reviewer-id",
      decision: "rejected",
      nextStage: null,
    });

    expect(req.flash).toHaveBeenCalledWith(
      "success",
      expect.stringContaining("submitting officer has been notified"),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(next).not.toHaveBeenCalled();
  });

  it("reports completion when Super Admin gives final approval", async () => {
    const approvedProject = {
      ...project,
      approval_status: "approved",
      approval_stage: "completed",
      status: "approved",
    };

    mocks.getProjectById.mockResolvedValue({
      ...project,
      approval_stage: "super_admin",
    });

    mocks.isProjectInApprovalQueue.mockResolvedValue(true);

    mocks.decideProjectApproval.mockResolvedValue({
      ok: true,
      project: approvedProject,
      nextStage: "completed",
      completed: true,
      rejected: false,
    });

    const { req, res, next } = createMocks({
      userRoles: ["super_admin"],
      leadershipRoles: [],
      body: { decision: "approved" },
    });

    await actionDecideProjectProposal(req, res, next);

    expect(mocks.decideProjectApproval).toHaveBeenCalledWith(
      expect.objectContaining({
        actorRole: "super_admin",
        decision: "approved",
      }),
    );

    expect(req.flash).toHaveBeenCalledWith(
      "success",
      expect.stringContaining("now approved for publication"),
    );

    expect(mocks.notifyProjectApprovalDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: "approved",
        nextStage: "completed",
      }),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(next).not.toHaveBeenCalled();
  });

  it("does not make a decision when the reviewer is not in the approval queue", async () => {
    mocks.isProjectInApprovalQueue.mockResolvedValue(false);

    const { req, res, next } = createMocks();

    await actionDecideProjectProposal(
      {
        ...req,
        body: { decision: "approved" },
      },
      res,
      next,
    );

    expect(mocks.decideProjectApproval).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(mocks.notifyProjectApprovalDecision).not.toHaveBeenCalled();

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("already participated"),
    );

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(next).not.toHaveBeenCalled();
  });

  it("forwards unexpected decision errors to error middleware", async () => {
    const error = new Error("Approval database failure");

    mocks.getProjectById.mockRejectedValue(error);

    const { req, res, next } = createMocks({
      body: { decision: "approved" },
    });

    await actionDecideProjectProposal(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.redirect).not.toHaveBeenCalled();
  });
});

describe("Project Controller - Projects Management Dashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.listProjects.mockResolvedValue([]);
    mocks.listOutreachOfficers.mockResolvedValue([]);
    mocks.listRegionalExpensesForProjectsManagerReview.mockResolvedValue([]);
  });

  it("loads Regional expense requests for an active Projects Manager", async () => {
    const regionalExpenses = [
      {
        id: "expense-123",
        title: "Regional Outreach Transport",
        amount: 250000,
        category: "Projects",
        description: "Transport for regional activities.",
        status: "pending",
        approval_stage: "projects_manager",
        submitted_office: "Regional Outreach",
        submitted_role: "regional_outreach_officer",
        first_name: "Regional",
        last_name: "Officer",
      },
    ];

    mocks.listRegionalExpensesForProjectsManagerReview.mockResolvedValue(
      regionalExpenses,
    );

    const { req, res, next } = createMocks({
      userRoles: ["admin"],
      leadershipRoles: ["Projects Manager"],
    });

    await showAdminProjects(req, res, next);

    expect(
      mocks.listRegionalExpensesForProjectsManagerReview,
    ).toHaveBeenCalledWith({ limit: 50 });

    expect(res.render).toHaveBeenCalledWith(
      "admin/projects",
      expect.objectContaining({
        canManageProjects: true,
        canReviewRegionalExpenses: true,
        regionalExpenses,
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("does not grant Projects Manager expense approval to Super Admin", async () => {
    const { req, res, next } = createMocks({
      userRoles: ["super_admin"],
      leadershipRoles: [],
    });

    await showAdminProjects(req, res, next);

    expect(
      mocks.listRegionalExpensesForProjectsManagerReview,
    ).not.toHaveBeenCalled();

    expect(res.render).toHaveBeenCalledWith(
      "admin/projects",
      expect.objectContaining({
        canManageProjects: true,
        canReviewRegionalExpenses: false,
        regionalExpenses: [],
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("does not grant Projects Manager expense approval to Chairperson", async () => {
    const { req, res, next } = createMocks({
      userRoles: ["admin"],
      leadershipRoles: ["Chairperson"],
    });

    await showAdminProjects(req, res, next);

    expect(
      mocks.listRegionalExpensesForProjectsManagerReview,
    ).not.toHaveBeenCalled();

    expect(res.render).toHaveBeenCalledWith(
      "admin/projects",
      expect.objectContaining({
        canManageProjects: false,
        canReviewRegionalExpenses: false,
        regionalExpenses: [],
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("recognizes Projects Manager titles case-insensitively", async () => {
    const { req, res, next } = createMocks({
      userRoles: ["admin"],
      leadershipRoles: ["  PROJECTS MANAGER  "],
    });

    await showAdminProjects(req, res, next);

    expect(
      mocks.listRegionalExpensesForProjectsManagerReview,
    ).toHaveBeenCalledWith({ limit: 50 });

    expect(res.render).toHaveBeenCalledWith(
      "admin/projects",
      expect.objectContaining({
        canReviewRegionalExpenses: true,
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("forwards dashboard loading errors to error middleware", async () => {
    const error = new Error("Regional expense review query failed");

    mocks.listRegionalExpensesForProjectsManagerReview.mockRejectedValue(error);

    const { req, res, next } = createMocks();

    await showAdminProjects(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });
});

describe("Project Controller - Direct Uploads", () => {
  const verifiedImage = {
    nonce: "image-nonce",
    userId: "reviewer-id",
    featureKey: "project_image",
    resourceType: "project",
    resourceId: null,
    bucketId: "project-files",
    storagePath: "image-123.png",
    originalName: "project.png",
    mimeType: "image/png",
    fileSizeBytes: 1024,
  };

  const verifiedAttachment = {
    nonce: "attachment-nonce",
    userId: "reviewer-id",
    featureKey: "project_attachment",
    resourceType: "project",
    resourceId: project.id,
    bucketId: "project-files",
    storagePath: "attachment-123.pdf",
    originalName: "report.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: 2048,
  };

  beforeEach(() => {
    vi.clearAllMocks();

    mocks.withTransaction.mockImplementation(async (callback) =>
      callback(mocks.transactionClient)
    );

    mocks.createDirectUploadAuthorization.mockResolvedValue({
      nonce: "new-upload-nonce",
      signedUrl: "https://storage.example/signed-upload",
      expiresAt: "2026-12-18T09:00:00.000Z",
      expiresIn: 600,
    });

    mocks.verifyDirectUpload.mockImplementation(async ({ featureKey }) =>
      featureKey === "project_image"
        ? verifiedImage
        : verifiedAttachment
    );

    mocks.bindAndConsumeDirectUploadAuthorization.mockResolvedValue(true);
    mocks.consumeDirectUploadAuthorization.mockResolvedValue(true);

    mocks.createProject.mockResolvedValue({
      id: "new-project-123",
      title: "Regional Computer Lab",
    });

    mocks.getProjectById.mockResolvedValue(project);
    mocks.createAttachment.mockResolvedValue({
      id: "attachment-123",
    });
  });

  it("creates a project image upload authorization", async () => {
    const { req, res, next } = createMocks({
      userId: "reviewer-id",
      body: {
        originalName: "project.png",
        fileSizeBytes: 1024,
        mimeType: "image/png",
      },
    });

    await createProjectImageUploadAuthorization(req, res, next);

    expect(mocks.createDirectUploadAuthorization).toHaveBeenCalledWith({
      userId: "reviewer-id",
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
        ok: true,
        nonce: "new-upload-nonce",
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("creates an attachment authorization for an existing project", async () => {
    const { req, res, next } = createMocks({
      body: {
        originalName: "report.pdf",
        fileSizeBytes: 2048,
        mimeType: "application/pdf",
      },
    });

    await createProjectAttachmentUploadAuthorization(req, res, next);

    expect(mocks.getProjectById).toHaveBeenCalledWith(project.id);
    expect(mocks.createDirectUploadAuthorization).toHaveBeenCalledWith({
      userId: "reviewer-id",
      featureKey: "project_attachment",
      originalName: "report.pdf",
      fileSizeBytes: 2048,
      mimeType: "application/pdf",
      resourceType: "project",
      resourceId: project.id,
      context: {},
    });

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when requesting an attachment authorization for a missing project", async () => {
    mocks.getProjectById.mockResolvedValue(null);

    const { req, res, next } = createMocks();

    await createProjectAttachmentUploadAuthorization(req, res, next);

    expect(mocks.createDirectUploadAuthorization).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({
      ok: false,
      message: "Project not found.",
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("creates a project and binds its image authorization in the same transaction", async () => {
    const { req, res, next } = createMocks({
      body: {
        title: "Regional Computer Lab",
        description: "A community computer lab",
        region: "Central",
        category: "Education",
        budget: "5000000",
        upload_nonce: "image-nonce",
      },
    });

    await actionCreateProject(req, res, next);

    expect(mocks.verifyDirectUpload).toHaveBeenCalledWith({
      nonce: "image-nonce",
      userId: "reviewer-id",
      featureKey: "project_image",
      resourceType: "project",
      resourceId: null,
      context: {},
    });

    expect(mocks.createProject).toHaveBeenCalledWith(
      expect.objectContaining({
        imagePath: verifiedImage.storagePath,
        createdBy: "reviewer-id",
      }),
      mocks.transactionClient,
    );

    expect(mocks.bindAndConsumeDirectUploadAuthorization).toHaveBeenCalledWith(
      mocks.transactionClient,
      expect.objectContaining({
        nonce: "image-nonce",
        featureKey: "project_image",
        storagePath: verifiedImage.storagePath,
        resourceType: "project",
        resourceId: "new-project-123",
      }),
    );

    expect(mocks.notifyProjectProposalSubmitted).toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/admin/projects");
    expect(next).not.toHaveBeenCalled();
  });

  it("does not create a project when image authorization consumption fails", async () => {
    mocks.bindAndConsumeDirectUploadAuthorization.mockResolvedValue(false);

    const { req, res, next } = createMocks({
      body: {
        title: "Regional Computer Lab",
        budget: "5000000",
        upload_nonce: "image-nonce",
      },
    });

    await actionCreateProject(req, res, next);

    expect(mocks.createProject).toHaveBeenCalled();
    expect(mocks.notifyProjectProposalSubmitted).not.toHaveBeenCalled();
    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "The project image authorization is invalid or has expired.",
    );
    expect(res.redirect).toHaveBeenCalledWith("/admin/projects");
    expect(next).not.toHaveBeenCalled();
  });

  it("creates attachment metadata and consumes its authorization transactionally", async () => {
    const { req, res, next } = createMocks({
      body: {
        title: "Project proposal",
        description: "Supporting report",
        upload_nonce: "attachment-nonce",
      },
    });

    await actionUploadProjectFile(req, res, next);

    expect(mocks.verifyDirectUpload).toHaveBeenCalledWith({
      nonce: "attachment-nonce",
      userId: "reviewer-id",
      featureKey: "project_attachment",
      resourceType: "project",
      resourceId: project.id,
      context: {},
    });

    expect(mocks.createAttachment).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: project.id,
        filePath: verifiedAttachment.storagePath,
        fileName: verifiedAttachment.originalName,
        uploadedBy: "reviewer-id",
        client: mocks.transactionClient,
      }),
    );

    expect(mocks.consumeDirectUploadAuthorization).toHaveBeenCalledWith(
      mocks.transactionClient,
      expect.objectContaining({
        nonce: "attachment-nonce",
        featureKey: "project_attachment",
        storagePath: verifiedAttachment.storagePath,
        resourceType: "project",
        resourceId: project.id,
      }),
    );

    expect(mocks.auditLog).toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith(
      `/admin/projects/${project.id}`,
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an attachment submission without an upload nonce", async () => {
    const { req, res, next } = createMocks();

    await actionUploadProjectFile(req, res, next);

    expect(mocks.getProjectById).not.toHaveBeenCalled();
    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
    expect(mocks.createAttachment).not.toHaveBeenCalled();
    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "Please select and upload a file first.",
    );
    expect(res.redirect).toHaveBeenCalledWith(
      `/admin/projects/${project.id}`,
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an attachment when authorization consumption fails", async () => {
    mocks.consumeDirectUploadAuthorization.mockResolvedValue(false);

    const { req, res, next } = createMocks({
      body: {
        title: "Project proposal",
        upload_nonce: "attachment-nonce",
      },
    });

    await actionUploadProjectFile(req, res, next);

    expect(mocks.createAttachment).toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "The attachment authorization is invalid or has expired.",
    );
    expect(res.redirect).toHaveBeenCalledWith(
      `/admin/projects/${project.id}`,
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("forwards unexpected attachment verification errors", async () => {
    const error = new Error("Upload authorization lookup failed");
    mocks.verifyDirectUpload.mockRejectedValue(error);

    const { req, res, next } = createMocks({
      body: { upload_nonce: "attachment-nonce" },
    });

    await actionUploadProjectFile(req, res, next);

    expect(mocks.createAttachment).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(error);
    expect(res.redirect).not.toHaveBeenCalled();
  });
});
describe("Project Controller - Protected Attachment Downloads", () => {
  const attachment = {
    id: "attachment-123",
    project_id: project.id,
    file_path: "projects/private/report.pdf",
    file_name: "report.pdf",
    project_approval_status: "approved",
    approval_stage: "projects_manager",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAttachmentById.mockResolvedValue(attachment);
    mocks.createProjectSignedUrl.mockResolvedValue(
      "https://signed.example/report.pdf",
    );
    mocks.isProjectInApprovalQueue.mockResolvedValue(true);
  });

  it("creates a signed URL for an approved public project attachment", async () => {
    const { req, res, next } = createMocks({
      params: { attachmentId: attachment.id },
    });

    await downloadPublicProjectAttachment(req, res, next);

    expect(mocks.getAttachmentById).toHaveBeenCalledWith(attachment.id);
    expect(mocks.createProjectSignedUrl).toHaveBeenCalledWith(
      attachment.file_path,
      attachment.file_name,
    );
    expect(res.redirect).toHaveBeenCalledWith(
      "https://signed.example/report.pdf",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when a public attachment does not exist", async () => {
    mocks.getAttachmentById.mockResolvedValue(null);

    const { req, res, next } = createMocks({
      params: { attachmentId: "missing" },
    });

    await downloadPublicProjectAttachment(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.render).toHaveBeenCalledWith(
      "public/404",
      expect.any(Object),
    );
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("denies public downloads for projects that are not approved", async () => {
    mocks.getAttachmentById.mockResolvedValue({
      ...attachment,
      project_approval_status: "pending",
    });

    const { req, res, next } = createMocks({
      params: { attachmentId: attachment.id },
    });

    await downloadPublicProjectAttachment(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("creates a signed URL for an existing admin attachment", async () => {
    const { req, res, next } = createMocks({
      params: { attachmentId: attachment.id },
    });

    await downloadAdminProjectAttachment(req, res, next);

    expect(mocks.createProjectSignedUrl).toHaveBeenCalledWith(
      attachment.file_path,
      attachment.file_name,
    );
    expect(res.redirect).toHaveBeenCalledWith(
      "https://signed.example/report.pdf",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when an admin attachment does not exist", async () => {
    mocks.getAttachmentById.mockResolvedValue(null);

    const { req, res, next } = createMocks({
      params: { attachmentId: "missing" },
    });

    await downloadAdminProjectAttachment(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("allows an eligible reviewer to download an attachment in their queue", async () => {
    mocks.getAttachmentById.mockResolvedValue({
      ...attachment,
      project_approval_status: "pending",
    });

    mocks.isProjectInApprovalQueue.mockResolvedValue(true);

    const { req, res, next } = createMocks({
      leadershipRoles: ["Projects Manager"],
      params: { attachmentId: attachment.id },
    });

    await downloadProjectProposalAttachment(req, res, next);

    expect(mocks.isProjectInApprovalQueue).toHaveBeenCalledWith(
      "projects_manager",
      req.user.id,
      attachment.project_id,
    );
    expect(mocks.createProjectSignedUrl).toHaveBeenCalledWith(
      attachment.file_path,
      attachment.file_name,
    );
    expect(res.redirect).toHaveBeenCalledWith(
      "https://signed.example/report.pdf",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("denies proposal downloads when the URL project does not own the attachment", async () => {
    mocks.getAttachmentById.mockResolvedValue({
      ...attachment,
      project_approval_status: "pending",
    });

    const { req, res, next } = createMocks({
      leadershipRoles: ["Projects Manager"],
      params: {
        id: "different-project",
        attachmentId: attachment.id,
      },
    });

    await downloadProjectProposalAttachment(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(mocks.isProjectInApprovalQueue).not.toHaveBeenCalled();
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });
  it("denies proposal downloads when the reviewer has no eligible role", async () => {
    mocks.getAttachmentById.mockResolvedValue({
      ...attachment,
      project_approval_status: "pending",
    });

    const { req, res, next } = createMocks({
      userRoles: ["member"],
      leadershipRoles: [],
      params: { attachmentId: attachment.id },
    });

    await downloadProjectProposalAttachment(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(mocks.isProjectInApprovalQueue).not.toHaveBeenCalled();
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("denies proposal downloads when the project is no longer in the review queue", async () => {
    mocks.getAttachmentById.mockResolvedValue({
      ...attachment,
      project_approval_status: "pending",
    });
    mocks.isProjectInApprovalQueue.mockResolvedValue(false);

    const { req, res, next } = createMocks({
      leadershipRoles: ["Projects Manager"],
      params: { attachmentId: attachment.id },
    });

    await downloadProjectProposalAttachment(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("denies proposal downloads after the project has been approved", async () => {
    const { req, res, next } = createMocks({
      leadershipRoles: ["Projects Manager"],
      params: { attachmentId: attachment.id },
    });

    await downloadProjectProposalAttachment(req, res, next);

    expect(mocks.isProjectInApprovalQueue).not.toHaveBeenCalled();
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(next).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Protected project image routes
// ---------------------------------------------------------------------------

describe("Project Controller - Protected Project Images", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isProjectInApprovalQueue.mockResolvedValue(false);
  });

  it("serves images only for approved public projects", async () => {
    const approvedProject = {
      ...project,
      approval_status: "approved",
      image_path: "project-images/project-123.png",
    };

    mocks.getProjectById.mockResolvedValue(approvedProject);
    mocks.createProjectSignedUrl.mockResolvedValue(
      "https://signed.example/project.png",
    );

    const { req, res, next } = createMocks();

    await downloadPublicProjectImage(req, res, next);

    expect(mocks.getProjectById).toHaveBeenCalledWith(project.id, {
      approvedOnly: true,
    });
    expect(mocks.createProjectSignedUrl).toHaveBeenCalledWith(
      approvedProject.image_path,
    );
    expect(res.set).toHaveBeenCalledWith(
      "Cache-Control",
      "private, no-store",
    );
    expect(res.redirect).toHaveBeenCalledWith(
      "https://signed.example/project.png",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when a public project image is unavailable", async () => {
    mocks.getProjectById.mockResolvedValue(null);

    const { req, res, next } = createMocks();

    await downloadPublicProjectImage(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("serves images to authorized project administrators", async () => {
    const adminProject = {
      ...project,
      image_path: "project-images/project-123.png",
    };

    mocks.getProjectById.mockResolvedValue(adminProject);
    mocks.createProjectSignedUrl.mockResolvedValue(
      "https://signed.example/admin-project.png",
    );

    const { req, res, next } = createMocks();

    await downloadAdminProjectImage(req, res, next);

    expect(mocks.getProjectById).toHaveBeenCalledWith(project.id);
    expect(mocks.createProjectSignedUrl).toHaveBeenCalledWith(
      adminProject.image_path,
    );
    expect(res.set).toHaveBeenCalledWith(
      "Cache-Control",
      "private, no-store",
    );
    expect(res.redirect).toHaveBeenCalledWith(
      "https://signed.example/admin-project.png",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when an admin project image does not exist", async () => {
    mocks.getProjectById.mockResolvedValue(null);

    const { req, res, next } = createMocks();

    await downloadAdminProjectImage(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("serves proposal images to eligible reviewers in their current queue", async () => {
    const pendingProject = {
      ...project,
      approval_status: "pending",
      approval_stage: "projects_manager",
      image_path: "project-images/proposal-123.png",
    };

    mocks.getProjectById.mockResolvedValue(pendingProject);
    mocks.isProjectInApprovalQueue.mockResolvedValue(true);
    mocks.createProjectSignedUrl.mockResolvedValue(
      "https://signed.example/proposal.png",
    );

    const { req, res, next } = createMocks({
      leadershipRoles: ["Projects Manager"],
    });

    await downloadProjectProposalImage(req, res, next);

    expect(mocks.isProjectInApprovalQueue).toHaveBeenCalledWith(
      "projects_manager",
      req.user.id,
      pendingProject.id,
    );
    expect(mocks.createProjectSignedUrl).toHaveBeenCalledWith(
      pendingProject.image_path,
    );
    expect(res.set).toHaveBeenCalledWith(
      "Cache-Control",
      "private, no-store",
    );
    expect(res.redirect).toHaveBeenCalledWith(
      "https://signed.example/proposal.png",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("denies proposal images to reviewers outside the eligible approval stage", async () => {
    mocks.getProjectById.mockResolvedValue({
      ...project,
      approval_status: "pending",
      approval_stage: "chairperson",
      image_path: "project-images/proposal-123.png",
    });

    const { req, res, next } = createMocks({
      leadershipRoles: ["Projects Manager"],
    });

    await downloadProjectProposalImage(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(mocks.isProjectInApprovalQueue).not.toHaveBeenCalled();
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("denies proposal images when the reviewer is no longer in the queue", async () => {
    mocks.getProjectById.mockResolvedValue({
      ...project,
      approval_status: "pending",
      image_path: "project-images/proposal-123.png",
    });
    mocks.isProjectInApprovalQueue.mockResolvedValue(false);

    const { req, res, next } = createMocks({
      leadershipRoles: ["Projects Manager"],
    });

    await downloadProjectProposalImage(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith("/admin/project-proposals");
    expect(mocks.createProjectSignedUrl).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("passes image signing errors to error middleware", async () => {
    mocks.getProjectById.mockResolvedValue({
      ...project,
      approval_status: "approved",
      image_path: "project-images/project-123.png",
    });

    const signingError = new Error("Storage signing failed");
    mocks.createProjectSignedUrl.mockRejectedValue(signingError);

    const { req, res, next } = createMocks();

    await downloadPublicProjectImage(req, res, next);

    expect(next).toHaveBeenCalledWith(signingError);
    expect(res.redirect).not.toHaveBeenCalled();
  });
});
