import { z } from "zod";
import {
  EAST_AFRICAN_COUNTRIES,
  UGANDA_DISTRICTS,
  UGANDA_CITIES,
  NATIONALITY_OPTIONS,
} from "../constants/registrationOptions.js";

const COUNTRY_CODES = EAST_AFRICAN_COUNTRIES.map(({ code }) => code);
const CITY_OPTIONS = [...UGANDA_CITIES, "Other"];

const INTERESTS = [
  "mentorship",
  "networking",
  "career_development",
  "business_opportunities",
  "sports_recreation",

  "school_development",
  "fundraising",
  "leadership",
  "events",
];

// Blank optional text becomes NULL.
// An omitted field remains undefined so the update service can preserve it.
const optionalText = (max) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? null : value,
    z.string().trim().max(max).nullable().optional(),
  );

const optionalYear = z.preprocess(
  (value) => {
    if (value === undefined) return undefined;
    if (value === "" || value === null) return null;
    return Number(value);
  },
  z.number().int().min(1950).max(2100).nullable().optional(),
);

const optionalEnum = (values) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? null : value,
    z.enum(values).nullable().optional(),
  );

// Supports ordinary checkboxes and forms that submit hidden false values.
// An omitted checkbox remains undefined rather than accidentally becoming false.
const optionalCheckbox = z.preprocess(
  (value) => {
    if (value === undefined) return undefined;

    const values = Array.isArray(value) ? value : [value];

    return values.some(
      (item) =>
        item === true ||
        item === "true" ||
        item === "on" ||
        item === "1",
    );
  },
  z.boolean().optional(),
);

// An omitted interests field is preserved.
// An explicitly empty field represents clearing all interests.
const interestsSchema = z.preprocess(
  (value) => {
    if (value === undefined) return undefined;
    if (value === null || value === "") return [];

    const values = Array.isArray(value) ? value : [value];

    return values.filter(
      (item) => typeof item !== "string" || item.trim() !== "",
    );
  },
  z.array(z.enum(INTERESTS)).optional(),
);

