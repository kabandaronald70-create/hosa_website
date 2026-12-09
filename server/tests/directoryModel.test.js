import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/config/db.js", () => db);

import {
  applyMemberPrivacy,
  listPublicMembers,
  listOnlineMembers,
  getPublicMemberBySeedRefOrId,
  getDistinctDistricts,
  getDistinctProfessions,
} from "../src/models/directoryModel.js";

describe("Directory member privacy", () => {
  const member = {
    district: "Kassanda",
    district_privacy: "members",
    phone: "0700000000",
    phone_privacy: "members",
    account_email: "member@example.com",
    email_privacy: "members",
    mentor_opt_in: true,
    mentor_field: "Statistics",
  };

  it("allows approved active members to see member-only fields", () => {
    const viewer = {
      status: "active",
      membership_approved_at: "2026-01-01T00:00:00Z",
    };

    expect(applyMemberPrivacy(member, viewer)).toMatchObject({
      district: "Kassanda",
      phone: "0700000000",
      account_email: "member@example.com",
      mentor_field: "Statistics",
    });
  });

  it("hides member-only fields from guests", () => {
    expect(applyMemberPrivacy(member, null)).toMatchObject({
      district: null,
      phone: null,
      account_email: null,
    });
  });

  it("hides member-only fields from pending accounts", () => {
    const viewer = {
      status: "pending_approval",
      membership_approved_at: null,
    };

    expect(applyMemberPrivacy(member, viewer)).toMatchObject({
      district: null,
      phone: null,
      account_email: null,
    });
  });

  it("hides member-only fields from inactive accounts", () => {
    const viewer = {
      status: "suspended",
      membership_approved_at: "2026-01-01T00:00:00Z",
    };

    expect(applyMemberPrivacy(member, viewer)).toMatchObject({
      district: null,
      phone: null,
      account_email: null,
    });
  });

  it("always hides private contact fields", () => {
    const privateMember = {
      ...member,
      phone_privacy: "private",
      email_privacy: "private",
      district_privacy: "private",
    };

    const approvedViewer = {
      status: "active",
      membership_approved_at: "2026-01-01T00:00:00Z",
    };

    expect(applyMemberPrivacy(privateMember, approvedViewer)).toMatchObject({
      district: null,
      phone: null,
      account_email: null,
    });
  });

  it("keeps public fields visible to guests", () => {
    const publicMember = {
      ...member,
      district_privacy: "public",
      phone_privacy: "public",
      email_privacy: "public",
    };

    expect(applyMemberPrivacy(publicMember, null)).toMatchObject({
      district: "Kassanda",
      phone: "0700000000",
      account_email: "member@example.com",
    });
  });

  it("hides fields when privacy settings are missing", () => {
    const legacyMember = {
      ...member,
      district_privacy: undefined,
      phone_privacy: undefined,
      email_privacy: undefined,
    };

    expect(applyMemberPrivacy(legacyMember, {
      status: "active",
      membership_approved_at: "2026-01-01T00:00:00Z",
    })).toMatchObject({
      district: null,
      phone: null,
      account_email: null,
    });
  });

  it("hides fields when privacy settings contain invalid values", () => {
    const malformedMember = {
      ...member,
      district_privacy: "unknown",
      phone_privacy: "invalid",
      email_privacy: "",
    };

    expect(applyMemberPrivacy(malformedMember, {
      status: "active",
      membership_approved_at: "2026-01-01T00:00:00Z",
    })).toMatchObject({
      district: null,
      phone: null,
      account_email: null,
    });
  });
  it("does not expose mentorship field when the member has not opted in", () => {
    expect(
      applyMemberPrivacy(
        {
          ...member,
          mentor_opt_in: false,
        },
        null,
      ).mentor_field,
    ).toBeNull();
  });
});

