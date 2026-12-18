import {
  listProjects,
  getProjectById,
  createProject,
  updateProjectStatus,
  listMilestones,
  createMilestone,
  updateMilestoneStatus,
  createAttachment,
  listAttachments,
  getAttachmentById,
  updateProject,
  deleteProject,
  listOutreachOfficers,
  updateFundsRaised,
  listProjectApprovalQueue,
  isProjectInApprovalQueue,
  getProjectApprovalHistory,
  decideProjectApproval,
} from "../models/projectModel.js";
import { listRegionalExpensesForProjectsManagerReview } from "../models/financeModel.js";
import { createProjectSignedUrl } from "../services/projectFileService.js";
import { withTransaction } from "../config/db.js";
import {
  createDirectUploadAuthorization,
  verifyDirectUpload,
} from "../services/directUploadService.js";
import {
  bindAndConsumeDirectUploadAuthorization,
  consumeDirectUploadAuthorization,
} from "../models/directUploadAuthorizationModel.js";
import { auditLog } from "../services/auditService.js";
import {
  notifyProjectProposalSubmitted,
  notifyProjectApprovalDecision,
} from "../services/notificationsService.js";

function canManageProjects(req) {
  const systemRoles = (req.userRoles || []).map((role) =>
    String(role || "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_"),
  );

  const leadershipRoles = (req.leadershipRoles || []).map((role) =>
    String(role || "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_"),
  );

  return (
    systemRoles.includes("super_admin") ||
    leadershipRoles.includes("projects_manager")
  );
}

function isProjectsManager(req) {
  return (req.leadershipRoles || []).some(
    (role) =>
      String(role || "")
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, "_") === "projects_manager",
  );
}

// ---------------------------------------------------------------------------
// Public Views
// ---------------------------------------------------------------------------

export async function showPublicProjects(req, res, next) {
  try {
    const region = req.query.region || "";
    const status = req.query.status || "";
    const projects = await listProjects({ region, status, approvedOnly: true });

    res.render("public/projects", {
      title: "Projects & Regional Development — HOSA",
      projects,
      filters: { region, status },
      layout: "layouts/public",
    });
  } catch (err) {
    next(err);
  }
}

