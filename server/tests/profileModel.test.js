import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getProfileByUserId,
  getPublicAvatarProfileByUserId,
  replaceAvatarPath,
} from "../src/models/profileModel.js";

const db = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/config/db.js", () => db);

import {
  getProfileByUserId,
  getPublicAvatarProfileByUserId,
} from "../src/models/profileModel.js";

describe("Public avatar profile lookup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns an avatar profile only through the public eligibility query", async () => {
    const profile = {
      user_id: "approved-member-id",
      avatar_path: "approved-member-id/avatar.webp",
    };

    db.query.mockResolvedValueOnce({
      rows: [profile],
    });

    await expect(
      getPublicAvatarProfileByUserId("approved-member-id"),
    ).resolves.toEqual(profile);

    expect(db.query).toHaveBeenCalledTimes(1);

    const [sql, params] = db.query.mock.calls[0];

    expect(sql).toContain("JOIN users u ON u.id = mp.user_id");
    expect(sql).toContain("mp.public_visibility = TRUE");
    expect(sql).toContain("u.membership_approved_at IS NOT NULL");
    expect(sql).toContain("u.status = 'active'");
    expect(params).toEqual(["approved-member-id"]);
  });

  it("returns null when the profile is not publicly eligible", async () => {
    db.query.mockResolvedValueOnce({
      rows: [],
    });

    await expect(
      getPublicAvatarProfileByUserId("pending-member-id"),
    ).resolves.toBeNull();

    expect(db.query).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls[0][1]).toEqual(["pending-member-id"]);
  });
});

describe("Private member profile lookup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads profile, account identity, school record and interests", async () => {
    const profile = {
      user_id: "member-123",
      first_name: "Sarah",
      other_name: "Grace",
      last_name: "Kato",
      account_email: "sarah@example.com",
      account_username: "sarah.kato",
      school_record: {
        admission_year: 2018,
        completion_year: 2023,
        expected_completion_year: null,
        school_status: "old_student",
        examination_level: "UACE",
        examination_index_number: "U1234/001",
      },
      selected_interests: ["mentorship", "networking"],
    };

    db.query.mockResolvedValueOnce({
      rows: [profile],
    });

    await expect(getProfileByUserId("member-123")).resolves.toEqual(profile);

    expect(db.query).toHaveBeenCalledTimes(1);

    const [sql, params] = db.query.mock.calls[0];

    expect(sql).toContain("FROM member_profiles mp");
    expect(sql).toContain("JOIN users u ON u.id = mp.user_id");
    expect(sql).toContain("u.email AS account_email");
    expect(sql).toContain("u.username AS account_username");
    expect(sql).toContain("FROM school_records sr");
    expect(sql).toContain("FROM member_interests mi");
    expect(params).toEqual(["member-123"]);
  });

  it("returns null when the member profile does not exist", async () => {
    db.query.mockResolvedValueOnce({
      rows: [],
    });

    await expect(getProfileByUserId("missing-member")).resolves.toBeNull();

    expect(db.query).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls[0][1]).toEqual(["missing-member"]);
  });
});
describe("Transactional avatar replacement", () => {
  it("locks the profile, captures the previous path and updates the avatar", async () => {
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce({
          rows: [{ avatar_path: "member/old.webp" }],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              user_id: "member-id",
              avatar_path: "member/new.webp",
            },
          ],
        }),
    };

    await expect(
      replaceAvatarPath("member-id", "member/new.webp", { client }),
    ).resolves.toEqual({
      user_id: "member-id",
      avatar_path: "member/new.webp",
      previous_avatar_path: "member/old.webp",
    });

    expect(client.query).toHaveBeenCalledTimes(2);

    expect(client.query.mock.calls[0][0]).toContain("FOR UPDATE");
    expect(client.query.mock.calls[0][1]).toEqual(["member-id"]);

    expect(client.query.mock.calls[1][0]).toContain("SET avatar_path = $1");
    expect(client.query.mock.calls[1][1]).toEqual([
      "member/new.webp",
      "member-id",
    ]);
  });

  it("returns null when the member profile does not exist", async () => {
    const client = {
      query: vi.fn().mockResolvedValueOnce({ rows: [] }),
    };

    await expect(
      replaceAvatarPath("member-id", "member/new.webp", { client }),
    ).resolves.toBeNull();

    expect(client.query).toHaveBeenCalledTimes(1);
  });

  it("requires a transaction client", async () => {
    await expect(
      replaceAvatarPath("member-id", "member/new.webp"),
    ).rejects.toThrow("requires a transaction client");
  });
});
