import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listMyAttendanceEvents: vi.fn(),
  getEventAttendance: vi.fn(),
  setEventAttendance: vi.fn(),
}));

vi.mock("../src/models/eventAttendanceModel.js", () => ({
  listMyAttendanceEvents: mocks.listMyAttendanceEvents,
  getEventAttendance: mocks.getEventAttendance,
  setEventAttendance: mocks.setEventAttendance,
}));

import {
  showAdminEventAttendance,
  actionMarkAdminEventAttendance,
  showMyAttendanceEvents,
  showMyEventAttendance,
  actionMarkMyEventAttendance,
} from "../src/controllers/eventAttendanceController.js";

describe("Event attendance controller", () => {
  let req;
  let res;
  let next;

  const attendance = {
    event: {
      id: "event-id",
      title: "HOSA Annual Reunion",
    },
    attendees: [],
    summary: {
      going: 0,
      present: 0,
      absent: 0,
      late: 0,
      notMarked: 0,
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      params: {
        eventId: "event-id",
      },
      body: {
        attendeeUserId: "attendee-id",
        status: "present",
      },
      user: {
        id: "member-id",
        email: "member@example.com",
      },
      ip: "127.0.0.1",
      get: vi.fn().mockReturnValue("test-agent"),
      flash: vi.fn(),
    };

    res = {
      render: vi.fn(),
      redirect: vi.fn(),
      status: vi.fn().mockReturnThis(),
      send: vi.fn(),
    };

    next = vi.fn();

    mocks.getEventAttendance.mockResolvedValue(attendance);
    mocks.listMyAttendanceEvents.mockResolvedValue([]);
    mocks.setEventAttendance.mockResolvedValue({
      event_id: "event-id",
      user_id: "attendee-id",
      status: "present",
    });
  });

  it("renders the leadership attendance page", async () => {
    await showAdminEventAttendance(req, res, next);

    expect(mocks.getEventAttendance).toHaveBeenCalledWith("event-id");
    expect(res.render).toHaveBeenCalledWith(
      "admin/event-attendance",
      expect.objectContaining({
        title: "Attendance: HOSA Annual Reunion",
        event: attendance.event,
        attendees: [],
        summary: attendance.summary,
        layout: "layouts/app",
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when the leadership event does not exist", async () => {
    mocks.getEventAttendance.mockResolvedValue(null);

    await showAdminEventAttendance(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith("Event not found.");
    expect(res.render).not.toHaveBeenCalled();
  });

  it("lists only the current member's attendance events", async () => {
    const events = [{ id: "owned-event-id", title: "My Event" }];
    mocks.listMyAttendanceEvents.mockResolvedValue(events);

    await showMyAttendanceEvents(req, res, next);

    expect(mocks.listMyAttendanceEvents).toHaveBeenCalledWith("member-id");
    expect(res.render).toHaveBeenCalledWith(
      "member/my-event-attendance-list",
      expect.objectContaining({
        title: "My Event Attendance",
        events,
        layout: "layouts/app",
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("renders an owned member event attendance page", async () => {
    await showMyEventAttendance(req, res, next);

    expect(mocks.getEventAttendance).toHaveBeenCalledWith(
      "event-id",
      "member-id",
    );
    expect(res.render).toHaveBeenCalledWith(
      "member/my-event-attendance",
      expect.objectContaining({
        title: "Attendance: HOSA Annual Reunion",
        event: attendance.event,
        attendees: [],
        summary: attendance.summary,
        layout: "layouts/app",
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 for an event the member cannot access", async () => {
    mocks.getEventAttendance.mockResolvedValue(null);

    await showMyEventAttendance(req, res, next);

    expect(mocks.getEventAttendance).toHaveBeenCalledWith(
      "event-id",
      "member-id",
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith("Event not found.");
    expect(res.render).not.toHaveBeenCalled();
  });

  it("saves leadership attendance and redirects to the event roster", async () => {
    await actionMarkAdminEventAttendance(req, res, next);

    expect(mocks.setEventAttendance).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "event-id",
        attendeeUserId: "attendee-id",
        status: "present",
        actorUserId: "member-id",
        actorEmail: "member@example.com",
        ipAddress: "127.0.0.1",
        userAgent: "test-agent",
      }),
    );
    expect(req.flash).toHaveBeenCalledWith(
      "success",
      "Attendance record saved.",
    );
    expect(res.redirect).toHaveBeenCalledWith(
      "/admin/events/event-id/attendance",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("saves member attendance with the submitter ownership scope", async () => {
    await actionMarkMyEventAttendance(req, res, next);

    expect(mocks.setEventAttendance).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "event-id",
        attendeeUserId: "attendee-id",
        status: "present",
        submitterId: "member-id",
        actorUserId: "member-id",
      }),
    );
    expect(req.flash).toHaveBeenCalledWith(
      "success",
      "Attendance record saved.",
    );
    expect(res.redirect).toHaveBeenCalledWith(
      "/dashboard/my-events/event-id/attendance",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("reports an unavailable attendee without claiming success", async () => {
    mocks.setEventAttendance.mockResolvedValue(null);

    await actionMarkMyEventAttendance(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("only manage attendance for your own published events"),
    );
    expect(res.redirect).toHaveBeenCalledWith(
      "/dashboard/my-events/event-id/attendance",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("handles invalid attendance status without forwarding an error", async () => {
    mocks.setEventAttendance.mockRejectedValue(
      new Error("Invalid attendance status."),
    );

    await actionMarkMyEventAttendance(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "Invalid attendance status.",
    );
    expect(res.redirect).toHaveBeenCalledWith(
      "/dashboard/my-events/event-id/attendance",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("forwards unexpected model errors to Express error middleware", async () => {
    const error = new Error("Database unavailable");
    mocks.getEventAttendance.mockRejectedValue(error);

    await showAdminEventAttendance(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.render).not.toHaveBeenCalled();
  });
});