export async function showProjectDetails(req, res, next) {
  try {
    const project = await getProjectById(req.params.id, { approvedOnly: true });
    if (!project) {
      return res.status(404).render("public/404", {
        title: "Project not found",
        layout: "layouts/public",
      });
    }

    const [milestones, attachments] = await Promise.all([
      listMilestones(project.id),
      listAttachments(project.id),
    ]);

    res.render("public/project-detail", {
      title: `${project.title} — HOSA`,
      project,
      milestones,
      attachments,
      layout: "layouts/public",
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Admin Dashboard
// ---------------------------------------------------------------------------

export async function showAdminProjects(req, res, next) {
  try {
    const canReviewRegionalExpenses = isProjectsManager(req);

    const [projects, outreachOfficers, regionalExpenses] = await Promise.all([
      listProjects({ limit: 100 }),
      listOutreachOfficers(),
      canReviewRegionalExpenses
        ? listRegionalExpensesForProjectsManagerReview({ limit: 50 })
        : Promise.resolve([]),
    ]);

    res.render("admin/projects", {
      title: "Projects Management — Admin",
      projects,
      outreachOfficers,
      canManageProjects: canManageProjects(req),
      canReviewRegionalExpenses,
      regionalExpenses,
      projectManagementPage: true,
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}
export async function createProjectImageUploadAuthorization(req, res, next) {
  try {
    const authorization = await createDirectUploadAuthorization({
      userId: req.user.id,
      featureKey: "project_image",
      originalName: req.body?.originalName,
      fileSizeBytes: req.body?.fileSizeBytes,
      mimeType: req.body?.mimeType,
      resourceType: "project",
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

    return next(err);
  }
}

export async function actionCreateProject(req, res, next) {
  try {
    const {
      title,
      description,
      region,
      category,
      budget,
      start_date,
      end_date,
      lead_user_id,
    } = req.body;

    let verifiedUpload = null;

    if (req.body.upload_nonce) {
      verifiedUpload = await verifyDirectUpload({
        nonce: req.body.upload_nonce,
        userId: req.user.id,
        featureKey: "project_image",
        resourceType: "project",
        resourceId: null,
        context: {},
      });
    }

    const created = await withTransaction(async (client) => {
      const project = await createProject({
        title,
        description,
        region,
        category,
        budget: parseFloat(budget),
        startDate: start_date || null,
        endDate: end_date || null,
        leadUserId: lead_user_id || null,
        createdBy: req.user.id,
        proposalSource: "projects_manager",
        imagePath: verifiedUpload?.storagePath || null,
      }, client);

      if (verifiedUpload) {
        const consumed = await bindAndConsumeDirectUploadAuthorization(
          client,
          {
            nonce: verifiedUpload.nonce,
            userId: req.user.id,
            featureKey: "project_image",
            bucketId: verifiedUpload.bucketId,
            storagePath: verifiedUpload.storagePath,
            resourceType: "project",
            resourceId: project.id,
          },
        );

        if (!consumed) {
          const error = new Error(
            "The project image authorization is invalid or has expired.",
          );
          error.status = 409;
          throw error;
        }
      }

      return project;
    });

    await notifyProjectProposalSubmitted(created);

    req.flash("success", "Project proposal submitted.");
    return res.redirect("/admin/projects");
  } catch (err) {
    if (err.status && err.status < 500) {
      req.flash("error", err.message);
      return res.redirect("/admin/projects");
    }

    return next(err);
  }
}
export async function actionUpdateProjectStatus(req, res, next) {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const updatedProject = await updateProjectStatus(id, status);

    if (!updatedProject) {
      req.flash(
        "error",
        "This status change is not allowed. The project must complete approval first, and operational stages must follow the correct order.",
      );
      return res.redirect(`/admin/projects/${id}`);
    }

    await auditLog({
      req,
      action: `project.${status}`,
      targetType: "project",
      targetId: id,
    });

    req.flash("success", `Project marked as ${status}.`);
    res.redirect(`/admin/projects/${id}`);
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

export async function actionCreateMilestone(req, res, next) {
  try {
    const { project_id, title, target_date, description, assigned_region } =
      req.body;

    await createMilestone({
      projectId: project_id,
      title,
      targetDate: target_date || null,
      description: description || null,
      assignedRegion: assigned_region || null,
    });

    req.flash("success", "Milestone added.");
    res.redirect(`/admin/projects/${project_id}`);
  } catch (err) {
    next(err);
  }
}

export async function actionUpdateMilestoneStatus(req, res, next) {
  try {
    const { id } = req.params;
    const { status, project_id } = req.body;

    await updateMilestoneStatus(id, status);

    req.flash("success", "Milestone status updated.");
    res.redirect(`/admin/projects/${project_id}`);
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Project Files (Uploads)
// ---------------------------------------------------------------------------

export async function createProjectAttachmentUploadAuthorization(
  req,
  res,
  next,
) {
  try {
    const { id } = req.params;
    const project = await getProjectById(id);

    if (!project) {
      return res.status(404).json({
        ok: false,
        message: "Project not found.",
      });
    }

    const authorization = await createDirectUploadAuthorization({
      userId: req.user.id,
      featureKey: "project_attachment",
      originalName: req.body?.originalName,
      fileSizeBytes: req.body?.fileSizeBytes,
      mimeType: req.body?.mimeType,
      resourceType: "project",
      resourceId: project.id,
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

    return next(err);
  }
}

export async function actionUploadProjectFile(req, res, next) {
  try {
    const { id } = req.params;
    const { title, description, upload_nonce } = req.body;

    if (!upload_nonce) {
      req.flash("error", "Please select and upload a file first.");
      return res.redirect(`/admin/projects/${id}`);
    }

    const project = await getProjectById(id);

    if (!project) {
      req.flash("error", "Project not found.");
      return res.redirect("/admin/projects");
    }

    const verifiedUpload = await verifyDirectUpload({
      nonce: upload_nonce,
      userId: req.user.id,
      featureKey: "project_attachment",
      resourceType: "project",
      resourceId: project.id,
      context: {},
    });

    const attachment = await withTransaction(async (client) => {
      const created = await createAttachment({
        projectId: project.id,
        title,
        description,
        filePath: verifiedUpload.storagePath,
        fileName: verifiedUpload.originalName,
        uploadedBy: req.user.id,
        client,
      });

      const consumed = await consumeDirectUploadAuthorization(
        client,
        {
          nonce: verifiedUpload.nonce,
          userId: req.user.id,
          featureKey: "project_attachment",
          bucketId: verifiedUpload.bucketId,
          storagePath: verifiedUpload.storagePath,
          resourceType: "project",
          resourceId: project.id,
        },
      );

      if (!consumed) {
        const error = new Error(
          "The attachment authorization is invalid or has expired.",
        );
        error.status = 409;
        throw error;
      }

      return created;
    });

    await auditLog({
      req,
      action: "project.file_uploaded",
      targetType: "project",
      targetId: id,
      metadata: {
        title,
        file: verifiedUpload.originalName,
        attachmentId: attachment.id,
      },
    });

    req.flash("success", "File uploaded successfully.");
    return res.redirect(`/admin/projects/${id}`);
  } catch (err) {
    if (err.status && err.status < 500) {
      req.flash("error", err.message);
      return res.redirect(`/admin/projects/${req.params.id}`);
    }

    return next(err);
  }
}
export async function actionUpdateProject(req, res, next) {
  try {
    const { id } = req.params;
    const {
      title,
      description,
      region,
      category,
      budget,
      start_date,
      end_date,
      funds_raised,
    } = req.body;

    const updated = await updateProject(id, {
      title,
      description,
      region,
      category,
      budget: parseFloat(budget),
      startDate: start_date || null,
      endDate: end_date || null,
      fundsRaised: parseFloat(funds_raised) || 0,
    });

    if (!updated) {
      req.flash("error", "Project not found.");
      return res.redirect("/admin/projects");
    }

    await auditLog({
      req,
      action: "project.updated",
      targetType: "project",
      targetId: id,
      metadata: { title: updated.title },
    });

    req.flash("success", "Project updated successfully.");
    res.redirect(`/admin/projects/${id}`);
  } catch (err) {
    next(err);
  }
}

export async function actionDeleteProject(req, res, next) {
  try {
    const { id } = req.params;
    const project = await getProjectById(id);
    if (!project) {
      req.flash("error", "Project not found.");
      return res.redirect("/admin/projects");
    }

    await deleteProject(id);

    await auditLog({
      req,
      action: "project.deleted",
      targetType: "project",
      targetId: id,
      metadata: { title: project.title },
    });

    req.flash("success", "Project deleted.");
    res.redirect("/admin/projects");
  } catch (err) {
    next(err);
  }
}

export async function showAdminProjectDetail(req, res, next) {
  try {
    const project = await getProjectById(req.params.id);

    if (!project) {
      return res.status(404).render("admin/404", {
        title: "Project not found",
        layout: "layouts/app",
      });
    }

    const [milestones, attachments] = await Promise.all([
      listMilestones(project.id),
      listAttachments(project.id),
    ]);

    res.render("admin/project-detail", {
      title: `Project: ${project.title} — Admin`,
      project,
      milestones,
      attachments,
      canManageProjects: canManageProjects(req),
      projectManagementPage: true,
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

export async function actionUpdateFundsRaised(req, res, next) {
  try {
    const { id } = req.params;
    const { funds_raised } = req.body;
    const amount = parseFloat(funds_raised) || 0;

    await updateFundsRaised(id, amount);

    await auditLog({
      req,
      action: "project.funds_updated",
      targetType: "project",
      targetId: id,
      metadata: { amount },
    });

    req.flash("success", "Funds raised updated.");
    res.redirect(`/admin/projects/${id}`);
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Project Proposal Approval Workflow
// ---------------------------------------------------------------------------

function getEligibleProjectApprovalStages(req) {
  const stages = [];

  if (req.userRoles?.includes("super_admin")) {
    stages.push("super_admin");
  }

  if (req.leadershipRoles?.includes("Chairperson")) {
    stages.push("chairperson");
  }

  if (req.leadershipRoles?.includes("Projects Manager")) {
    stages.push("projects_manager");
  }

  return stages;
}

function getProjectApprovalStageLabel(stage) {
  const labels = {
    projects_manager: "Projects Manager",
    chairperson: "Chairperson",
    super_admin: "Super Admin",
  };

  return labels[stage] || stage;
}

/**
 * Displays proposals awaiting the current user's eligible approval stages.
 */
export async function showProjectApprovalQueue(req, res, next) {
  try {
    const eligibleStages = getEligibleProjectApprovalStages(req);

    if (eligibleStages.length === 0) {
      req.flash("error", "You are not authorized to review project proposals.");
      return res.redirect("/dashboard");
    }

    const queues = await Promise.all(
      eligibleStages.map((stage) =>
        listProjectApprovalQueue(stage, req.user.id),
      ),
    );

    const projects = queues
      .flat()
      .sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      );

    res.render("admin/project-proposals", {
      title: "Project Proposal Approvals � Admin",
      projects,
      eligibleStages,
      getProjectApprovalStageLabel,
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Displays a proposal and its approval history to an eligible reviewer.
 */
export async function showProjectProposalReview(req, res, next) {
  try {
    const { id } = req.params;
    const eligibleStages = getEligibleProjectApprovalStages(req);

    if (eligibleStages.length === 0) {
      req.flash("error", "You are not authorized to review project proposals.");
      return res.redirect("/dashboard");
    }

    const project = await getProjectById(id);

    if (!project) {
      return res.status(404).render("admin/404", {
        title: "Project proposal not found",
        layout: "layouts/app",
      });
    }

    if (
      project.approval_status !== "pending" ||
      !eligibleStages.includes(project.approval_stage)
    ) {
      req.flash(
        "error",
        "This proposal is not awaiting review at one of your approval stages.",
      );
      return res.redirect("/admin/project-proposals");
    }

    // The queue also excludes reviewers who already participated.
    const isEligible = await isProjectInApprovalQueue(
      project.approval_stage,
      req.user.id,
      project.id,
    );

    if (!isEligible) {
      req.flash(
        "error",
        "You have already participated in this proposal's approval process or it is no longer available.",
      );
      return res.redirect("/admin/project-proposals");
    }

    const history = await getProjectApprovalHistory(project.id);

    res.render("admin/project-proposal-review", {
      title: `Review Proposal: ${project.title}`,
      project,
      history,
      currentStage: getProjectApprovalStageLabel(project.approval_stage),
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Downloads an attachment belonging to an approved public project.
 */
export async function downloadPublicProjectAttachment(req, res, next) {
  try {
    const attachment = await getAttachmentById(req.params.attachmentId);

    if (!attachment || attachment.project_approval_status !== "approved") {
      return res.status(404).render("public/404", {
        title: "Project attachment not found",
        layout: "layouts/public",
      });
    }

    const signedUrl = await createProjectSignedUrl(
      attachment.file_path,
      attachment.file_name,
    );

    res.set("Cache-Control", "private, no-store");
    return res.redirect(signedUrl);
  } catch (err) {
    next(err);
  }
}

/**
 * Downloads an attachment for an authorized project administrator.
 */
export async function downloadAdminProjectAttachment(req, res, next) {
  try {
    const attachment = await getAttachmentById(req.params.attachmentId);

    if (!attachment) {
      return res.status(404).render("admin/404", {
        title: "Project attachment not found",
        layout: "layouts/app",
      });
    }

    const signedUrl = await createProjectSignedUrl(
      attachment.file_path,
      attachment.file_name,
    );

    res.set("Cache-Control", "private, no-store");
    return res.redirect(signedUrl);
  } catch (err) {
    next(err);
  }
}

/**
 * Downloads a proposal attachment only for an eligible reviewer
 * who is still authorized to participate in the current approval stage.
 */
export async function downloadProjectProposalAttachment(req, res, next) {
  try {
    const attachment = await getAttachmentById(req.params.attachmentId);

    if (!attachment) {
      return res.status(404).render("admin/404", {
        title: "Project attachment not found",
        layout: "layouts/app",
      });
    }

    if (
      req.params.id &&
      String(req.params.id) !== String(attachment.project_id)
    ) {
      req.flash("error", "You are not authorized to access this proposal.");
      return res.redirect("/admin/project-proposals");
    }

    const project = {
      id: attachment.project_id,
      approval_status: attachment.project_approval_status,
      approval_stage: attachment.approval_stage,
    };

    const eligibleStages = getEligibleProjectApprovalStages(req);

    if (
      project.approval_status !== "pending" ||
      !eligibleStages.includes(project.approval_stage)
    ) {
      req.flash("error", "You are not authorized to access this proposal.");
      return res.redirect("/admin/project-proposals");
    }

    const isEligible = await isProjectInApprovalQueue(
      project.approval_stage,
      req.user.id,
      project.id,
    );

    if (!isEligible) {
      req.flash(
        "error",
        "This proposal is no longer available in your review queue.",
      );
      return res.redirect("/admin/project-proposals");
    }

    const signedUrl = await createProjectSignedUrl(
      attachment.file_path,
      attachment.file_name,
    );

    res.set("Cache-Control", "private, no-store");
    return res.redirect(signedUrl);
  } catch (err) {
    next(err);
  }
}

/**
 * Serves an image belonging to an approved public project.
 */
export async function downloadPublicProjectImage(req, res, next) {
  try {
    const project = await getProjectById(req.params.id, {
      approvedOnly: true,
    });

    if (!project || !project.image_path) {
      return res.status(404).render("public/404", {
        title: "Project image not found",
        layout: "layouts/public",
      });
    }

    const signedUrl = await createProjectSignedUrl(project.image_path);
    res.set("Cache-Control", "private, no-store");
    return res.redirect(signedUrl);
  } catch (err) {
    next(err);
  }
}

/**
 * Serves an image to an authorized project administrator.
 * Route access is enforced by requireProjectAccess.
 */
export async function downloadAdminProjectImage(req, res, next) {
  try {
    const project = await getProjectById(req.params.id);

    if (!project || !project.image_path) {
      return res.status(404).render("admin/404", {
        title: "Project image not found",
        layout: "layouts/app",
      });
    }

    const signedUrl = await createProjectSignedUrl(project.image_path);
    res.set("Cache-Control", "private, no-store");
    return res.redirect(signedUrl);
  } catch (err) {
    next(err);
  }
}

/**
 * Serves a proposal image only to a reviewer currently eligible
 * for the proposal's approval stage and review queue.
 */
export async function downloadProjectProposalImage(req, res, next) {
  try {
    const { id } = req.params;
    const eligibleStages = getEligibleProjectApprovalStages(req);
    const project = await getProjectById(id);

    if (!project || !project.image_path) {
      return res.status(404).render("admin/404", {
        title: "Project proposal image not found",
        layout: "layouts/app",
      });
    }

    if (
      project.approval_status !== "pending" ||
      !eligibleStages.includes(project.approval_stage)
    ) {
      req.flash("error", "You are not authorized to access this proposal.");
      return res.redirect("/admin/project-proposals");
    }

    const isEligible = await isProjectInApprovalQueue(
      project.approval_stage,
      req.user.id,
      project.id,
    );

    if (!isEligible) {
      req.flash(
        "error",
        "This proposal is no longer available in your review queue.",
      );
      return res.redirect("/admin/project-proposals");
    }

    const signedUrl = await createProjectSignedUrl(project.image_path);
    res.set("Cache-Control", "private, no-store");
    return res.redirect(signedUrl);
  } catch (err) {
    next(err);
  }
}

/**
 * Processes an approval or rejection at the proposal's current stage.
 */
export async function actionDecideProjectProposal(req, res, next) {
  try {
    const { id } = req.params;
    const decision =
      typeof req.body.decision === "string"
        ? req.body.decision.trim().toLowerCase()
        : "";

    const comments =
      typeof req.body.comments === "string" ? req.body.comments.trim() : "";

    if (!["approved", "rejected"].includes(decision)) {
      req.flash("error", "Please select a valid approval decision.");
      return res.redirect(`/admin/project-proposals/${id}`);
    }

    if (decision === "rejected" && !comments) {
      req.flash("error", "A reason is required when rejecting a proposal.");
      return res.redirect(`/admin/project-proposals/${id}`);
    }

    const eligibleStages = getEligibleProjectApprovalStages(req);
    const project = await getProjectById(id);

    if (!project) {
      req.flash("error", "Project proposal not found.");
      return res.redirect("/admin/project-proposals");
    }

    if (
      project.approval_status !== "pending" ||
      !eligibleStages.includes(project.approval_stage)
    ) {
      req.flash(
        "error",
        "You are not authorized to make a decision at this proposal's current approval stage.",
      );
      return res.redirect("/admin/project-proposals");
    }

    // Confirm eligibility without loading the entire approval queue.
    const isEligible = await isProjectInApprovalQueue(
      project.approval_stage,
      req.user.id,
      project.id,
    );

    if (!isEligible) {
      req.flash(
        "error",
        "You have already participated in this proposal's approval process or it is no longer available.",
      );
      return res.redirect("/admin/project-proposals");
    }

    // The stage comes from the database, never from submitted form data.
    const actorRole = project.approval_stage;

    const result = await decideProjectApproval({
      projectId: project.id,
      actorId: req.user.id,
      actorRole,
      decision,
      comments: comments || null,
    });

    if (!result.ok) {
      const failureMessages = {
        not_found: "Project proposal not found.",
        not_pending: "This proposal has already received a final decision.",
        unauthorized:
          "Your required leadership appointment is not currently active.",
        invalid_proposal_source:
          "This proposal has an invalid approval configuration.",
        invalid_approval_sequence:
          "The proposal's approval sequence is invalid.",
        incomplete_approval_history:
          "The proposal's approval history is incomplete.",
        already_participated:
          "You have already participated in this proposal's approval process.",
        wrong_stage: "This proposal is awaiting a different approval stage.",
        submitter_cannot_approve:
          "You cannot approve a proposal that you submitted.",
      };

      req.flash(
        "error",
        failureMessages[result.reason] ||
          "The proposal decision could not be completed.",
      );

      return res.redirect("/admin/project-proposals");
    }

    await auditLog({
      req,
      action:
        decision === "rejected"
          ? "project.proposal_rejected"
          : "project.proposal_stage_approved",
      targetType: "project",
      targetId: project.id,
      metadata: {
        title: project.title,
        proposalSource: project.proposal_source,
        approvalStage: actorRole,
        decision,
        nextStage: result.nextStage,
        comments: comments || null,
      },
    });

    await notifyProjectApprovalDecision({
      project: result.project,
      actorUserId: req.user.id,
      decision,
      nextStage: result.nextStage,
    });

    if (result.rejected) {
      req.flash(
        "success",
        "Proposal rejected. The submitting officer has been notified.",
      );
    } else if (result.completed) {
      req.flash(
        "success",
        "All approval stages are complete. The proposal is now approved for publication.",
      );
    } else {
      req.flash(
        "success",
        `Approval recorded. The proposal is now awaiting ${getProjectApprovalStageLabel(result.nextStage)} review.`,
      );
    }

    res.redirect("/admin/project-proposals");
  } catch (err) {
    next(err);
  }
}
