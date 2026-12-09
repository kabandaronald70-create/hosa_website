import { z } from "zod";

const optionalText = (max, label) =>
  z.preprocess(
    (value) => value === "" || value === null ? undefined : value,
    z.string().trim().max(max, `${label} is too long.`).optional(),
  );

const optionalDate = z.preprocess(
  (value) => value === "" || value === null ? undefined : value,
  z.string().optional(),
);

const optionalNumber = z.preprocess(
  (value) => value === "" || value === null || value === undefined
    ? undefined
    : Number(value),
  z.number().finite().optional(),
);

const phoneSchema = z
  .string()
  .trim()
  .min(5, "A valid contact phone number is required.")
  .max(40, "Contact phone number is too long.")
  .regex(
    /^[+0-9().\s-]+$/,
    "Contact phone number contains unsupported characters.",
  );

export const eventSubmissionSchema = z
  .object({
    title: z.string().trim().min(1, "Event title is required.").max(200),

    description: z
      .string()
      .trim()
      .max(5000, "Description must not exceed 5,000 characters.")
      .optional()
      .default(""),

    venue: optionalText(300, "Venue"),
    district: optionalText(120, "District"),

    latitude: optionalNumber,
    longitude: optionalNumber,

    starts_at: z.string().min(1, "Event start date and time are required."),
    ends_at: optionalDate,

    timezone: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .default("Africa/Kampala"),

    registration_deadline: optionalDate,

    capacity: z.preprocess(
      (value) =>
        value === "" || value === null || value === undefined
          ? undefined
          : Number(value),
      z.number().int().min(1).max(100000).optional(),
    ),

    publisher_type: z.enum(["person", "organisation", "group"], {
      error: "Select a valid publisher type.",
    }),

    publisher_name: z
      .string()
      .trim()
      .min(1, "Publisher name is required.")
      .max(200),

    contact_phone: phoneSchema,

    contact_email: z.preprocess(
      (value) => value === "" || value === null ? undefined : value,
      z.string().trim().email("Enter a valid contact email address.")
        .max(254)
        .optional(),
    ),
  })
  .superRefine((data, ctx) => {
    const start = new Date(data.starts_at);
    const end = data.ends_at ? new Date(data.ends_at) : null;
    const deadline = data.registration_deadline
      ? new Date(data.registration_deadline)
      : null;

    if (Number.isNaN(start.getTime())) {
      ctx.addIssue({
        code: "custom",
        path: ["starts_at"],
        message: "Enter a valid event start date.",
      });
    }

    if (data.ends_at && (!end || Number.isNaN(end.getTime()))) {
      ctx.addIssue({
        code: "custom",
        path: ["ends_at"],
        message: "Enter a valid event end date.",
      });
    } else if (end && !Number.isNaN(start.getTime()) && end <= start) {
      ctx.addIssue({
        code: "custom",
        path: ["ends_at"],
        message: "Event end must be after its start.",
      });
    }

    if (
      data.registration_deadline &&
      (!deadline || Number.isNaN(deadline.getTime()))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["registration_deadline"],
        message: "Enter a valid registration deadline.",
      });
    } else if (
      deadline &&
      !Number.isNaN(start.getTime()) &&
      deadline > start
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["registration_deadline"],
        message: "Registration deadline must be on or before the event start.",
      });
    }

    if (
      data.latitude !== undefined &&
      (data.latitude < -90 || data.latitude > 90)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["latitude"],
        message: "Latitude must be between -90 and 90.",
      });
    }

    if (
      data.longitude !== undefined &&
      (data.longitude < -180 || data.longitude > 180)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["longitude"],
        message: "Longitude must be between -180 and 180.",
      });
    }

    if (
      (data.latitude === undefined) !==
      (data.longitude === undefined)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["latitude"],
        message: "Latitude and longitude must be provided together.",
      });
    }

    try {
      new Intl.DateTimeFormat("en", { timeZone: data.timezone });
    } catch {
      ctx.addIssue({
        code: "custom",
        path: ["timezone"],
        message: "Select a valid time zone.",
      });
    }
  });

/**
 * Convert a local datetime value into an ISO instant using its IANA timezone.
 * This avoids interpreting datetime-local values in the server timezone.
 */
export function localDateTimeToIso(value, timeZone) {
  if (!value) return null;

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);

  if (!match) {
    throw new RangeError("Invalid local date and time.");
  }

  const [, year, month, day, hour, minute, second = "0"] = match;

  const parts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
  };

  const wallClock = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );

  const check = new Date(wallClock);

  if (
    check.getUTCFullYear() !== parts.year ||
    check.getUTCMonth() + 1 !== parts.month ||
    check.getUTCDate() !== parts.day ||
    check.getUTCHours() !== parts.hour ||
    check.getUTCMinutes() !== parts.minute ||
    check.getUTCSeconds() !== parts.second
  ) {
    throw new RangeError("Invalid calendar date or time.");
  }

  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const getOffset = (instant) => {
    const values = Object.fromEntries(
      formatter.formatToParts(new Date(instant))
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, Number(part.value)]),
    );

    return Date.UTC(
      values.year,
      values.month - 1,
      values.day,
      values.hour,
      values.minute,
      values.second,
    ) - instant;
  };

  const firstOffset = getOffset(wallClock);
  const firstCandidate = wallClock - firstOffset;
  const secondOffset = getOffset(firstCandidate);
  const candidate = wallClock - secondOffset;

  const resolved = formatter.formatToParts(new Date(candidate));
  const resolvedValues = Object.fromEntries(
    resolved
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );

  if (
    resolvedValues.year !== parts.year ||
    resolvedValues.month !== parts.month ||
    resolvedValues.day !== parts.day ||
    resolvedValues.hour !== parts.hour ||
    resolvedValues.minute !== parts.minute ||
    resolvedValues.second !== parts.second
  ) {
    throw new RangeError(
      "This local time does not exist in the selected timezone.",
    );
  }

  return new Date(candidate).toISOString();
}

export function normalizeEventSubmissionFields(parsed) {
  const timezone = parsed.timezone || "Africa/Kampala";

  return {
    title: parsed.title,
    description: parsed.description ?? "",
    venue: parsed.venue ?? null,
    district: parsed.district ?? null,
    latitude: parsed.latitude ?? null,
    longitude: parsed.longitude ?? null,
    starts_at: localDateTimeToIso(parsed.starts_at, timezone),
    ends_at: localDateTimeToIso(parsed.ends_at, timezone),
    timezone,
    registration_deadline: localDateTimeToIso(
      parsed.registration_deadline,
      timezone,
    ),
    capacity: parsed.capacity ?? null,
    publisher_type: parsed.publisher_type,
    publisher_name: parsed.publisher_name,
    contact_phone: parsed.contact_phone,
    contact_email: parsed.contact_email ?? null,
  };
}

export { flattenZodError } from "./authValidators.js";
