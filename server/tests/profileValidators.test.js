import { describe, it, expect } from "vitest";
import { profileSchema, accountCredentialsSchema } from "../src/validators/profileValidators.js";

const validOldStudent = {
  first_name: "Sarah",
  other_name: "Grace",
  last_name: "Kato",

  school_status: "old_student",
  admission_year: "2010",
  completion_year: "2014",
  last_class_attended: "S6",

  school_house: "Nyerere",
  examination_level: "UCE",
  examination_year: "2014",

  phone: "+256700000000",
  country_code: "UG",
  district: "Kassanda",
  town_city: "Kampala",
  nationality: "Uganda",
  region: "Central",
  preferred_contact: "phone",

  employment_status: "employed",
  profession: "Statistician",
  business_owner: "false",

  interests: ["networking", "career_development"],
  mentor_opt_in: "on",
  public_visibility: "on",
};

const validCurrentStudent = {
  ...validOldStudent,
  school_status: "current_student",
  admission_year: "2023",
  completion_year: "",
  expected_completion_year: "2027",
};

describe("Member Profile Validation", () => {
  it("accepts a valid former student profile", () => {
    expect(profileSchema.safeParse(validOldStudent).success).toBe(true);
  });

  it("accepts a valid current student profile", () => {
    expect(profileSchema.safeParse(validCurrentStudent).success).toBe(true);
  });

  it("accepts legacy profiles without school status", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
      biography: "My professional biography.",
    });

    expect(result.success).toBe(true);
  });

  it("rejects a former student without completion year", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      completion_year: "",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a current student without expected completion year", () => {
    const result = profileSchema.safeParse({
      ...validCurrentStudent,
      expected_completion_year: "",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a completion year before admission year", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      completion_year: "2008",
    });

    expect(result.success).toBe(false);
  });

  it("requires an explanation for an Other last class", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      last_class_attended: "other",
      last_class_explanation: "",
    });

    expect(result.success).toBe(false);
  });

  it("requires a school house explanation when Other is selected", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      school_house: "Other",
      school_house_other: "",
    });

    expect(result.success).toBe(false);
  });

  it("requires an examination explanation when Other is selected", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      examination_level: "other",
      examination_level_other: "",
    });

    expect(result.success).toBe(false);
  });

  it("converts deliberately blank optional fields to null", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
      phone: "",
      biography: "",
      admission_year: "",
      district: "",
      country_code: "",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.phone).toBeNull();
      expect(result.data.biography).toBeNull();
      expect(result.data.admission_year).toBeNull();
      expect(result.data.district).toBeNull();
      expect(result.data.country_code).toBeNull();
    }
  });

  it("keeps omitted optional fields distinguishable from blank fields", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.phone).toBeUndefined();
      expect(result.data.biography).toBeUndefined();
      expect(result.data.admission_year).toBeUndefined();
      expect(result.data.business_website).toBeUndefined();
    }
  });

  it("requires a town or city when Other is selected", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      town_city: "Other",
      town_city_other: "",
    });

    expect(result.success).toBe(false);
  });

  it("rejects obsolete town explanation when Other is not selected", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      town_city: "Kampala",
      town_city_other: "Wakiso",
    });

    expect(result.success).toBe(false);
  });

  it("requires a WhatsApp number when WhatsApp is preferred", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      preferred_contact: "whatsapp",
      whatsapp_phone: "",
    });

    expect(result.success).toBe(false);
  });

  it("accepts a valid WhatsApp contact", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      preferred_contact: "whatsapp",
      whatsapp_phone: "+256700000000",
    });

    expect(result.success).toBe(true);
  });

  it("requires business name and category for business owners", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      business_owner: "true",
      business_name: "",
      business_category: "",
    });

    expect(result.success).toBe(false);
  });

  it("preserves omitted participation checkboxes", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.mentor_opt_in).toBeUndefined();
      expect(result.data.seeking_mentorship).toBeUndefined();
      expect(result.data.volunteer_opt_in).toBeUndefined();
      expect(result.data.school_project_support).toBeUndefined();
      expect(result.data.public_visibility).toBeUndefined();
    }
  });

  it("accepts explicitly unchecked checkboxes as false", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
      mentor_opt_in: "false",
      seeking_mentorship: "false",
      volunteer_opt_in: "false",
      school_project_support: "false",
      public_visibility: "false",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.mentor_opt_in).toBe(false);
      expect(result.data.seeking_mentorship).toBe(false);
      expect(result.data.volunteer_opt_in).toBe(false);
      expect(result.data.school_project_support).toBe(false);
      expect(result.data.public_visibility).toBe(false);
    }
  });

  it("accepts hidden false and checked checkbox values submitted together", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
      mentor_opt_in: ["false", "on"],
    });

    expect(result.success).toBe(true);
    expect(result.data.mentor_opt_in).toBe(true);
  });

  it("preserves omitted interests", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
    });

    expect(result.success).toBe(true);
    expect(result.data.interests).toBeUndefined();
  });

  it("accepts an explicitly empty interests selection", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
      interests: "",
    });

    expect(result.success).toBe(true);
    expect(result.data.interests).toEqual([]);
  });
  it("ignores an empty hidden interest value alongside selected interests", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
      interests: ["", "networking", "leadership"],
    });

    expect(result.success).toBe(true);
    expect(result.data.interests).toEqual(["networking", "leadership"]);
  });

  it("normalizes country codes to uppercase", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
      country_code: "ug",
    });

    expect(result.success).toBe(true);
    expect(result.data.country_code).toBe("UG");
  });

  it("does not include account email in parsed profile data", () => {
    const result = profileSchema.safeParse({
      ...validOldStudent,
      email: "new@example.com",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data).not.toHaveProperty("email");
    }
  });

  it("preserves omitted privacy settings", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.email_privacy).toBeUndefined();
      expect(result.data.phone_privacy).toBeUndefined();
      expect(result.data.district_privacy).toBeUndefined();
    }
  });

  it("accepts explicitly selected privacy settings", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
      email_privacy: "private",
      phone_privacy: "members",
      district_privacy: "public",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.email_privacy).toBe("private");
      expect(result.data.phone_privacy).toBe("members");
      expect(result.data.district_privacy).toBe("public");
    }
  });

  it("converts a deliberately blank business website to null", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
      business_website: "",
    });

    expect(result.success).toBe(true);
    expect(result.data.business_website).toBeNull();
  });

  it("rejects an invalid business website URL", () => {
    const result = profileSchema.safeParse({
      first_name: "John",
      last_name: "Mugisha",
      business_website: "not-a-valid-url",
    });

    expect(result.success).toBe(false);
  });
});

