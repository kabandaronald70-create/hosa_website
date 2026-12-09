import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createPendingOpportunity: vi.fn(),
  getActiveOpportunityCategoryByName: vi.fn(),
  listActiveOpportunityCategories: vi.fn(),
  uniqueSlug: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("../src/models/storyModel.js", () => ({
  createPendingStory: vi.fn(),
  listMyStories: vi.fn(),
}));

vi.mock("../src/models/opportunityModel.js", () => ({
  createPendingOpportunity: mocks.createPendingOpportunity,
  getActiveOpportunityCategoryByName: mocks.getActiveOpportunityCategoryByName,
  listActiveOpportunityCategories: mocks.listActiveOpportunityCategories,
  listMyOpportunities: vi.fn(),
}));

vi.mock("../src/models/eventSubmissionModel.js", () => ({
  listMyEventSubmissions: vi.fn(),
}));

vi.mock("../src/services/slugService.js", () => ({
  uniqueSlug: mocks.uniqueSlug,
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: { error: mocks.loggerError },
}));

import {
  showNewOpportunityForm,
  submitNewOpportunity,
} from "../src/controllers/submissionController.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const CATEGORY_ID = 3;

const CATEGORIES = [
  { id: CATEGORY_ID, name: "Jobs" },
  { id: 4, name: "Internships" },
  { id: 5, name: "Scholarships" },
];

const VALID_BODY = {
  title: "Graduate Software Developer",
  type_label: "Job",
  employer: "Highway Technologies",
  location: "Kampala",
  description:
    "A graduate opportunity for a software developer to support application development.",
  application_url: "https://example.com/apply",
  deadline: "2027-01-31",
};

function request(body = VALID_BODY) {
  return {
    body,
    user: { id: USER_ID },
    flash: vi.fn(),
  };
}

function response() {
  const res = {
    status: vi.fn(),
    render: vi.fn(),
    redirect: vi.fn(),
  };

  res.status.mockReturnValue(res);
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();

  mocks.listActiveOpportunityCategories.mockResolvedValue(CATEGORIES);
  mocks.getActiveOpportunityCategoryByName.mockResolvedValue({
    id: CATEGORY_ID,
    name: "Jobs",
  });
  mocks.uniqueSlug.mockResolvedValue("graduate-software-developer");
  mocks.createPendingOpportunity.mockResolvedValue({
    id: "opportunity-1",
    title: VALID_BODY.title,
    status: "pending",
  });
});

describe("Opportunity submission controller", () => {
  it("loads active categories when showing the new opportunity form", async () => {
    const req = request();
    const res = response();
    const next = vi.fn();

    await showNewOpportunityForm(req, res, next);

    expect(mocks.listActiveOpportunityCategories).toHaveBeenCalledOnce();
    expect(res.render).toHaveBeenCalledWith(
      "submissions/opportunity-new",
      expect.objectContaining({
        categories: CATEGORIES,
        values: {},
        fieldErrors: {},
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("maps Job to Jobs and persists the selected category ID", async () => {
    const req = request();
    const res = response();
    const next = vi.fn();

    await submitNewOpportunity(req, res, next);

    expect(mocks.getActiveOpportunityCategoryByName).toHaveBeenCalledWith(
      "Jobs",
    );
    expect(mocks.createPendingOpportunity).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: "graduate-software-developer",
        title: VALID_BODY.title,
        typeLabel: "Job",
        categoryId: CATEGORY_ID,
        authorUserId: USER_ID,
      }),
    );
    expect(req.flash).toHaveBeenCalledWith(
      "success",
      expect.stringContaining(VALID_BODY.title),
    );
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/submissions");
    expect(next).not.toHaveBeenCalled();
  });

  it("maps other category labels without changing their names", async () => {
    const req = request({
      ...VALID_BODY,
      type_label: "Internships",
    });
    const res = response();
    const next = vi.fn();

    await submitNewOpportunity(req, res, next);

    expect(mocks.getActiveOpportunityCategoryByName).toHaveBeenCalledWith(
      "Internships",
    );
    expect(mocks.createPendingOpportunity).toHaveBeenCalledWith(
      expect.objectContaining({
        typeLabel: "Internships",
        categoryId: CATEGORY_ID,
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("re-renders when the selected category is no longer active", async () => {
    mocks.getActiveOpportunityCategoryByName.mockResolvedValue(null);

    const req = request();
    const res = response();
    const next = vi.fn();

    await submitNewOpportunity(req, res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.render).toHaveBeenCalledWith(
      "submissions/opportunity-new",
      expect.objectContaining({
        values: VALID_BODY,
        categories: CATEGORIES,
        fieldErrors: {
          type_label: "Please select an available opportunity category.",
        },
      }),
    );
    expect(mocks.createPendingOpportunity).not.toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("re-renders invalid form data with active categories", async () => {
    const invalidBody = {
      ...VALID_BODY,
      title: "Bad",
      description: "Too short",
    };
    const req = request(invalidBody);
    const res = response();
    const next = vi.fn();

    await submitNewOpportunity(req, res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.render).toHaveBeenCalledWith(
      "submissions/opportunity-new",
      expect.objectContaining({
        values: invalidBody,
        categories: CATEGORIES,
        fieldErrors: expect.objectContaining({
          title: expect.any(String),
          description: expect.any(String),
        }),
      }),
    );
    expect(mocks.getActiveOpportunityCategoryByName).not.toHaveBeenCalled();
    expect(mocks.createPendingOpportunity).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("allows an optional category and stores a null category ID", async () => {
    const req = request({
      ...VALID_BODY,
      type_label: "",
    });
    const res = response();
    const next = vi.fn();

    await submitNewOpportunity(req, res, next);

    expect(mocks.getActiveOpportunityCategoryByName).not.toHaveBeenCalled();
    expect(mocks.createPendingOpportunity).toHaveBeenCalledWith(
      expect.objectContaining({
        typeLabel: null,
        categoryId: null,
      }),
    );
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/submissions");
    expect(next).not.toHaveBeenCalled();
  });

  it("passes unexpected errors to next and logs submission failures", async () => {
    const error = new Error("Database unavailable");
    mocks.listActiveOpportunityCategories.mockRejectedValue(error);

    const req = request();
    const res = response();
    const next = vi.fn();

    await submitNewOpportunity(req, res, next);

    expect(mocks.loggerError).toHaveBeenCalledWith(
      { err: error },
      "Opportunity submission failed",
    );
    expect(next).toHaveBeenCalledWith(error);
    expect(res.redirect).not.toHaveBeenCalled();
  });
});
