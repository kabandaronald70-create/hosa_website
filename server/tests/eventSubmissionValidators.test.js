import { describe, it, expect } from "vitest";
import {
  eventSubmissionSchema,
  normalizeEventSubmissionFields,
  localDateTimeToIso,
} from "../src/validators/eventSubmissionValidators.js";

const validSubmission = {
  title: "HOSA Annual General Meeting",
  description: "Annual association meeting.",
  venue: "Highway Secondary School",
  district: "Kassanda",
  latitude: "0.4044",
  longitude: "31.0669",
  starts_at: "2026-12-15T09:00",
  ends_at: "2026-12-15T16:00",
  timezone: "Africa/Kampala",
  registration_deadline: "2026-12-14T17:00",
  capacity: "150",
  publisher_type: "organisation",
  publisher_name: "Highway Old Students' Association",
  contact_phone: "+256700000000",
  contact_email: "events@example.com",
};

describe("Event Submission Validation", () => {
  it("accepts a valid event submission", () => {
    expect(eventSubmissionSchema.safeParse(validSubmission).success).toBe(true);
  });

  it.each(["person", "organisation", "group"])(
    "accepts publisher type %s",
    (publisherType) => {
      const result = eventSubmissionSchema.safeParse({
        ...validSubmission,
        publisher_type: publisherType,
      });

      expect(result.success).toBe(true);
    },
  );

  it("rejects a missing event title", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      title: "",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a title longer than 200 characters", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      title: "A".repeat(201),
    });

    expect(result.success).toBe(false);
  });

  it("rejects a description longer than 5,000 characters", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      description: "A".repeat(5001),
    });

    expect(result.success).toBe(false);
  });

  it("rejects a missing publisher type", () => {
    const { publisher_type, ...submission } = validSubmission;

    expect(eventSubmissionSchema.safeParse(submission).success).toBe(false);
  });

  it("rejects an unsupported publisher type", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      publisher_type: "government",
    });

    expect(result.success).toBe(false);
  });

  it("requires a publisher name", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      publisher_name: " ",
    });

    expect(result.success).toBe(false);
  });

  it("requires a contact phone number", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      contact_phone: "",
    });

    expect(result.success).toBe(false);
  });

  it("rejects an invalid contact phone number", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      contact_phone: "call-me",
    });

    expect(result.success).toBe(false);
  });

  it("accepts a valid contact email", () => {
    expect(eventSubmissionSchema.safeParse(validSubmission).success).toBe(true);
  });

  it("accepts a blank optional contact email", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      contact_email: "",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.contact_email).toBeUndefined();
    }
  });

  it("rejects an invalid contact email", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      contact_email: "not-an-email",
    });

    expect(result.success).toBe(false);
  });

  it("rejects an invalid start date", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      starts_at: "not-a-date",
    });

    expect(result.success).toBe(false);
  });

  it("rejects an event end before its start", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      ends_at: "2026-12-15T08:00",
    });

    expect(result.success).toBe(false);
  });

  it("rejects an invalid event end date", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      ends_at: "invalid-date",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a registration deadline after the event starts", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      registration_deadline: "2026-12-15T10:00",
    });

    expect(result.success).toBe(false);
  });

  it("rejects an invalid registration deadline", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      registration_deadline: "invalid-date",
    });

    expect(result.success).toBe(false);
  });

  it("accepts valid geographic coordinates", () => {
    expect(eventSubmissionSchema.safeParse(validSubmission).success).toBe(true);
  });

  it("rejects latitude outside geographic bounds", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      latitude: "91",
    });

    expect(result.success).toBe(false);
  });

  it("rejects longitude outside geographic bounds", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      longitude: "181",
    });

    expect(result.success).toBe(false);
  });

  it("requires latitude and longitude together", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      longitude: "",
    });

    expect(result.success).toBe(false);
  });

  it("rejects non-numeric coordinates", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      latitude: "north",
    });

    expect(result.success).toBe(false);
  });

  it("accepts capacity between 1 and 100000", () => {
    for (const capacity of ["1", "150", "100000"]) {
      expect(
        eventSubmissionSchema.safeParse({
          ...validSubmission,
          capacity,
        }).success,
      ).toBe(true);
    }
  });

  it("rejects capacity below 1", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      capacity: "0",
    });

    expect(result.success).toBe(false);
  });

  it("rejects capacity above 100000", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      capacity: "100001",
    });

    expect(result.success).toBe(false);
  });

  it("rejects fractional capacity", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      capacity: "10.5",
    });

    expect(result.success).toBe(false);
  });

  it("rejects an invalid timezone", () => {
    const result = eventSubmissionSchema.safeParse({
      ...validSubmission,
      timezone: "Invalid/Timezone",
    });

    expect(result.success).toBe(false);
  });

  it("defaults the timezone to Africa/Kampala", () => {
    const { timezone, ...submission } = validSubmission;
    const result = eventSubmissionSchema.safeParse(submission);

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.timezone).toBe("Africa/Kampala");
    }
  });
});

describe("Event Submission Date Normalization", () => {
  it("converts Kampala local time to the correct UTC instant", () => {
    expect(
      localDateTimeToIso("2026-12-15T09:00", "Africa/Kampala"),
    ).toBe("2026-12-15T06:00:00.000Z");
  });

  it("converts Kampala local midnight to the previous UTC date", () => {
    expect(
      localDateTimeToIso("2026-12-15T00:00", "Africa/Kampala"),
    ).toBe("2026-12-14T21:00:00.000Z");
  });

  it("returns null for an absent optional date", () => {
    expect(localDateTimeToIso("", "Africa/Kampala")).toBeNull();
  });

  it("rejects an invalid calendar date", () => {
    expect(() =>
      localDateTimeToIso("2026-02-30T09:00", "Africa/Kampala"),
    ).toThrow();
  });

  it("rejects a malformed local datetime", () => {
    expect(() =>
      localDateTimeToIso("not-a-date", "Africa/Kampala"),
    ).toThrow();
  });

  it("normalizes optional fields to null", () => {
    const parsed = eventSubmissionSchema.parse({
      ...validSubmission,
      venue: "",
      district: "",
      latitude: "",
      longitude: "",
      ends_at: "",
      registration_deadline: "",
      capacity: "",
      contact_email: "",
    });

    const normalized = normalizeEventSubmissionFields(parsed);

    expect(normalized.venue).toBeNull();
    expect(normalized.district).toBeNull();
    expect(normalized.latitude).toBeNull();
    expect(normalized.longitude).toBeNull();
    expect(normalized.ends_at).toBeNull();
    expect(normalized.registration_deadline).toBeNull();
    expect(normalized.capacity).toBeNull();
    expect(normalized.contact_email).toBeNull();
  });

  it("preserves the selected timezone during normalization", () => {
    const parsed = eventSubmissionSchema.parse(validSubmission);
    const normalized = normalizeEventSubmissionFields(parsed);

    expect(normalized.timezone).toBe("Africa/Kampala");
    expect(normalized.starts_at).toBe("2026-12-15T06:00:00.000Z");
    expect(normalized.ends_at).toBe("2026-12-15T13:00:00.000Z");
    expect(normalized.registration_deadline).toBe(
      "2026-12-14T14:00:00.000Z",
    );
  });
});