describe("Account Credentials Validation", () => {
  const validCredentials = {
    email: "sarah@example.com",
    username: "sarah.kato",
    current_password: "CurrentPass123",
  };

  it("accepts valid email, username and current password without changing password", () => {
    const result = accountCredentialsSchema.safeParse(validCredentials);

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.email).toBe("sarah@example.com");
      expect(result.data.username).toBe("sarah.kato");
      expect(result.data.new_password).toBeUndefined();
    }
  });

  it("trims email and username", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      email: "  sarah@example.com  ",
      username: "  sarah.kato  ",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.email).toBe("sarah@example.com");
      expect(result.data.username).toBe("sarah.kato");
    }
  });

  it("rejects an invalid email address", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      email: "not-an-email",
    });

    expect(result.success).toBe(false);
  });

  it("rejects usernames shorter than three characters", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      username: "ab",
    });

    expect(result.success).toBe(false);
  });

  it("rejects usernames longer than thirty characters", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      username: "a".repeat(31),
    });

    expect(result.success).toBe(false);
  });

  it("rejects usernames containing unsupported characters", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      username: "sarah kato!",
    });

    expect(result.success).toBe(false);
  });

  it("requires the current password", () => {
    const result = accountCredentialsSchema.safeParse({
      email: "sarah@example.com",
      username: "sarah.kato",
    });

    expect(result.success).toBe(false);
  });

  it("accepts a valid new password and confirmation", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      new_password: "NewSecurePass123",
      confirm_new_password: "NewSecurePass123",
    });

    expect(result.success).toBe(true);
  });

  it("rejects a new password without confirmation", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      new_password: "NewSecurePass123",
    });

    expect(result.success).toBe(false);
  });

  it("rejects confirmation without a new password", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      confirm_new_password: "NewSecurePass123",
    });

    expect(result.success).toBe(false);
  });

  it("rejects mismatched new passwords", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      new_password: "NewSecurePass123",
      confirm_new_password: "DifferentPass123",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a new password identical to the current password", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      new_password: "CurrentPass123",
      confirm_new_password: "CurrentPass123",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a new password shorter than five characters", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      new_password: "1234",
      confirm_new_password: "1234",
    });

    expect(result.success).toBe(false);
  });

  it("accepts blank new password fields as no password change", () => {
    const result = accountCredentialsSchema.safeParse({
      ...validCredentials,
      new_password: "",
      confirm_new_password: "",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.new_password).toBeUndefined();
      expect(result.data.confirm_new_password).toBeUndefined();
    }
  });
});
