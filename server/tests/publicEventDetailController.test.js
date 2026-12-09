import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = {
  listPublicMembers: vi.fn(),
  getPublicMemberBySeedRefOrId: vi.fn(),
  applyMemberPrivacy: vi.fn(),
  getDistinctProfessions: vi.fn(),
  recordProfileView: vi.fn(),
  getMemberInteractionSummary: vi.fn(),
  getMemberInteractionSummaries: vi.fn(),
  getEventBySlug: vi.fn(),
  listPublishedEventSupportingDocuments: vi.fn(),
};

let showEventDetail;

beforeAll(async () => {
  vi.doMock("../src/models/directoryModel.js", () => ({
    listPublicMembers: mocks.listPublicMembers,
    getPublicMemberBySeedRefOrId: mocks.getPublicMemberBySeedRefOrId,
    applyMemberPrivacy: mocks.applyMemberPrivacy,
    getDistinctProfessions: mocks.getDistinctProfessions,
  }));

  vi.doMock("../src/models/memberInteractionModel.js", () => ({
    recordProfileView: mocks.recordProfileView,
    getMemberInteractionSummary: mocks.getMemberInteractionSummary,
    getMemberInteractionSummaries: mocks.getMemberInteractionSummaries,
  }));

  vi.doMock("../src/models/eventModel.js", () => ({
    listPublishedEvents: vi.fn(),
    getEventBySlug: mocks.getEventBySlug,
    listPublishedEventSupportingDocuments:
      mocks.listPublishedEventSupportingDocuments,
  }));

  ({ showEventDetail } = await import(
    "../src/controllers/publicEjsController.js"
  ));
});

describe("Public event detail supporting documents", () => {
  let req;
  let res;
  let next;

  const event = {
    id: "event-123",
    slug: "hosa-annual-meeting",
    title: "HOSA Annual Meeting",
    description: "Annual association meeting.",
    starts_at: "2026-12-15T09:00:00.000Z",
    status: "published",
  };

  const documents = [
    {
      id: "document-123",
      original_filename: "Meeting agenda.pdf",
      mime_type: "application/pdf",
      file_size_bytes: 102400,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      params: { slug: event.slug },
      user: null,
    };

    res = {
      status: vi.fn().mockReturnThis(),
      render: vi.fn(),
    };

    next = vi.fn();

    mocks.getEventBySlug.mockResolvedValue(event);
    mocks.listPublishedEventSupportingDocuments.mockResolvedValue(documents);
  });

  it("renders the public event page for a guest without querying document metadata", async () => {
    await showEventDetail(req, res, next);

    expect(mocks.getEventBySlug).toHaveBeenCalledWith(event.slug);
    expect(mocks.listPublishedEventSupportingDocuments).not.toHaveBeenCalled();

    expect(res.render).toHaveBeenCalledWith(
      "public/event-detail",
      expect.objectContaining({
        event: expect.objectContaining(event),
        eventDocuments: [],
        canViewEventDocuments: false,
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it.each(["pending_approval", "suspended"])(
    "does not query supporting documents for a %s account",
    async (status) => {
      req.user = {
        id: "member-123",
        status,
        membership_approved_at: "2026-01-01T00:00:00.000Z",
      };

      await showEventDetail(req, res, next);

      expect(mocks.listPublishedEventSupportingDocuments).not.toHaveBeenCalled();

      expect(res.render).toHaveBeenCalledWith(
        "public/event-detail",
        expect.objectContaining({
          eventDocuments: [],
          canViewEventDocuments: false,
        }),
      );

      expect(next).not.toHaveBeenCalled();
    },
  );

  it("loads supporting-document metadata for an active approved member", async () => {
    req.user = {
      id: "member-123",
      status: "active",
      membership_approved_at: "2026-01-01T00:00:00.000Z",
    };

    await showEventDetail(req, res, next);

    expect(mocks.listPublishedEventSupportingDocuments).toHaveBeenCalledWith(
      event.slug,
    );

    expect(res.render).toHaveBeenCalledWith(
      "public/event-detail",
      expect.objectContaining({
        event: expect.objectContaining(event),
        eventDocuments: documents,
        canViewEventDocuments: true,
      }),
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("does not load documents when the event does not exist", async () => {
    mocks.getEventBySlug.mockResolvedValue(null);

    await showEventDetail(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.render).toHaveBeenCalledWith(
      "public/404",
      expect.objectContaining({ title: "Event not found" }),
    );

    expect(mocks.listPublishedEventSupportingDocuments).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("passes event lookup errors to the error handler", async () => {
    const error = new Error("Event lookup failed");
    mocks.getEventBySlug.mockRejectedValue(error);

    await showEventDetail(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });

  it("passes supporting-document lookup errors to the error handler", async () => {
    req.user = {
      id: "member-123",
      status: "active",
      membership_approved_at: "2026-01-01T00:00:00.000Z",
    };

    const error = new Error("Document metadata lookup failed");
    mocks.listPublishedEventSupportingDocuments.mockRejectedValue(error);

    await showEventDetail(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });
});
