import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listPublicMembers: vi.fn(),
  getPublicMemberBySeedRefOrId: vi.fn(),
  applyMemberPrivacy: vi.fn(),
  listPublishedEvents: vi.fn(),
  getEventBySlug: vi.fn(),
  listPublishedStories: vi.fn(),
  listApprovedOpportunities: vi.fn(),
}));

vi.mock("../src/models/directoryModel.js", () => ({
  listPublicMembers: mocks.listPublicMembers,
  getPublicMemberBySeedRefOrId: mocks.getPublicMemberBySeedRefOrId,
  applyMemberPrivacy: mocks.applyMemberPrivacy,
}));

vi.mock("../src/models/eventModel.js", () => ({
  listPublishedEvents: mocks.listPublishedEvents,
  getEventBySlug: mocks.getEventBySlug,
}));

vi.mock("../src/models/storyModel.js", () => ({
  listPublishedStories: mocks.listPublishedStories,
}));

vi.mock("../src/models/opportunityModel.js", () => ({
  listApprovedOpportunities: mocks.listApprovedOpportunities,
}));

import { getDirectory } from "../src/controllers/apiPublicController.js";

describe("Public directory API filters", () => {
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
      json: vi.fn(),
    };

    next = vi.fn();

    mocks.listPublicMembers.mockResolvedValue({
      rows: [],
      total: 0,
      pages: 0,
    });

    mocks.applyMemberPrivacy.mockImplementation((member) => member);
  });

  it("passes valid year, region and district filters", async () => {
    req.query = {
      year: "2025",
      region: "Central",
      district: "Kassanda",
    };

    await getDirectory(req, res, next);

    expect(mocks.listPublicMembers).toHaveBeenCalledWith(
      expect.objectContaining({
        year: 2025,
        region: "Central",
        district: "Kassanda",
        page: 1,
        limit: 24,
      }),
    );
  });

  it("ignores invalid year, region and district values", async () => {
    req.query = {
      year: "2051",
      region: "Invalid",
      district: "Unknown District",
    };

    await getDirectory(req, res, next);

    expect(mocks.listPublicMembers).toHaveBeenCalledWith(
      expect.objectContaining({
        year: undefined,
        region: undefined,
        district: undefined,
      }),
    );
  });

  it.each(["2000", "2051", "2025.5", "invalid"])(
    "rejects invalid year %s",
    async (year) => {
      req.query = { year };

      await getDirectory(req, res, next);

      expect(mocks.listPublicMembers).toHaveBeenCalledWith(
        expect.objectContaining({ year: undefined }),
      );
    },
  );

  it.each(["Eastern", "Central", "Western", "Northern"])(
    "accepts region %s",
    async (region) => {
      req.query = { region };

      await getDirectory(req, res, next);

      expect(mocks.listPublicMembers).toHaveBeenCalledWith(
        expect.objectContaining({ region }),
      );
    },
  );

  it("uses safe pagination defaults for malformed values", async () => {
    req.query = {
      page: "2abc",
      limit: "10xyz",
    };

    await getDirectory(req, res, next);

    expect(mocks.listPublicMembers).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 1,
        limit: 24,
      }),
    );
  });

  it("caps the requested page size at 100", async () => {
    req.query = {
      page: "3",
      limit: "150",
    };

    await getDirectory(req, res, next);

    expect(mocks.listPublicMembers).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 3,
        limit: 100,
      }),
    );
  });

  it("preserves the existing API response structure", async () => {
    await getDirectory(req, res, next);

    expect(res.json).toHaveBeenCalledWith({
      data: [],
      pagination: {
        page: 1,
        limit: 24,
        total: 0,
        pages: 0,
      },
    });
  });

  it("forwards directory errors to the error handler", async () => {
    const error = new Error("Directory API failed");
    mocks.listPublicMembers.mockRejectedValue(error);

    await getDirectory(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.json).not.toHaveBeenCalled();
  });
});