describe("Public directory queries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("restricts directory listings to approved active visible members", async () => {
    db.query
      .mockResolvedValueOnce({
        rows: [{ total: 1 }],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            user_id: "member-1",
            first_name: "Sarah",
            other_name: "Grace",
            last_name: "Kato",
            directory_year: 2020,
          },
        ],
      });

    const result = await listPublicMembers({});

    expect(result.total).toBe(1);
    expect(result.rows[0].other_name).toBe("Grace");
    expect(result.rows[0].directory_year).toBe(2020);

    const countSql = db.query.mock.calls[0][0];
    const listingSql = db.query.mock.calls[1][0];

    for (const sql of [countSql, listingSql]) {
      expect(sql).toContain("mp.public_visibility = TRUE");
      expect(sql).toContain("u.membership_approved_at IS NOT NULL");
      expect(sql).toContain("u.status = 'active'");
      expect(sql).toContain("LEFT JOIN school_records sr");
    }
  });

  it("lists recently active public members but excludes the current user", async () => {
    const members = [
      {
        user_id: "member-2",
        full_name: "Sarah Kato",
        avatar_path: null,
      },
    ];
    db.query.mockResolvedValueOnce({ rows: members });

    await expect(listOnlineMembers("member-1", { limit: 12 })).resolves.toEqual(
      members,
    );

    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain("FROM public.session s");
    expect(sql).toContain("s.sess ->> 'userId'");
    expect(sql).toContain("s.last_seen_at >= now() - INTERVAL '5 minutes'");
    expect(sql).toContain("s.user_id <> $2::text");
    expect(sql).toContain("u.membership_approved_at IS NOT NULL");
    expect(sql).toContain("mp.public_visibility = TRUE");
    expect(params[0]).toBeGreaterThan(0);
    expect(params.slice(1)).toEqual(["member-1", 12]);
  });

  it("searches first, other, last and display names", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ total: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    await listPublicMembers({
      q: "Grace",
    });

    const sql = db.query.mock.calls[0][0];

    expect(sql).toContain("mp.first_name ILIKE $1");
    expect(sql).toContain("mp.other_name ILIKE $1");
    expect(sql).toContain("mp.last_name ILIKE $1");
    expect(sql).toContain("mp.display_name ILIKE $1");
    expect(sql).toContain("CONCAT_WS");

    expect(db.query.mock.calls[0][1]).toEqual(["%Grace%"]);
  });

  it("uses authoritative school completion years with legacy fallback", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ total: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    await listPublicMembers({
      year: 2025,
      sort: "year-desc",
    });

    const countSql = db.query.mock.calls[0][0];
    const listingSql = db.query.mock.calls[1][0];

    expect(countSql).toContain("sr.expected_completion_year");
    expect(countSql).toContain("sr.completion_year");
    expect(countSql).toContain("mp.graduation_year");

    expect(listingSql).toContain("ORDER BY directory_year DESC NULLS LAST");
    expect(db.query.mock.calls[0][1]).toEqual([2025]);
  });

  it("retrieves individual profiles using public eligibility conditions", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ user_id: "member-1" }],
    });

    await expect(
      getPublicMemberBySeedRefOrId("member-1"),
    ).resolves.toEqual({ user_id: "member-1" });

    const sql = db.query.mock.calls[0][0];

    expect(sql).toContain("mp.public_visibility = TRUE");
    expect(sql).toContain("u.membership_approved_at IS NOT NULL");
    expect(sql).toContain("u.status = 'active'");
    expect(sql).toContain("mp.other_name");
    expect(sql).toContain("sr.school_status");
  });

  it("restricts district filter options to eligible members", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ district: "Kassanda" }, { district: "Mubende" }],
    });

    await expect(getDistinctDistricts()).resolves.toEqual([
      "Kassanda",
      "Mubende",
    ]);

    const sql = db.query.mock.calls[0][0];

    expect(sql).toContain("u.status = 'active'");
    expect(sql).toContain("u.membership_approved_at IS NOT NULL");
    expect(sql).toContain("mp.public_visibility = TRUE");
  });

  it("restricts profession filter options to eligible members", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ profession: "Statistician" }],
    });

    await expect(getDistinctProfessions()).resolves.toEqual([
      "Statistician",
    ]);

    const sql = db.query.mock.calls[0][0];

    expect(sql).toContain("u.status = 'active'");
    expect(sql).toContain("u.membership_approved_at IS NOT NULL");
    expect(sql).toContain("mp.public_visibility = TRUE");
  });
});
describe("Directory year, region and district filters", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    db.query
      .mockResolvedValueOnce({ rows: [{ total: 0 }] })
      .mockResolvedValueOnce({ rows: [] });
  });

  it.each([2001, 2025, 2050])(
    "accepts valid completion year %s",
    async (year) => {
      await listPublicMembers({ year });

      const sql = db.query.mock.calls[0][0];
      const values = db.query.mock.calls[0][1];

      expect(sql).toContain("sr.expected_completion_year");
      expect(sql).toContain("sr.completion_year");
      expect(sql).toContain("mp.graduation_year");
      expect(values).toEqual([year]);
    },
  );

  it.each([2000, 2051, "invalid"])(
    "ignores unsupported completion year %s",
    async (year) => {
      await listPublicMembers({ year });

      const sql = db.query.mock.calls[0][0];
      const values = db.query.mock.calls[0][1];

      expect(sql).not.toContain("sr.expected_completion_year");
      expect(values).toEqual([]);
    },
  );

  it.each(["Eastern", "Central", "Western", "Northern"])(
    "accepts region %s",
    async (region) => {
      await listPublicMembers({ region });

      const sql = db.query.mock.calls[0][0];
      const values = db.query.mock.calls[0][1];

      expect(sql).toContain("mp.region = $1");
      expect(values).toEqual([region]);
    },
  );

  it("ignores unsupported regions", async () => {
    await listPublicMembers({ region: "Invalid Region" });

    const sql = db.query.mock.calls[0][0];

    expect(sql).not.toContain("mp.region =");
    expect(db.query.mock.calls[0][1]).toEqual([]);
  });

  it.each(["Kassanda", "Terego", "Kampala"])(
    "accepts supported district or city %s",
    async (district) => {
      await listPublicMembers({ district });

      const sql = db.query.mock.calls[0][0];
      const values = db.query.mock.calls[0][1];

      expect(sql).toContain("mp.district = $1");
      expect(values).toEqual([district]);
    },
  );

  it("ignores unsupported district values", async () => {
    await listPublicMembers({ district: "Not a Ugandan district" });

    const sql = db.query.mock.calls[0][0];

    expect(sql).not.toContain("mp.district =");
    expect(db.query.mock.calls[0][1]).toEqual([]);
  });

  it("combines year, region and district filters safely", async () => {
    await listPublicMembers({
      year: 2025,
      region: "Central",
      district: "Terego",
      page: 2,
      limit: 6,
    });

    const countSql = db.query.mock.calls[0][0];
    const countValues = db.query.mock.calls[0][1];

    const listingSql = db.query.mock.calls[1][0];
    const listingValues = db.query.mock.calls[1][1];

    expect(countSql).toContain("sr.expected_completion_year");
    expect(countSql).toContain("mp.region = $2");
    expect(countSql).toContain("mp.district = $3");

    expect(countValues).toEqual([
      2025,
      "Central",
      "Terego",
    ]);

    expect(listingValues).toEqual([
      2025,
      "Central",
      "Terego",
      6,
      6,
    ]);

    expect(listingSql).toContain("LIMIT $4 OFFSET $5");
  });
});