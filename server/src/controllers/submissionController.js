import { createPendingStory, listMyStories } from "../models/storyModel.js";
import {
  createPendingOpportunity,
  getActiveOpportunityCategoryByName,
  listActiveOpportunityCategories,
  listMyOpportunities,
} from "../models/opportunityModel.js";
import { listMyEventSubmissions } from "../models/eventSubmissionModel.js";
import {
  storySubmissionSchema,
  opportunitySubmissionSchema,
  normalizeStoryFields,
  normalizeOpportunityFields,
  flattenZodError,
} from "../validators/submissionValidators.js";
import { uniqueSlug } from "../services/slugService.js";
import { logger } from "../utils/logger.js";

export function showNewStoryForm(req, res) {
  res.render("submissions/story-new", {
    title: "Submit a story — HOSA",
    values: {},
    fieldErrors: {},
    layout: "layouts/app", // ← Added
  });
}

export async function submitNewStory(req, res, next) {
  const parsed = storySubmissionSchema.safeParse(req.body);
  if (!parsed.success) {
    const { fieldErrors } = flattenZodError(parsed.error);
    return res.status(400).render("submissions/story-new", {
      title: "Submit a story — HOSA",
      values: req.body,
      fieldErrors,
      layout: "layouts/app", // ← Added
    });
  }

  try {
    const fields = normalizeStoryFields(parsed.data);
    const slug = await uniqueSlug("stories", fields.title);
    const created = await createPendingStory({
      slug,
      title: fields.title,
      body: fields.body,
      excerpt: fields.excerpt,
      category: fields.category,
      authorUserId: req.user.id,
    });
    req.flash(
      "success",
      `Story submitted for review. A moderator will look at "${created.title}" soon.`,
    );
    res.redirect("/dashboard/submissions");
  } catch (err) {
    logger.error({ err }, "Story submission failed");
    next(err);
  }
}

export async function showNewOpportunityForm(req, res, next) {
  try {
    const categories = await listActiveOpportunityCategories();
    res.render("submissions/opportunity-new", {
      title: "Submit an opportunity — HOSA",
      values: {},
      fieldErrors: {},
      categories,
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

export async function submitNewOpportunity(req, res, next) {
  const parsed = opportunitySubmissionSchema.safeParse(req.body);

  try {
    const categories = await listActiveOpportunityCategories();

    if (!parsed.success) {
      const { fieldErrors } = flattenZodError(parsed.error);
      return res.status(400).render("submissions/opportunity-new", {
        title: "Submit an opportunity — HOSA",
        values: req.body,
        fieldErrors,
        categories,
        layout: "layouts/app",
      });
    }

    const fields = normalizeOpportunityFields(parsed.data);
    const categoryName =
      fields.type_label?.toLowerCase() === "job"
        ? "Jobs"
        : fields.type_label;

    const category = categoryName
      ? await getActiveOpportunityCategoryByName(categoryName)
      : null;

    if (categoryName && !category) {
      return res.status(400).render("submissions/opportunity-new", {
        title: "Submit an opportunity — HOSA",
        values: req.body,
        fieldErrors: {
          type_label: "Please select an available opportunity category.",
        },
        categories,
        layout: "layouts/app",
      });
    }

    const slug = await uniqueSlug("opportunities", fields.title);
    const created = await createPendingOpportunity({
      slug,
      title: fields.title,
      typeLabel: fields.type_label,
      categoryId: category?.id ?? null,
      employer: fields.employer,
      location: fields.location,
      description: fields.description,
      applicationUrl: fields.application_url,
      deadline: fields.deadline,
      authorUserId: req.user.id,
    });

    req.flash(
      "success",
      `Opportunity submitted for review. A moderator will look at "${created.title}" soon.`,
    );
    res.redirect("/dashboard/submissions");
  } catch (err) {
    logger.error({ err }, "Opportunity submission failed");
    next(err);
  }
}

export async function showMySubmissions(req, res, next) {
  try {
    const [stories, opportunities, eventSubmissions] = await Promise.all([
      listMyStories(req.user.id),
      listMyOpportunities(req.user.id),
      listMyEventSubmissions(req.user.id),
    ]);
    res.render("submissions/my-submissions", {
      title: "My submissions — HOSA",
      stories,
      opportunities,
      eventSubmissions,
      layout: "layouts/app", // ← Added
    });
  } catch (err) {
    next(err);
  }
}
