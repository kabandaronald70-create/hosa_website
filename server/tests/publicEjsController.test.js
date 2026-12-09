import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listPublicMembers: vi.fn(),
  getPublicMemberBySeedRefOrId: vi.fn(),
  applyMemberPrivacy: vi.fn(),
  getDistinctProfessions: vi.fn(),
  recordProfileView: vi.fn(),
  getMemberInteractionSummary: vi.fn(),
  getMemberInteractionSummaries: vi.fn(),
  listApprovedOpportunities: vi.fn(),
  listActiveOpportunityCategories: vi.fn(),
}));

vi.mock("../src/models/directoryModel.js", () => ({
  listPublicMembers: mocks.listPublicMembers,
  getPublicMemberBySeedRefOrId: mocks.getPublicMemberBySeedRefOrId,
  applyMemberPrivacy: mocks.applyMemberPrivacy,
  getDistinctProfessions: mocks.getDistinctProfessions,
}));

vi.mock("../src/models/opportunityModel.js", () => ({
  listApprovedOpportunities: mocks.listApprovedOpportunities,
  listActiveOpportunityCategories: mocks.listActiveOpportunityCategories,
}));

vi.mock("../src/models/memberInteractionModel.js", () => ({
  recordProfileView: mocks.recordProfileView,
  getMemberInteractionSummary: mocks.getMemberInteractionSummary,
  getMemberInteractionSummaries: mocks.getMemberInteractionSummaries,
}));

import {
  showDirectory,
  showMemberDetail,
  showJobs,
} from "../src/controllers/publicEjsController.js";
import { UGANDA_DISTRICTS } from "../src/constants/registrationOptions.js";