export const profileSchema = z
  .object({
    // 1. PERSONAL
    first_name: z.string().trim().min(2).max(60),
    other_name: optionalText(80),
    last_name: z.string().trim().min(2).max(60),
    display_name: optionalText(120),

    // 2. SCHOOL
    school_status: optionalEnum(["current_student", "old_student"]),
    admission_year: optionalYear,
    completion_year: optionalYear,
    expected_completion_year: optionalYear,

    last_class_attended: optionalEnum([
      "S1",
      "S2",
      "S3",
      "S4",
      "S5",
      "S6",
      "other",
      "not_sure",
    ]),
    last_class_explanation: optionalText(300),

    school_house: optionalEnum([
      "Nyerere",
      "Nkrumah",
      "Muteesa",
      "Lumumba",
      "Mandela",
      "Other",
    ]),
    school_house_other: optionalText(100),

    examination_level: optionalEnum([
      "UCE",
      "UACE",
      "other",
      "not_applicable",
    ]),
    examination_level_other: optionalText(200),
    examination_year: optionalYear,
    examination_index_number: optionalText(60),
    former_teacher: optionalText(120),

    // 3. CONTACT
    phone: optionalText(40),
    whatsapp_phone: optionalText(40),

    country_code: z.preprocess(
      (value) => {
        if (value === undefined) return undefined;
        if (typeof value !== "string") return value;

        const normalized = value.trim().toUpperCase();
        return normalized === "" ? null : normalized;
      },
      z.enum(COUNTRY_CODES).nullable().optional(),
    ),

    district: optionalEnum(UGANDA_DISTRICTS),
    town_city: optionalEnum(CITY_OPTIONS),
    town_city_other: optionalText(120),

    region: optionalEnum(["Eastern", "Central", "Western", "Northern"]),

    nationality: optionalEnum(NATIONALITY_OPTIONS),
    nationality_other: optionalText(100),

    preferred_contact: optionalEnum([
      "email",
      "phone",
      "whatsapp",
      "none",
    ]),

    // 4. PROFESSIONAL
    employment_status: optionalEnum([
      "employed",
      "self_employed",
      "unemployed",
      "student",
      "retired",
      "other",
    ]),

    profession: optionalText(120),

    highest_education: optionalEnum([
      "primary",
      "secondary",
      "certificate",
      "diploma",
      "bachelors",
      "postgraduate_diploma",
      "masters",
      "doctorate",
      "other",
    ]),

    specialization: optionalText(160),
    organization: optionalText(160),
    skills: optionalText(500),
    career_history: optionalText(4000),
    biography: optionalText(2000),

    business_owner: optionalCheckbox,
    business_name: optionalText(160),
    business_category: optionalText(100),
    business_description: optionalText(1000),

    business_website: z.preprocess(
      (value) =>
        typeof value === "string" && value.trim() === "" ? null : value,
      z.string().trim().url().max(255).nullable().optional(),
    ),

    // 5. INTERESTS AND PARTICIPATION
    interests: interestsSchema,

    mentor_opt_in: optionalCheckbox,
    seeking_mentorship: optionalCheckbox,
    volunteer_opt_in: optionalCheckbox,
    school_project_support: optionalCheckbox,

    // 6. PROFILE AND PRIVACY
    public_visibility: optionalCheckbox,

    email_privacy: optionalEnum(["public", "members", "private"]),
    phone_privacy: optionalEnum(["public", "members", "private"]),
    district_privacy: optionalEnum(["public", "members", "private"]),
  })
  .superRefine((data, ctx) => {
    // Legacy records may not have a school status.
    // Do not automatically classify or overwrite those records.
    if (data.school_status) {
      if (data.admission_year == null) {
        ctx.addIssue({
          code: "custom",
          path: ["admission_year"],
          message: "Admission year is required.",
        });
      }

      if (data.last_class_attended == null) {
        ctx.addIssue({
          code: "custom",
          path: ["last_class_attended"],
          message: "Select the last class attended.",
        });
      }

      if (data.school_status === "old_student") {
        if (data.completion_year == null) {
          ctx.addIssue({
            code: "custom",
            path: ["completion_year"],
            message: "Completion year is required for former students.",
          });
        }

        if (data.expected_completion_year != null) {
          ctx.addIssue({
            code: "custom",
            path: ["expected_completion_year"],
            message:
              "Former students cannot have an expected completion year.",
          });
        }
      }

      if (data.school_status === "current_student") {
        if (data.expected_completion_year == null) {
          ctx.addIssue({
            code: "custom",
            path: ["expected_completion_year"],
            message: "Expected completion year is required.",
          });
        }

        if (data.completion_year != null) {
          ctx.addIssue({
            code: "custom",
            path: ["completion_year"],
            message: "Current students cannot have a completion year.",
          });
        }
      }

      const relevantYear =
        data.school_status === "current_student"
          ? data.expected_completion_year
          : data.completion_year;

      if (
        relevantYear != null &&
        data.admission_year != null &&
        relevantYear < data.admission_year
      ) {
        ctx.addIssue({
          code: "custom",
          path: [
            data.school_status === "current_student"
              ? "expected_completion_year"
              : "completion_year",
          ],
          message: "Completion year cannot precede admission year.",
        });
      }
    }

    // Conditional school fields
    if (
      data.last_class_attended &&
      ["other", "not_sure"].includes(data.last_class_attended) &&
      !data.last_class_explanation
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["last_class_explanation"],
        message: "Explain the last class attended.",
      });
    }

    if (data.school_house === "Other" && !data.school_house_other) {
      ctx.addIssue({
        code: "custom",
        path: ["school_house_other"],
        message: "Specify your school house.",
      });
    }

    if (
      data.examination_level === "other" &&
      !data.examination_level_other
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["examination_level_other"],
        message: "Specify your examination level.",
      });
    }

    // Other town/city and nationality
    if (data.town_city === "Other" && !data.town_city_other) {
      ctx.addIssue({
        code: "custom",
        path: ["town_city_other"],
        message: "Specify your town or city.",
      });
    }

    if (data.nationality === "Other" && !data.nationality_other) {
      ctx.addIssue({
        code: "custom",
        path: ["nationality_other"],
        message: "Specify your nationality.",
      });
    }

    // Reject conditional details when Other is not selected.
    if (data.town_city !== "Other" && data.town_city_other) {
      ctx.addIssue({
        code: "custom",
        path: ["town_city_other"],
        message:
          "Only provide another town or city when Other is selected.",
      });
    }

    if (data.nationality !== "Other" && data.nationality_other) {
      ctx.addIssue({
        code: "custom",
        path: ["nationality_other"],
        message:
          "Only provide another nationality when Other is selected.",
      });
    }

    if (data.school_house !== "Other" && data.school_house_other) {
      ctx.addIssue({
        code: "custom",
        path: ["school_house_other"],
        message:
          "Only specify another house when Other is selected.",
      });
    }

    if (
      data.examination_level !== "other" &&
      data.examination_level_other
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["examination_level_other"],
        message:
          "Only specify another examination level when Other is selected.",
      });
    }

    if (
      data.last_class_attended &&
      !["other", "not_sure"].includes(data.last_class_attended) &&
      data.last_class_explanation
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["last_class_explanation"],
        message:
          "Only explain the last class when Other or Not sure is selected.",
      });
    }

    // WhatsApp contact selection.
    if (
      data.preferred_contact === "whatsapp" &&
      !data.whatsapp_phone
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["whatsapp_phone"],
        message:
          "Provide a WhatsApp number or select another contact method.",
      });
    }

    // Business ownership
    if (data.business_owner === true) {
      if (!data.business_name) {
        ctx.addIssue({
          code: "custom",
          path: ["business_name"],
          message: "Enter your business name.",
        });
      }

      if (!data.business_category) {
        ctx.addIssue({
          code: "custom",
          path: ["business_category"],
          message: "Enter your business category.",
        });
      }
    }
  });

