import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock("../src/config/db.js", () => db);

import { createRequest, getMentorPublicById, listMyRequests, setRequestStatus } from "../src/models/mentorshipModel.js";

describe("Public mentorship mentor lookup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns an approved mentor who opted into mentoring and public visibility", async () => {
    const mentor = {
      user_id: "approved-mentor-id",
      display_name: "Approved Mentor",
      first_name: "Approved",
      last_name: "Mentor",
      mentor_field: "Software Development",
      public_visibility: true,
    };

    db.query.mockResolvedValueOnce({
      rows: [mentor],
    });

    await expect(
      getMentorPublicById("approved-mentor-id"),
    ).resolves.toEqual(mentor);

    expect(db.query).toHaveBeenCalledTimes(1);

    const [sql, params] = db.query.mock.calls[0];

    expect(sql).toContain("JOIN users u ON u.id = mp.user_id");
    expect(sql).toContain(
      "u.membership_approved_at IS NOT NULL",
    );    expect(sql).toContain("u.status = 'active'");
    expect(sql).toContain("mp.mentor_opt_in = TRUE");
    expect(sql).toContain("mp.public_visibility = TRUE");
    expect(params).toEqual(["approved-mentor-id"]);
  });

  it("returns null when no eligible approved mentor is found", async () => {
    db.query.mockResolvedValueOnce({
      rows: [],
    });

    await expect(
      getMentorPublicById("pending-mentor-id"),
    ).resolves.toBeNull();

    expect(db.query).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls[0][1]).toEqual([
      "pending-mentor-id",
    ]);
  });
});

