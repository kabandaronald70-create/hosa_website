import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getMentorPublicById: vi.fn(),
  createRequest: vi.fn(),
  getRequestById: vi.fn(),
  setRequestStatus: vi.fn(),
  listMyRequests: vi.fn(),
  notifyMentorshipAccepted: vi.fn(),
  notifyMentorshipDeclined: vi.fn(),
}));

vi.mock("../src/models/mentorshipModel.js", () => ({
  getMentorPublicById: mocks.getMentorPublicById,
  createRequest: mocks.createRequest,
  getRequestById: mocks.getRequestById,
  setRequestStatus: mocks.setRequestStatus,
  listMyRequests: mocks.listMyRequests,
}));

vi.mock("../src/services/notificationsService.js", () => ({
  notifyMentorshipAccepted: mocks.notifyMentorshipAccepted,
  notifyMentorshipDeclined: mocks.notifyMentorshipDeclined,
}));

import {
  showNewRequestForm,
  submitNewRequest,
  showMyRequests,
  actionAccept,
  actionDecline,
  actionCancel,
  actionComplete,
} from "../src/controllers/mentorshipController.js";

const REQUEST_ID = "request-123";
const REQUESTER_ID = "requester-123";
const MENTOR_ID = "mentor-123";

describe("Mentorship controller", () => {
  let req;
  let res;
  let next;

  const pendingRequest = {
    id: REQUEST_ID,
    requester_user_id: REQUESTER_ID,
    mentor_user_id: MENTOR_ID,
    status: "pending",
  };

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      params: { id: REQUEST_ID },
      query: { mentor: MENTOR_ID },
      body: {
        mentor_id: MENTOR_ID,
        field_of_interest: "Software Development",
        goals: "I want to improve my software development skills.",
      },
      user: { id: MENTOR_ID },
      profile: {
        display_name: "Test Mentor",
        first_name: "Test",
        last_name: "Mentor",
      },
      flash: vi.fn(),
    };

    res = {
      status: vi.fn().mockReturnThis(),
      render: vi.fn(),
      redirect: vi.fn(),
    };

    next = vi.fn();

    mocks.getMentorPublicById.mockResolvedValue({
      user_id: MENTOR_ID,
      display_name: "Test Mentor",
      first_name: "Test",
    });

    mocks.createRequest.mockResolvedValue({ id: REQUEST_ID });

    mocks.getRequestById.mockResolvedValue({ ...pendingRequest });

    mocks.setRequestStatus.mockImplementation(
      async ({ id, nextStatus, actorId }) => ({
        id,
        status: nextStatus,
        actorId,
      }),
    );

    mocks.notifyMentorshipAccepted.mockResolvedValue(undefined);
    mocks.notifyMentorshipDeclined.mockResolvedValue(undefined);
    mocks.listMyRequests.mockResolvedValue({ sent: [], received: [] });
  });

  describe("Mentorship request forms", () => {
    it("renders the form for an eligible mentor", async () => {
      await showNewRequestForm(req, res, next);

      expect(mocks.getMentorPublicById).toHaveBeenCalledWith(MENTOR_ID);
      expect(res.render).toHaveBeenCalledWith(
        "mentorship/request-new",
        expect.objectContaining({
          mentor: expect.objectContaining({ user_id: MENTOR_ID }),
          layout: "layouts/app",
        }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it("redirects when the requested mentor is unavailable", async () => {
      mocks.getMentorPublicById.mockResolvedValue(null);

      await showNewRequestForm(req, res, next);

      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "Mentor not found or not accepting requests.",
      );
      expect(res.redirect).toHaveBeenCalledWith("/directory");
    });

    it("creates a valid mentorship request", async () => {
      req.user.id = REQUESTER_ID;

      await submitNewRequest(req, res, next);

      expect(mocks.createRequest).toHaveBeenCalledWith({
        requesterId: REQUESTER_ID,
        mentorId: MENTOR_ID,
        fieldOfInterest: "Software Development",
        goals: "I want to improve my software development skills.",
      });
      expect(req.flash).toHaveBeenCalledWith(
        "success",
        "Mentorship request sent.",
      );
      expect(res.redirect).toHaveBeenCalledWith(
        "/dashboard/mentorship/requests",
      );
    });

    it("rejects goals shorter than 20 characters", async () => {
      req.body.goals = "Learn coding";

      await submitNewRequest(req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.render).toHaveBeenCalledWith(
        "mentorship/request-new",
        expect.objectContaining({
          fieldErrors: expect.objectContaining({
            goals: expect.any(String),
          }),
        }),
      );
      expect(mocks.createRequest).not.toHaveBeenCalled();
    });

    it("redirects when the mentor is no longer eligible", async () => {
      mocks.getMentorPublicById.mockResolvedValue(null);

      await submitNewRequest(req, res, next);

      expect(mocks.createRequest).not.toHaveBeenCalled();
      expect(res.redirect).toHaveBeenCalledWith("/directory");
    });

    it("forwards unexpected request creation errors", async () => {
      const error = new Error("Database unavailable.");
      mocks.createRequest.mockRejectedValue(error);

      await submitNewRequest(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe("Request history", () => {
    it("renders sent and received mentorship requests", async () => {
      const history = {
        sent: [{ id: "sent-1" }],
        received: [{ id: "received-1" }],
      };
      mocks.listMyRequests.mockResolvedValue(history);

      req.user.id = REQUESTER_ID;

      await showMyRequests(req, res, next);

      expect(mocks.listMyRequests).toHaveBeenCalledWith(REQUESTER_ID);
      expect(res.render).toHaveBeenCalledWith(
        "mentorship/requests-list",
        expect.objectContaining(history),
      );
    });

    it("forwards request history errors", async () => {
      const error = new Error("Database unavailable.");
      mocks.listMyRequests.mockRejectedValue(error);

      await showMyRequests(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe("Mentorship status transitions", () => {
    it("allows the mentor to accept a pending request and notifies the requester", async () => {
      await actionAccept(req, res, next);

      expect(mocks.setRequestStatus).toHaveBeenCalledWith({
        id: REQUEST_ID,
        nextStatus: "accepted",
        actorId: MENTOR_ID,
      });
      expect(mocks.notifyMentorshipAccepted).toHaveBeenCalledWith({
        requesterId: REQUESTER_ID,
        mentorName: "Test Mentor",
      });
      expect(req.flash).toHaveBeenCalledWith("success", "Accepted.");
      expect(res.redirect).toHaveBeenCalledWith(
        "/dashboard/mentorship/requests",
      );
    });

    it("allows the mentor to decline a pending request and notifies the requester", async () => {
      await actionDecline(req, res, next);

      expect(mocks.setRequestStatus).toHaveBeenCalledWith({
        id: REQUEST_ID,
        nextStatus: "declined",
        actorId: MENTOR_ID,
      });
      expect(mocks.notifyMentorshipDeclined).toHaveBeenCalledWith({
        requesterId: REQUESTER_ID,
        mentorName: "Test Mentor",
      });
    });

    it("prevents someone other than the mentor from accepting", async () => {
      req.user.id = "unrelated-member";

      await actionAccept(req, res, next);

      expect(mocks.setRequestStatus).not.toHaveBeenCalled();
      expect(mocks.notifyMentorshipAccepted).not.toHaveBeenCalled();
      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "You do not have permission to do that.",
      );
    });

    it("allows only the requester to cancel a pending request", async () => {
      req.user.id = REQUESTER_ID;

      await actionCancel(req, res, next);

      expect(mocks.setRequestStatus).toHaveBeenCalledWith({
        id: REQUEST_ID,
        nextStatus: "cancelled",
        actorId: REQUESTER_ID,
      });
      expect(req.flash).toHaveBeenCalledWith("success", "Cancelled.");
    });

    it.each([REQUESTER_ID, MENTOR_ID])(
      "allows participant %s to complete an accepted request",
      async (participantId) => {
        req.user.id = participantId;
        mocks.getRequestById.mockResolvedValue({
          ...pendingRequest,
          status: "accepted",
        });

        await actionComplete(req, res, next);

        expect(mocks.setRequestStatus).toHaveBeenCalledWith({
          id: REQUEST_ID,
          nextStatus: "completed",
          actorId: participantId,
        });
        expect(req.flash).toHaveBeenCalledWith(
          "success",
          "Mentorship marked as completed.",
        );
      },
    );

    it("rejects completion by a non-participant", async () => {
      req.user.id = "unrelated-member";
      mocks.getRequestById.mockResolvedValue({
        ...pendingRequest,
        status: "accepted",
      });

      await actionComplete(req, res, next);

      expect(mocks.setRequestStatus).not.toHaveBeenCalled();
      expect(req.flash).toHaveBeenCalledWith(
        "error",
        "You do not have permission to do that.",
      );
    });

    it("does not update a request that has already changed", async () => {
      mocks.setRequestStatus.mockResolvedValue(null);

      await actionAccept(req, res, next);

      expect(req.flash).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("already changed"),
      );
      expect(res.redirect).toHaveBeenCalledWith(
        "/dashboard/mentorship/requests",
      );
      expect(mocks.notifyMentorshipAccepted).not.toHaveBeenCalled();
    });

    it("handles requests that no longer exist", async () => {
      mocks.getRequestById.mockResolvedValue(null);

      await actionAccept(req, res, next);

      expect(mocks.setRequestStatus).not.toHaveBeenCalled();
      expect(req.flash).toHaveBeenCalledWith("error", "Request not found.");
      expect(res.redirect).toHaveBeenCalledWith(
        "/dashboard/mentorship/requests",
      );
    });

    it("forwards unexpected transition errors", async () => {
      const error = new Error("Database unavailable.");
      mocks.getRequestById.mockRejectedValue(error);

      await actionAccept(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
    });
  });
});