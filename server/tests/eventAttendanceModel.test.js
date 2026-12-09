import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const client = {
    query: vi.fn(),
  };

  return {
    query: vi.fn(),
    client,
    withTransaction: vi.fn(async (callback) => callback(client)),
  };
});

vi.mock("../src/config/db.js", () => ({
  query: db.query,
  withTransaction: db.withTransaction,
}));

import {
  listMyAttendanceEvents,
  getEventAttendance,
  setEventAttendance,
} from "../src/models/eventAttendanceModel.js";

describe("Event attendance model", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    db.query.mockResolvedValue({ rows: [] });
    db.client.query.mockResolvedValue({ rows: [] });

    db.withTransaction.mockImplementation(
      async (callback) => callback(db.client),
    );
  });

  it("rejects listing events without a submitter ID", async () => {
    await expect(listMyAttendanceEvents(null))
      .rejects.toThrow("User ID is required.");

    expect(db.query).not.toHaveBeenCalled();
  });

  it("lists only published events submitted by the requesting member", async () => {
    const events = [{ id: "event-1", title: "HOSA Reunion" }];
    db.query.mockResolvedValue({ rows: events });

    await expect(
      listMyAttendanceEvents("member-1"),
    ).resolves.toEqual(events);

    const [sql, params] = db.query.mock.calls[0];

    expect(params).toEqual(["member-1"]);
    expect(sql).toContain("es.submitted_by = $1");
    expect(sql).toContain("es.status = 'published'");
    expect(sql).toContain("e.id = es.approved_event_id");
    expect(sql).toContain("e.status = 'published'");
  });

  it("rejects retrieving attendance without an event ID", async () => {
    await expect(getEventAttendance(null))
      .rejects.toThrow("Event ID is required.");

    expect(db.query).not.toHaveBeenCalled();
  });

  it("does not return an event outside the member's ownership", async () => {
    db.query.mockResolvedValue({ rows: [] });

    await expect(
      getEventAttendance("event-1", "member-1"),
    ).resolves.toBeNull();

    expect(db.query).toHaveBeenCalledTimes(1);

    const [sql, params] = db.query.mock.calls[0];

    expect(params).toEqual(["event-1", "member-1"]);
    expect(sql).toContain("es.submitted_by = $2");
    expect(sql).toContain("es.status = 'published'");
  });

  it("returns event attendees and attendance summaries", async () => {
    const event = {
      id: "event-1",
      title: "HOSA Reunion",
      status: "published",
    };

    const attendees = [
      {
        user_id: "member-1",
        member_name: "Member One",
        rsvp_status: "going",
        attendance_status: "present",
      },
      {
        user_id: "member-2",
        member_name: "Member Two",
        rsvp_status: "going",
        attendance_status: "absent",
      },
      {
        user_id: "member-3",
        member_name: "Member Three",
        rsvp_status: "going",
        attendance_status: null,
      },
      {
        user_id: "member-4",
        member_name: "Member Four",
        rsvp_status: "cancelled",
        attendance_status: "late",
      },
    ];

    db.query
      .mockResolvedValueOnce({ rows: [event] })
      .mockResolvedValueOnce({ rows: attendees });

    await expect(
      getEventAttendance("event-1"),
    ).resolves.toEqual({
      event,
      attendees,
      summary: {
        going: 3,
        present: 1,
        absent: 1,
        late: 1,
        notMarked: 1,
      },
    });

    expect(db.query).toHaveBeenCalledTimes(2);
    expect(db.query.mock.calls[1][1]).toEqual(["event-1"]);
  });

  it("rejects an invalid attendance status before starting a transaction", async () => {
    await expect(
      setEventAttendance({
        eventId: "event-1",
        attendeeUserId: "member-1",
        status: "maybe",
        actorUserId: "reviewer-1",
      }),
    ).rejects.toThrow("Invalid attendance status.");

    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it("rejects marking attendance without required IDs", async () => {
    await expect(
      setEventAttendance({
        eventId: "event-1",
        attendeeUserId: "member-1",
        status: "present",
      }),
    ).rejects.toThrow("Actor user ID is required.");

    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it("does not update attendance for an event the member does not own", async () => {
    db.client.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      setEventAttendance({
        eventId: "event-1",
        attendeeUserId: "member-2",
        status: "present",
        actorUserId: "member-1",
        submitterId: "member-1",
      }),
    ).resolves.toBeNull();

    expect(db.client.query).toHaveBeenCalledTimes(1);

    const [sql, params] = db.client.query.mock.calls[0];

    expect(params).toEqual(["event-1", "member-1"]);
    expect(sql).toContain("es.submitted_by = $2");
    expect(sql).toContain("es.status = 'published'");
    expect(sql).toContain("FOR UPDATE");
  });

  it("records attendance and its audit entry in one transaction", async () => {
    const attendance = {
      id: "attendance-1",
      event_id: "event-1",
      user_id: "member-2",
      status: "present",
      marked_by: "reviewer-1",
    };

    db.client.query
      .mockResolvedValueOnce({
        rows: [{ id: "event-1", title: "HOSA Reunion" }],
      })
      .mockResolvedValueOnce({
        rows: [{ user_id: "member-2", previous_status: "absent" }],
      })
      .mockResolvedValueOnce({ rows: [attendance] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      setEventAttendance({
        eventId: "event-1",
        attendeeUserId: "member-2",
        status: "present",
        actorUserId: "reviewer-1",
        actorEmail: "reviewer@example.org",
        ipAddress: "127.0.0.1",
        userAgent: "Vitest",
      }),
    ).resolves.toEqual(attendance);

    expect(db.withTransaction).toHaveBeenCalledTimes(1);
    expect(db.client.query).toHaveBeenCalledTimes(4);

    const [lockSql] = db.client.query.mock.calls[0];
    expect(lockSql).toContain("FOR UPDATE");

    const [attendeeSql, attendeeParams] = db.client.query.mock.calls[1];
    expect(attendeeSql).toContain("r.status = 'going'");
    expect(attendeeParams).toEqual(["event-1", "member-2"]);

    const [updateSql, updateParams] = db.client.query.mock.calls[2];
    expect(updateSql).toContain("ON CONFLICT (event_id, user_id)");
    expect(updateParams).toEqual([
      "event-1",
      "member-2",
      "present",
      "reviewer-1",
    ]);

    const [auditSql, auditParams] = db.client.query.mock.calls[3];
    expect(auditSql).toContain("INSERT INTO audit_logs");
    expect(auditParams[2]).toBe("event.attendance.mark");
    expect(JSON.parse(auditParams[5])).toEqual({
      eventId: "event-1",
      attendeeUserId: "member-2",
      previousStatus: "absent",
      newStatus: "present",
    });
  });

  it("clears an existing attendance mark and audits the correction", async () => {
    db.client.query
      .mockResolvedValueOnce({
        rows: [{ id: "event-1", title: "HOSA Reunion" }],
      })
      .mockResolvedValueOnce({
        rows: [{ user_id: "member-2", previous_status: "absent" }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      setEventAttendance({
        eventId: "event-1",
        attendeeUserId: "member-2",
        status: "not_marked",
        actorUserId: "reviewer-1",
      }),
    ).resolves.toEqual({
      event_id: "event-1",
      user_id: "member-2",
      status: "not_marked",
      marked_by: "reviewer-1",
    });

    expect(db.client.query).toHaveBeenCalledTimes(4);

    const [deleteSql, deleteParams] = db.client.query.mock.calls[2];
    expect(deleteSql).toContain("DELETE FROM event_attendance");
    expect(deleteParams).toEqual(["event-1", "member-2"]);

    const [auditSql, auditParams] = db.client.query.mock.calls[3];
    expect(auditSql).toContain("INSERT INTO audit_logs");
    expect(JSON.parse(auditParams[5])).toEqual({
      eventId: "event-1",
      attendeeUserId: "member-2",
      previousStatus: "absent",
      newStatus: "not_marked",
    });
  });

  it("does not create an audit entry when an already unmarked attendee is cleared", async () => {
    db.client.query
      .mockResolvedValueOnce({
        rows: [{ id: "event-1", title: "HOSA Reunion" }],
      })
      .mockResolvedValueOnce({
        rows: [{ user_id: "member-2", previous_status: null }],
      });

    await expect(
      setEventAttendance({
        eventId: "event-1",
        attendeeUserId: "member-2",
        status: "not_marked",
        actorUserId: "reviewer-1",
      }),
    ).resolves.toBeNull();

    expect(db.client.query).toHaveBeenCalledTimes(2);
  });
  it("does not mark a member who has no Going RSVP or existing attendance", async () => {
    db.client.query
      .mockResolvedValueOnce({
        rows: [{ id: "event-1", title: "HOSA Reunion" }],
      })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      setEventAttendance({
        eventId: "event-1",
        attendeeUserId: "member-2",
        status: "present",
        actorUserId: "reviewer-1",
      }),
    ).resolves.toBeNull();

    expect(db.client.query).toHaveBeenCalledTimes(2);
  });

  it("does not record attendance for an unpublished event", async () => {
    db.client.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      setEventAttendance({
        eventId: "event-1",
        attendeeUserId: "member-2",
        status: "present",
        actorUserId: "reviewer-1",
      }),
    ).resolves.toBeNull();

    expect(db.client.query).toHaveBeenCalledTimes(1);
  });
});