describe("Atomic mentorship request transitions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows only the mentor to accept a pending request", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: "request-1", status: "accepted" }],
    });

    await setRequestStatus({
      id: "request-1",
      nextStatus: "accepted",
      actorId: "mentor-1",
    });

    const [sql, params] = db.query.mock.calls[0];

    expect(sql).toContain("status = 'pending'");
    expect(sql).toContain("mentor_user_id = $3");
    expect(params).toEqual(["accepted", "request-1", "mentor-1"]);
  });

  it("allows only the mentor to decline a pending request", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: "request-1", status: "declined" }],
    });

    await setRequestStatus({
      id: "request-1",
      nextStatus: "declined",
      actorId: "mentor-1",
    });

    const [sql, params] = db.query.mock.calls[0];

    expect(sql).toContain("status = 'pending'");
    expect(sql).toContain("mentor_user_id = $3");
    expect(sql).toContain("declined_at = now()");
    expect(params).toEqual(["declined", "request-1", "mentor-1"]);
  });

  it("allows only the requester to cancel pending or accepted requests", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: "request-1", status: "cancelled" }],
    });

    await setRequestStatus({
      id: "request-1",
      nextStatus: "cancelled",
      actorId: "requester-1",
    });

    const [sql, params] = db.query.mock.calls[0];

    expect(sql).toContain("status IN ('pending', 'accepted')");
    expect(sql).toContain("requester_user_id = $3");
    expect(sql).toContain("cancelled_at = now()");
    expect(params).toEqual(["cancelled", "request-1", "requester-1"]);
  });

  it("allows either participant to complete an accepted request", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: "request-1", status: "completed" }],
    });

    await setRequestStatus({
      id: "request-1",
      nextStatus: "completed",
      actorId: "requester-1",
    });

    const [sql, params] = db.query.mock.calls[0];

    expect(sql).toContain("status = 'accepted'");
    expect(sql).toContain(
      "(requester_user_id = $3 OR mentor_user_id = $3)",
    );
    expect(sql).toContain("completed_at = now()");
    expect(params).toEqual(["completed", "request-1", "requester-1"]);
  });

  it("returns null when an update no longer matches the permitted transition", async () => {
    db.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      setRequestStatus({
        id: "request-1",
        nextStatus: "completed",
        actorId: "unrelated-user",
      }),
    ).resolves.toBeNull();
  });

  it("rejects unsupported statuses without querying the database", async () => {
    await expect(
      setRequestStatus({
        id: "request-1",
        nextStatus: "pending",
        actorId: "requester-1",
      }),
    ).rejects.toMatchObject({ status: 400 });

    expect(db.query).not.toHaveBeenCalled();
  });
});
describe("Mentorship request creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a request only for an approved, active, visible mentor who opted in", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: "request-1", status: "pending" }],
      });

    await expect(
      createRequest({
        requesterId: "requester-1",
        mentorId: "mentor-1",
        fieldOfInterest: "Software Development",
        goals: "I want guidance building practical software projects.",
      }),
    ).resolves.toMatchObject({
      id: "request-1",
      status: "pending",
    });

    expect(db.query).toHaveBeenCalledTimes(2);

    const [sql, params] = db.query.mock.calls[1];

    expect(sql).toContain("INSERT INTO mentorship_requests");
    expect(sql).toContain("FROM member_profiles mp");
    expect(sql).toContain("JOIN users u ON u.id = mp.user_id");
    expect(sql).toContain("mp.mentor_opt_in = TRUE");
    expect(sql).toContain("mp.public_visibility = TRUE");
    expect(sql).toContain("u.membership_approved_at IS NOT NULL");
    expect(sql).toContain("u.status = 'active'");
    expect(params).toEqual([
      "requester-1",
      "mentor-1",
      "Software Development",
      "I want guidance building practical software projects.",
    ]);
  });

  it("rejects creation when the mentor is no longer eligible", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      createRequest({
        requesterId: "requester-1",
        mentorId: "mentor-1",
        fieldOfInterest: "Career guidance",
        goals: "I want help planning my professional development.",
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: "This mentor is no longer available for mentorship requests.",
    });

    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it("rejects duplicate requests reported by the database unique index", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce({
        code: "23505",
        constraint: "mentorship_requests_one_open_pair_idx",
      });

    await expect(
      createRequest({
        requesterId: "requester-1",
        mentorId: "mentor-1",
        fieldOfInterest: "Career guidance",
        goals: "I want help planning my professional development.",
      }),
    ).rejects.toMatchObject({
      status: 409,
      message: "You already have an open request with this mentor.",
    });

    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it("rejects self-mentorship without querying the database", async () => {
    await expect(
      createRequest({
        requesterId: "member-1",
        mentorId: "member-1",
        fieldOfInterest: "Career guidance",
        goals: "I want help planning my professional development.",
      }),
    ).rejects.toMatchObject({ status: 400 });

    expect(db.query).not.toHaveBeenCalled();
  });
});
describe("Mentorship request history", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("preserves sent requests when a mentor profile has been deleted", async () => {
    db.query
      .mockResolvedValueOnce({
        rows: [{ id: "request-1", display_name: "Former mentor" }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const result = await listMyRequests("requester-1");

    expect(result.sent).toHaveLength(1);
    expect(result.sent[0].display_name).toBe("Former mentor");

    const [sentSql, sentParams] = db.query.mock.calls[0];

    expect(sentSql).toContain("LEFT JOIN member_profiles mp ON mp.user_id = mr.mentor_user_id");
    expect(sentSql).toContain("'Former mentor'");
    expect(sentSql).toContain("COALESCE");
    expect(sentSql).toContain("WHERE mr.requester_user_id = $1");
    expect(sentParams).toEqual(["requester-1"]);
  });

  it("retains the normal requester profile lookup for received requests", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: "request-2", display_name: "Requesting Member" }],
      });

    const result = await listMyRequests("mentor-1");

    expect(result.received).toHaveLength(1);
    expect(result.received[0].display_name).toBe("Requesting Member");

    const [receivedSql, receivedParams] = db.query.mock.calls[1];

    expect(receivedSql).toContain("JOIN member_profiles mp ON mp.user_id = mr.requester_user_id");
    expect(receivedSql).not.toContain("'Former mentor'");
    expect(receivedSql).toContain("WHERE mr.mentor_user_id = $1");
    expect(receivedParams).toEqual(["mentor-1"]);
  });
});