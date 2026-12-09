import {
  listPublicMembers,
  getPublicMemberBySeedRefOrId,
  applyMemberPrivacy,
  getDistinctProfessions,
} from "../models/directoryModel.js";

import { UGANDA_DISTRICTS } from "../constants/registrationOptions.js";
import {
  listPublishedEvents,
  getEventBySlug,
  listPublishedEventSupportingDocuments,
} from "../models/eventModel.js";
import { listPublishedStories } from "../models/storyModel.js";
import { createEventSubmissionSignedUrl } from "../services/eventSubmissionFileService.js";
import {
  listApprovedOpportunities,
  listActiveOpportunityCategories,
} from "../models/opportunityModel.js";
import { query } from "../config/db.js";
import {
  recordProfileView,
  getMemberInteractionSummary,
  getMemberInteractionSummaries,
} from "../models/memberInteractionModel.js";
import { listAccessibleDocuments } from "../models/documentModel.js";
import {
  getActiveCampaign,
  getCampaignBusinesses,
} from "../models/campaignModel.js";

// ---------- Directory ----------

export async function showDirectory(req, res, next) {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

    const rawYear = typeof req.query.year === "string" ? req.query.year : "";

    const selectedYear = Number(rawYear);

    const year =
      rawYear !== "" &&
      Number.isInteger(selectedYear) &&
      selectedYear >= 2001 &&
      selectedYear <= 2050
        ? selectedYear
        : "";

    const allowedRegions = ["Eastern", "Central", "Western", "Northern"];

    const region =
      typeof req.query.region === "string" &&
      allowedRegions.includes(req.query.region)
        ? req.query.region
        : "";

    const district =
      typeof req.query.district === "string" &&
      UGANDA_DISTRICTS.includes(req.query.district)
        ? req.query.district
        : "";

    const profession =
      typeof req.query.profession === "string" ? req.query.profession : "";

    const mentorOnly = req.query.mentor === "1";
    const rawPage = typeof req.query.page === "string" ? req.query.page : "";
    const parsedPage = /^\d+$/.test(rawPage) ? Number(rawPage) : NaN;

    const page =
      Number.isSafeInteger(parsedPage) &&
      parsedPage > 0 &&
      Number.isSafeInteger((parsedPage - 1) * 6)
        ? parsedPage
        : 1;

    const [result, professions] = await Promise.all([
      listPublicMembers({
        q,
        year,
        region,
        district,
        profession,
        mentorOnly,
        page,
        limit: 6,
      }),
      getDistinctProfessions(),
    ]);

    const isApprovedActiveMember =
      req.user?.status === "active" &&
      req.user?.membership_approved_at != null;

    const viewerHasPublicProfile =
      req.profile?.public_visibility === true;

    const viewerCanInteract =
      isApprovedActiveMember && viewerHasPublicProfile;

    const interactionSummaries = await getMemberInteractionSummaries(
      result.rows.map((member) => member.user_id),
      viewerCanInteract ? req.user.id : null,
    );

    const sanitizedMembers = result.rows.map((member) => ({
      ...applyMemberPrivacy(member, req.user),
      interactions: interactionSummaries.get(member.user_id) || null,
      canInteract:
        viewerCanInteract && req.user.id !== member.user_id,
    }));

    res.render("public/directory", {
      title: "Directory Ã¢â‚¬â€ HOSA",
      layout: "layouts/public",
      directoryPage: true,
      members: sanitizedMembers,
      pagination: result,
      filters: {
        q,
        year,
        region,
        district,
        profession,
        mentorOnly,
      },
      districts: UGANDA_DISTRICTS,
      regions: allowedRegions,
      professions,
    });
  } catch (err) {
    next(err);
  }
}

export async function showMemberDetail(req, res, next) {
  try {
    const member = await getPublicMemberBySeedRefOrId(req.params.id);

    if (!member) {
      return res.status(404).render("public/404", {
        title: "Member not found",
        layout: "layouts/public",
      });
    }

    const sanitizedMember = applyMemberPrivacy(member, req.user);

    const fullName =
      [member.first_name, member.other_name, member.last_name]
        .filter(Boolean)
        .join(" ")
        .trim() || member.display_name || "HOSA member";

    const isApprovedActiveMember =
      req.user?.status === "active" &&
      req.user?.membership_approved_at != null;

    const viewerHasPublicProfile =
      req.profile?.public_visibility === true;

    const canInteract =
      isApprovedActiveMember &&
      viewerHasPublicProfile &&
      req.user.id !== member.user_id;

    if (canInteract) {
      await recordProfileView(req.user.id, member.user_id);
    }

    const memberInteractions = await getMemberInteractionSummary(
      member.user_id,
      canInteract ? req.user.id : null,
    );

    return res.render("public/member-detail", {
      title: `${fullName} Ã¢â‚¬â€ HOSA`,
      layout: "layouts/public",
      memberDetailPage: true,
      member: sanitizedMember,
      memberInteractions,
      canInteract,
    });
  } catch (err) {
    return next(err);
  }
}

// ---------- Events ----------