describe("Public directory controller", () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      query: {},
      user: null,
    };

    res = {
      render: vi.fn(),
    };

    next = vi.fn();

    mocks.listPublicMembers.mockResolvedValue({
      rows: [{ user_id: "member-1" }],
      total: 1,
      page: 1,
      limit: 6,
      pages: 1,
    });

    mocks.applyMemberPrivacy.mockImplementation((member) => member);
    mocks.getMemberInteractionSummaries.mockResolvedValue(
      new Map([
        ["member-1", {
          user_id: "member-1",
          like_count: 3,
          follower_count: 2,
          following_count: 1,
          profile_view_count: 7,
          viewer_liked: false,
          viewer_following: false,
        }],
      ]),
    );

    mocks.getDistinctProfessions.mockResolvedValue([
      "Teacher",
      "Statistician",
    ]);
  });

  it("passes valid year, region and district filters to the model", async () => {
    req.query = {
      year: "2025",
      region: "Central",
      district: "Kassanda",
    };

    await showDirectory(req, res, next);

    expect(mocks.listPublicMembers).toHaveBeenCalledWith({
      q: "",
      year: 2025,
      region: "Central",
      district: "Kassanda",
      profession: "",
      mentorOnly: false,
      page: 1,
      limit: 6,
    });

    expect(next).not.toHaveBeenCalled();
  });

  it("ignores invalid year, region and district filters", async () => {
    req.query = {
      year: "2051",
      region: "Invalid Region",
      district: "Not a Ugandan district",
    };

    await showDirectory(req, res, next);

    expect(mocks.listPublicMembers).toHaveBeenCalledWith(
      expect.objectContaining({
        year: "",
        region: "",
        district: "",
      }),
    );
  });

  it("trims the search term and preserves valid profession and mentor filters", async () => {
    req.query = {
      q: "  Ronald Kabanda  ",
      profession: "Statistician",
      mentor: "1",
    };

    await showDirectory(req, res, next);

    expect(mocks.listPublicMembers).toHaveBeenCalledWith(
      expect.objectContaining({
        q: "Ronald Kabanda",
        profession: "Statistician",
        mentorOnly: true,
      }),
    );
  });

  it("passes selected filters and all district options to the directory view", async () => {
    req.query = {
      year: "2025",
      region: "Central",
      district: "Kassanda",
    };

    await showDirectory(req, res, next);

    expect(res.render).toHaveBeenCalledWith(
      "public/directory",
      expect.objectContaining({
        directoryPage: true,
        filters: expect.objectContaining({
          year: 2025,
          region: "Central",
          district: "Kassanda",
        }),
        districts: UGANDA_DISTRICTS,
        regions: ["Eastern", "Central", "Western", "Northern"],
        professions: ["Teacher", "Statistician"],
      }),
    );
  });

  it("sanitizes every member before rendering", async () => {
    const member = { user_id: "member-1" };
    const sanitized = { ...member, phone: null };

    mocks.listPublicMembers.mockResolvedValue({
      rows: [member],
      total: 1,
      page: 1,
      limit: 6,
      pages: 1,
    });

    mocks.applyMemberPrivacy.mockReturnValue(sanitized);

    await showDirectory(req, res, next);

    expect(mocks.applyMemberPrivacy).toHaveBeenCalledWith(member, null);

    expect(res.render).toHaveBeenCalledWith(
      "public/directory",
      expect.objectContaining({
        members: [{
          ...sanitized,
          interactions: expect.objectContaining({
            like_count: 3,
            follower_count: 2,
          }),
          canInteract: false,
        }],
      }),
    );
  });


  it("provides interaction counts to guest directory viewers without enabling actions", async () => {
    await showDirectory(req, res, next);

    expect(mocks.getMemberInteractionSummaries).toHaveBeenCalledWith(
      ["member-1"],
      null,
    );

    expect(res.render).toHaveBeenCalledWith(
      "public/directory",
      expect.objectContaining({
        members: [expect.objectContaining({
          interactions: expect.objectContaining({
            like_count: 3,
            follower_count: 2,
          }),
          canInteract: false,
        })],
      }),
    );
  });

  it("enables interactions for an approved active member with a public profile", async () => {
    req.user = {
      id: "viewer-1",
      status: "active",
      membership_approved_at: "2026-01-01T00:00:00Z",
    };
    req.profile = { public_visibility: true };

    await showDirectory(req, res, next);

    expect(mocks.getMemberInteractionSummaries).toHaveBeenCalledWith(
      ["member-1"],
      "viewer-1",
    );

    expect(res.render).toHaveBeenCalledWith(
      "public/directory",
      expect.objectContaining({
        members: [expect.objectContaining({ canInteract: true })],
      }),
    );
  });

  it("does not enable interactions when the viewer has a private profile", async () => {
    req.user = {
      id: "viewer-1",
      status: "active",
      membership_approved_at: "2026-01-01T00:00:00Z",
    };
    req.profile = { public_visibility: false };

    await showDirectory(req, res, next);

    expect(mocks.getMemberInteractionSummaries).toHaveBeenCalledWith(
      ["member-1"],
      null,
    );

    expect(res.render).toHaveBeenCalledWith(
      "public/directory",
      expect.objectContaining({
        members: [expect.objectContaining({ canInteract: false })],
      }),
    );
  });

  it("does not enable interactions on the viewer's own directory card", async () => {
    req.user = {
      id: "member-1",
      status: "active",
      membership_approved_at: "2026-01-01T00:00:00Z",
    };
    req.profile = { public_visibility: true };

    await showDirectory(req, res, next);

    expect(res.render).toHaveBeenCalledWith(
      "public/directory",
      expect.objectContaining({
        members: [expect.objectContaining({ canInteract: false })],
      }),
    );
  });

  it("does not invent interaction counts when a member summary is missing", async () => {
    mocks.getMemberInteractionSummaries.mockResolvedValue(new Map());

    await showDirectory(req, res, next);

    expect(res.render).toHaveBeenCalledWith(
      "public/directory",
      expect.objectContaining({
        members: [expect.objectContaining({ interactions: null })],
      }),
    );
  });
  it("passes model errors to the error handler", async () => {
    const error = new Error("Directory query failed");
    mocks.listPublicMembers.mockRejectedValue(error);

    await showDirectory(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });

  it.each([
    ["abc", 1],
    ["2abc", 1],
    ["2.5", 1],
    ["-1", 1],
    ["9007199254740992", 1],
    ["3", 3],
  ])("validates directory page %s and uses page %i", async (value, expectedPage) => {
    req.query.page = value;

    await showDirectory(req, res, next);

    expect(mocks.listPublicMembers).toHaveBeenCalledWith(
      expect.objectContaining({
        page: expectedPage,
        limit: 6,
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("defaults to page 1 when the page query parameter is missing", async () => {
    await showDirectory(req, res, next);

    expect(mocks.listPublicMembers).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 1,
      }),
    );
  });
});

describe("Public member detail controller", () => {
  let req;
  let res;
  let next;

  const member = {
    user_id: "member-123",
    first_name: "Sarah",
    other_name: "Grace",
    last_name: "Kato",
    display_name: "Sarah Kato",
    mentor_opt_in: true,
  };

  const interactionSummary = {
    like_count: 12,
    follower_count: 8,
    following_count: 4,
    profile_view_count: 35,
    viewer_liked: true,
    viewer_following: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      params: { id: "member-123" },
      user: null,
      profile: null,
    };

    res = {
      status: vi.fn().mockReturnThis(),
      render: vi.fn(),
    };

    next = vi.fn();

    mocks.getPublicMemberBySeedRefOrId.mockResolvedValue(member);
    mocks.applyMemberPrivacy.mockImplementation((value) => value);

    mocks.getMemberInteractionSummary.mockResolvedValue(interactionSummary);
    mocks.recordProfileView.mockResolvedValue({ recorded: true });
  });

  it("renders a public profile for a guest without recording a view", async () => {
    await showMemberDetail(req, res, next);

    expect(mocks.applyMemberPrivacy).toHaveBeenCalledWith(member, null);
    expect(mocks.recordProfileView).not.toHaveBeenCalled();

    expect(mocks.getMemberInteractionSummary).toHaveBeenCalledWith(
      "member-123",
      null,
    );

    expect(res.render).toHaveBeenCalledWith(
      "public/member-detail",
      expect.objectContaining({
        member,
        memberInteractions: interactionSummary,
        canInteract: false,
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("records a view and returns viewer state for an approved public member", async () => {
    req.user = {
      id: "viewer-456",
      status: "active",
      membership_approved_at: "2026-01-15T10:00:00.000Z",
    };
    req.profile = { public_visibility: true };

    await showMemberDetail(req, res, next);

    expect(mocks.recordProfileView).toHaveBeenCalledWith(
      "viewer-456",
      "member-123",
    );

    expect(mocks.getMemberInteractionSummary).toHaveBeenCalledWith(
      "member-123",
      "viewer-456",
    );

    expect(res.render).toHaveBeenCalledWith(
      "public/member-detail",
      expect.objectContaining({
        canInteract: true,
        memberInteractions: interactionSummary,
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("does not record a view for an approved member with a private profile", async () => {
    req.user = {
      id: "viewer-456",
      status: "active",
      membership_approved_at: "2026-01-15T10:00:00.000Z",
    };
    req.profile = { public_visibility: false };

    await showMemberDetail(req, res, next);

    expect(mocks.recordProfileView).not.toHaveBeenCalled();
    expect(mocks.getMemberInteractionSummary).toHaveBeenCalledWith(
      "member-123",
      null,
    );

    expect(res.render).toHaveBeenCalledWith(
      "public/member-detail",
      expect.objectContaining({ canInteract: false }),
    );
  });

  it("does not record a view for pending or suspended members", async () => {
    for (const status of ["pending_approval", "suspended"]) {
      vi.clearAllMocks();

      req.user = {
        id: "viewer-456",
        status,
        membership_approved_at: "2026-01-15T10:00:00.000Z",
      };
      req.profile = { public_visibility: true };

      mocks.getPublicMemberBySeedRefOrId.mockResolvedValue(member);
      mocks.applyMemberPrivacy.mockImplementation((value) => value);
      mocks.getMemberInteractionSummary.mockResolvedValue(interactionSummary);

      await showMemberDetail(req, res, next);

      expect(mocks.recordProfileView).not.toHaveBeenCalled();
      expect(mocks.getMemberInteractionSummary).toHaveBeenCalledWith(
        "member-123",
        null,
      );
    }
  });

  it("does not record a member viewing their own profile", async () => {
    req.user = {
      id: "member-123",
      status: "active",
      membership_approved_at: "2026-01-15T10:00:00.000Z",
    };
    req.profile = { public_visibility: true };

    await showMemberDetail(req, res, next);

    expect(mocks.recordProfileView).not.toHaveBeenCalled();
    expect(mocks.getMemberInteractionSummary).toHaveBeenCalledWith(
      "member-123",
      null,
    );

    expect(res.render).toHaveBeenCalledWith(
      "public/member-detail",
      expect.objectContaining({ canInteract: false }),
    );
  });

  it("returns a 404 when the public member does not exist", async () => {
    mocks.getPublicMemberBySeedRefOrId.mockResolvedValue(null);

    await showMemberDetail(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.render).toHaveBeenCalledWith(
      "public/404",
      expect.objectContaining({ title: "Member not found" }),
    );

    expect(mocks.getMemberInteractionSummary).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("passes profile view errors to the error handler", async () => {
    req.user = {
      id: "viewer-456",
      status: "active",
      membership_approved_at: "2026-01-15T10:00:00.000Z",
    };
    req.profile = { public_visibility: true };

    const error = new Error("Profile view failed");
    mocks.recordProfileView.mockRejectedValue(error);

    await showMemberDetail(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });

  it("passes interaction summary errors to the error handler", async () => {
    const error = new Error("Interaction summary failed");
    mocks.getMemberInteractionSummary.mockRejectedValue(error);

    await showMemberDetail(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });
});

describe("Public jobs controller", () => {
  let req;
  let res;
  let next;

  const categories = [
    { id: 1, name: "Internships" },
    { id: 2, name: "Jobs" },
  ];

  const opportunities = [
    { id: "job-1", title: "Graduate Developer" },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    req = { query: {} };
    res = { render: vi.fn() };
    next = vi.fn();

    mocks.listApprovedOpportunities.mockResolvedValue({
      rows: opportunities,
      total: 1,
      page: 1,
      limit: 24,
    });
    mocks.listActiveOpportunityCategories.mockResolvedValue(categories);
  });

  it("passes category and search filters to the model and renders results", async () => {
    req.query = { category: " Jobs ", search: " developer ", page: "2" };

    mocks.listApprovedOpportunities.mockResolvedValue({
      rows: opportunities,
      total: 25,
      page: 2,
      limit: 24,
    });

    await showJobs(req, res, next);

    expect(mocks.listApprovedOpportunities).toHaveBeenCalledWith({
      category: "Jobs",
      search: "developer",
      page: 2,
      limit: 24,
    });
    expect(mocks.listActiveOpportunityCategories).toHaveBeenCalledOnce();
    expect(res.render).toHaveBeenCalledWith(
      "public/jobs",
      expect.objectContaining({
        opportunities,
        categories,
        filters: { category: "Jobs", search: "developer" },
        pagination: { rows: opportunities, total: 25, page: 2, limit: 24 },
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("trims and limits search terms to 100 characters", async () => {
    req.query.search = `  ${"a".repeat(120)}  `;

    await showJobs(req, res, next);

    expect(mocks.listApprovedOpportunities).toHaveBeenCalledWith(
      expect.objectContaining({
        search: "a".repeat(100),
        page: 1,
        limit: 24,
      }),
    );
  });

  it.each(["abc", "2abc", "2.5", "-1", "9007199254740992"])(
    "defaults malformed page value %s to page 1",
    async (page) => {
      req.query.page = page;
      await showJobs(req, res, next);

      expect(mocks.listApprovedOpportunities).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, limit: 24 }),
      );
      expect(next).not.toHaveBeenCalled();
    },
  );

  it("passes model errors to the error handler", async () => {
    const error = new Error("Opportunity listing failed");
    mocks.listApprovedOpportunities.mockRejectedValue(error);

    await showJobs(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });
});
