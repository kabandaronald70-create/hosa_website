import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  withTransaction: vi.fn(),
  clientQuery: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  withTransaction: db.withTransaction,
}));

import { saveMemberProfile } from "../src/services/profileUpdateService.js";

describe("Transactional member profile updates", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    db.clientQuery.mockResolvedValue({ rowCount: 1, rows: [] });

    db.withTransaction.mockImplementation(async (callback) =>
      callback({ query: db.clientQuery }),
    );
  });

  it("updates profile fields inside a transaction", async () => {
    await expect(
      saveMemberProfile("member-123", {
        first_name: "Sarah",
        other_name: "Grace",
        last_name: "Kato",
        profession: "Statistician",
        organization: "UBOS",
      }),
    ).resolves.toEqual({ ok: true });

    expect(db.withTransaction).toHaveBeenCalledTimes(1);

    const [sql, params] = db.clientQuery.mock.calls[0];

    expect(sql).toContain("UPDATE member_profiles");
    expect(sql).toContain('"first_name"');
    expect(sql).toContain('"other_name"');
    expect(sql).toContain('"last_name"');
    expect(sql).toContain("display_name = CONCAT_WS");
    expect(sql).toContain("NULLIF($1, '')");
    expect(sql).toContain("NULLIF($2, '')");
    expect(sql).toContain("NULLIF($3, '')");

    expect(params).toContain("Sarah");
    expect(params).toContain("Grace");
    expect(params).toContain("Kato");
    expect(params).not.toContain("Sarah Grace Kato");
    expect(params).toContain("member-123");
  });

  it("preserves legacy school records when school status is unknown", async () => {
    await saveMemberProfile("legacy-member", {
      profession: "Teacher",
      school_status: null,
      interests: ["networking"],
    });

    const sqlStatements = db.clientQuery.mock.calls.map(([sql]) => sql);

    expect(
      sqlStatements.some((sql) => sql.includes("INSERT INTO school_records")),
    ).toBe(false);

    expect(
      sqlStatements.some((sql) => sql.includes("UPDATE school_records")),
    ).toBe(false);

    expect(
      sqlStatements.some((sql) => sql.includes("DELETE FROM member_interests")),
    ).toBe(true);
  });

  it("saves old-student school records and mirrors completion year", async () => {
    await saveMemberProfile("old-member", {
      first_name: "Sarah",
      last_name: "Kato",
      school_status: "old_student",
      admission_year: 2010,
      completion_year: 2014,
      expected_completion_year: null,
      last_class_attended: "S6",
      last_class_explanation: null,
      school_house: "Nyerere",
      school_house_other: null,
      examination_level: "UACE",
      examination_level_other: null,
      examination_year: 2014,
      examination_index_number: "U1234/001",
      former_teacher: "Mr Example",
    });

    const calls = db.clientQuery.mock.calls;

    const schoolInsert = calls.find(([sql]) =>
      sql.includes("INSERT INTO school_records"),
    );

    expect(schoolInsert).toBeDefined();
    expect(schoolInsert[1]).toContain("old_student");
    expect(schoolInsert[1]).toContain(2014);

    const graduationUpdate = calls.find(([sql]) =>
      sql.includes("SET graduation_year"),
    );

    expect(graduationUpdate[1]).toEqual([2014, "old-member"]);
  });

  it("saves current-student records without a graduation year", async () => {
    await saveMemberProfile("current-member", {
      school_status: "current_student",
      admission_year: 2023,
      completion_year: null,
      expected_completion_year: 2027,
      last_class_attended: "S4",
      last_class_explanation: null,
      school_house: "Nkrumah",
      school_house_other: null,
      examination_level: "not_applicable",
      examination_level_other: null,
      examination_year: null,
      examination_index_number: null,
      former_teacher: null,
    });

    const graduationUpdate = db.clientQuery.mock.calls.find(([sql]) =>
      sql.includes("SET graduation_year"),
    );

    expect(graduationUpdate[1]).toEqual([null, "current-member"]);
  });

  it("clears business details when business ownership is false", async () => {
    await saveMemberProfile("member-123", {
      business_owner: false,
      business_name: "Old Business",
      business_category: "Retail",
      business_description: "Old description",
      business_website: "https://example.com",
    });

    const [sql, params] = db.clientQuery.mock.calls[0];

    expect(sql).toContain('"business_owner"');
    expect(params).toContain(false);
    expect(params).toContain(null);
    expect(params).not.toContain("Old Business");
    expect(params).not.toContain("Retail");
  });

  it("rejects when a database operation fails", async () => {
    db.clientQuery.mockRejectedValueOnce(new Error("Database update failed"));

    await expect(
      saveMemberProfile("member-123", {
        first_name: "Sarah",
      }),
    ).rejects.toThrow("Database update failed");
  });
});