export async function showEvents(req, res, next) {
  try {
    const rawPage = typeof req.query.page === "string" ? req.query.page : "";
    const parsedPage = /^\d+$/.test(rawPage) ? Number(rawPage) : NaN;

    const page =
      Number.isSafeInteger(parsedPage) &&
      parsedPage > 0 &&
      Number.isSafeInteger((parsedPage - 1) * 6)
        ? parsedPage
        : 1;
    const result = await listPublishedEvents({
      page,
      limit: 6,
      from: new Date(),
    });
    const events = await Promise.all(
      result.rows.map(async ({ poster_storage_path, ...event }) => {
        let poster_url = null;

        if (poster_storage_path) {
          try {
            poster_url = await createEventSubmissionSignedUrl(poster_storage_path);
          } catch (error) {
            console.error("Unable to generate event poster URL:", error);
          }
        }

        return { ...event, poster_url };
      }),
    );
    res.render("public/events", {
      title: "Events Ã¢â‚¬â€ HOSA",
      layout: "layouts/public",
      events,
      pagination: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function showEventDetail(req, res, next) {
  try {
    const event = await getEventBySlug(req.params.slug);

    if (!event) {
      return res.status(404).render("public/404", {
        title: "Event not found",
        layout: "layouts/public",
      });
    }

    const { poster_storage_path, ...publicEvent } = event;
    let poster_url = null;

    if (poster_storage_path) {
      try {
        poster_url = await createEventSubmissionSignedUrl(poster_storage_path);
      } catch (error) {
        console.error("Unable to generate event poster URL:", error);
      }
    }

    const eventForView = { ...publicEvent, poster_url };

    const canViewEventDocuments =
      req.user?.status === "active" &&
      req.user?.membership_approved_at != null;

    const eventDocuments = canViewEventDocuments
      ? await listPublishedEventSupportingDocuments(event.slug)
      : [];

    res.render("public/event-detail", {
      title: `${event.title} Ã¢â‚¬â€ HOSA`,
      layout: "layouts/public",
      event: eventForView,
      eventDocuments,
      canViewEventDocuments,
    });
  } catch (err) {
    next(err);
  }
}

// ---------- Stories ----------

export async function showStories(req, res, next) {
  try {
    const rawPage = typeof req.query.page === "string" ? req.query.page : "";
    const parsedPage = /^\d+$/.test(rawPage) ? Number(rawPage) : NaN;

    const page =
      Number.isSafeInteger(parsedPage) &&
      parsedPage > 0 &&
      Number.isSafeInteger((parsedPage - 1) * 6)
        ? parsedPage
        : 1;
    const result = await listPublishedStories({ page, limit: 20 });
    res.render("public/stories", {
      title: "Alumni Stories Ã¢â‚¬â€ HOSA",
      layout: "layouts/public",
      stories: result.rows,
      pagination: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function showStoryDetail(req, res, next) {
  try {
    const result = await listPublishedStories({ limit: 500 });
    const story = result.rows.find((s) => s.slug === req.params.slug);
    if (!story) {
      return res.status(404).render("public/404", {
        title: "Story not found",
        layout: "layouts/public",
      });
    }
    res.render("public/story-detail", {
      title: `${story.title} Ã¢â‚¬â€ HOSA`,
      layout: "layouts/public",
      story,
    });
  } catch (err) {
    next(err);
  }
}

// ---------- Jobs ----------

export async function showJobs(req, res, next) {
  try {
    const category =
      typeof req.query.category === "string" ? req.query.category.trim() : "";
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim().slice(0, 100)
        : "";

    const rawPage = typeof req.query.page === "string" ? req.query.page : "";
    const parsedPage = /^\d+$/.test(rawPage) ? Number(rawPage) : NaN;

    const page =
      Number.isSafeInteger(parsedPage) &&
      parsedPage > 0 &&
      Number.isSafeInteger((parsedPage - 1) * 24)
        ? parsedPage
        : 1;

    const [result, categories] = await Promise.all([
      listApprovedOpportunities({
        category,
        search,
        page,
        limit: 24,
      }),
      listActiveOpportunityCategories(),
    ]);

    res.render("public/jobs", {
      title: "Jobs & Internships — HOSA",
      layout: "layouts/public",
      opportunities: result.rows,
      pagination: result,
      categories,
      filters: { category, search },
    });
  } catch (err) {
    next(err);
  }
}

// ---------- Archive (Past Events, Stories, Documents) ----------

export async function showArchive(req, res, next) {
  try {
    const eventsResult = await query(
      `SELECT slug, title, starts_at, venue, description
         FROM events
        WHERE status = 'published' AND starts_at < now()
        ORDER BY starts_at DESC LIMIT 20`,
    );

    const storiesResult = await query(
      `SELECT slug, title, excerpt, published_at, category
         FROM stories
        WHERE status = 'published'
        ORDER BY published_at ASC LIMIT 20`,
    );

    const documents = await listAccessibleDocuments({
      isSuperAdmin: req.userRoles?.includes("super_admin") ?? false,
      isApprovedMember: Boolean(req.user?.membership_approved_at),
      hasCurrentLeadership:
        Array.isArray(req.leadershipRoles) && req.leadershipRoles.length > 0,
    });

    res.render("public/archive", {
      title: "Archive Ã¢â‚¬â€ HOSA",
      layout: "layouts/public",
      pastEvents: eventsResult.rows,
      stories: storiesResult.rows,
      documents: documents,
    });
  } catch (err) {
    next(err);
  }
}

// ---------- Business Directory ----------

export async function showBusinessDirectory(req, res, next) {
  try {
    const search = req.query.q || "";
    const category = req.query.category || "";

    // 1. Fetch businesses, categories, and active campaign in parallel
    const [businesses, activeCampaign] = await Promise.all([
      listApprovedBusinesses({ search, category }),
      getActiveCampaign(),
    ]);

    // 2. If there's a campaign, fetch its participating businesses
    let campaignBusinesses = [];
    if (activeCampaign) {
      campaignBusinesses = await getCampaignBusinesses(activeCampaign.id);
    }

    res.render("public/business-directory", {
      title: "Alumni Business Directory",
      businesses,
      categories: [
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
      ], // Added categories here
      filters: { search, category },
      activeCampaign, // <-- Passed to view
      campaignBusinesses, // <-- Passed to view
      layout: "layouts/public",
    });
  } catch (err) {
    next(err);
  }
}