export const passwordChangeSchema = z
  .object({
    current_password: z.string().min(1),
    new_password: z.string().min(5).max(200),
    confirm_new_password: z.string(),
  })
  .refine(
    (data) => data.new_password === data.confirm_new_password,
    {
      path: ["confirm_new_password"],
      message: "New passwords do not match.",
    },
  )
  .refine(
    (data) => data.new_password !== data.current_password,
    {
      path: ["new_password"],
      message: "New password must differ from the current password.",
    },
  );

export { flattenZodError } from "./authValidators.js";
// Validates the combined email, username and password settings form.
const optionalPassword = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().min(5).max(200).optional(),
);

const optionalPasswordConfirmation = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().optional(),
);

export const accountCredentialsSchema = z
  .object({
    email: z.string().trim().email().max(254),
    username: z
      .string()
      .trim()
      .min(3)
      .max(30)
      .regex(
        /^[A-Za-z0-9._-]+$/,
        "Username may contain only letters, numbers, dots, underscores and hyphens.",
      ),
    current_password: z.string().min(1),
    new_password: optionalPassword,
    confirm_new_password: optionalPasswordConfirmation,
  })
  .superRefine((data, ctx) => {
    if (data.new_password && !data.confirm_new_password) {
      ctx.addIssue({
        code: "custom",
        path: ["confirm_new_password"],
        message: "Confirm your new password.",
      });
    }

    if (!data.new_password && data.confirm_new_password) {
      ctx.addIssue({
        code: "custom",
        path: ["new_password"],
        message: "Enter a new password to confirm.",
      });
    }

    if (
      data.new_password &&
      data.confirm_new_password &&
      data.new_password !== data.confirm_new_password
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["confirm_new_password"],
        message: "New passwords do not match.",
      });
    }

    if (
      data.new_password &&
      data.new_password === data.current_password
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["new_password"],
        message: "New password must differ from the current password.",
      });
    }
  });
