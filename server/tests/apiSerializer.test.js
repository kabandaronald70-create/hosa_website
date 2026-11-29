import { describe, expect, it } from "vitest";
import { serializeMember } from "../src/services/apiSerializer.js";

describe("Member API serializer", () => {
  it("builds the full name including other name", () => {
    const result = serializeMember({
      user_id: "user-1",
      first_name: "Sarah",
      other_name: "Grace",
      last_name: "Kato",
    });

    expect(result.name).toBe("Sarah Grace Kato");
  });

  it("uses display name when available", () => {
    const result = serializeMember({
      user_id: "user-1",
      first_name: "Sarah",
      other_name: "Grace",
      last_name: "Kato",
      display_name: "Sarah K.",
    });

    expect(result.name).toBe("Sarah K.");
  });

  it("uses the authoritative directory year", () => {
    const result = serializeMember({
      user_id: "user-1",
      graduation_year: 2019,
      directory_year: 2027,
      school_status: "current_student",
    });

    expect(result.classYear).toBe(2027);
    expect(result.schoolStatus).toBe("current_student");
  });

  it("falls back to the legacy graduation year", () => {
    const result = serializeMember({
      user_id: "user-1",
      graduation_year: 2019,
    });

    expect(result.classYear).toBe(2019);
  });

  it("does not expose contact preference", () => {
    const result = serializeMember({
      user_id: "user-1",
      preferred_contact: "whatsapp",
    });

    expect(result).not.toHaveProperty("contactPreference");
  });

  it("does not expose mentorship field when the member has not opted in", () => {
    const result = serializeMember({
      user_id: "user-1",
      mentor_opt_in: false,
      mentor_field: "Statistics",
    });

    expect(result.mentor).toBe(false);
    expect(result.mentorField).toBe("");
  });

  it("returns verification status from verified_at", () => {
    const verified = serializeMember({
      user_id: "user-1",
      verified_at: "2026-01-01T00:00:00Z",
    });

    const unverified = serializeMember({
      user_id: "user-2",
      verified_at: null,
    });

    expect(verified.verified).toBe(true);
    expect(unverified.verified).toBe(false);
  });
});