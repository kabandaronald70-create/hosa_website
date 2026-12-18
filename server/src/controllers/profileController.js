import {
  getProfileByUserId,
  replaceAvatarPath,
  getPublicAvatarProfileByUserId,
  profileCompletion,
} from "../models/profileModel.js";
import { invalidateOtherSessions } from "../services/profileService.js";
import { saveMemberProfile } from "../services/profileUpdateService.js";
import {
  EAST_AFRICAN_COUNTRIES,
  UGANDA_DISTRICTS,
  UGANDA_CITIES,
  NATIONALITY_OPTIONS,
} from "../constants/registrationOptions.js";
import {
  deleteUserAvatar,
  signAvatarPath,
  removeStoredAvatarQuietly,
} from "../services/avatarService.js";
import {
  profileSchema,
  flattenZodError,
  accountCredentialsSchema,
} from "../validators/profileValidators.js";
import { logger } from "../utils/logger.js";
import { query, withTransaction } from "../config/db.js";
import {
  createDirectUploadAuthorization,
  verifyDirectUpload,
} from "../services/directUploadService.js";
import { consumeDirectUploadAuthorization } from "../models/directUploadAuthorizationModel.js";
import { findUserById } from "../models/userModel.js";
import { verifyPassword } from "../services/passwordService.js";
import { updateAccountCredentials } from "../services/accountCredentialsService.js";

// ---------------------------------------------------------------------------
// Profile edit
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Profile edit
// ---------------------------------------------------------------------------
function normalizeProfileEditValues(profile = {}) {
  const school = profile.school_record || {};

  const values = {
    ...profile,

    // Flatten the nested school record for the form.
    school_status: school.school_status ?? "",
    admission_year: school.admission_year ?? "",
    last_class_attended: school.last_class_attended ?? "",
    last_class_explanation: school.last_class_explanation ?? "",
    completion_year: school.completion_year ?? "",
    expected_completion_year: school.expected_completion_year ?? "",
    school_house: school.school_house ?? "",
    school_house_other: school.school_house_other ?? "",
    examination_level: school.examination_level ?? "",
    examination_level_other: school.examination_level_other ?? "",
    examination_year: school.examination_year ?? "",
    examination_index_number: school.examination_index_number ?? "",
    former_teacher: school.former_teacher ?? "",

    // Restore selected interests from the database.
    interests: Array.isArray(profile.selected_interests)
      ? profile.selected_interests
      : [],
  };

  // Restore custom town/city values using the "Other" option.
  const townCity = String(profile.town_city ?? "").trim();

  if (townCity && !UGANDA_CITIES.includes(townCity)) {
    values.town_city = "Other";
    values.town_city_other = townCity;
  } else {
    values.town_city = townCity;
    values.town_city_other = "";
  }

  // Restore custom nationality values using the "Other" option.
  const nationality = String(profile.nationality ?? "").trim();
  const knownNationalities = NATIONALITY_OPTIONS.map((option) =>
    typeof option === "string" ? option : option.name,
  );

  if (nationality && !knownNationalities.includes(nationality)) {
    values.nationality = "Other";
    values.nationality_other = nationality;
  } else {
    values.nationality = nationality;
    values.nationality_other = "";
  }

  return values;
}

function profileEditOptions() {
  return {
    eastAfricanCountries: EAST_AFRICAN_COUNTRIES,
    ugandaDistricts: UGANDA_DISTRICTS,
    ugandaCities: UGANDA_CITIES,
    nationalityOptions: NATIONALITY_OPTIONS,

    regions: ["Eastern", "Central", "Western", "Northern"],

    schoolStatuses: [
      ["current_student", "Current student"],
      ["old_student", "Old student / alumnus"],
    ],

    schoolClasses: [
      ["S1", "Senior 1"],
      ["S2", "Senior 2"],
      ["S3", "Senior 3"],
      ["S4", "Senior 4"],
      ["S5", "Senior 5"],
      ["S6", "Senior 6"],
      ["other", "Other"],
      ["not_sure", "Not sure"],
    ],

    schoolHouses: [
      "Nyerere",
      "Nkrumah",
      "Muteesa",
      "Lumumba",
      "Mandela",
      "Other",
    ],

    examinationLevels: [
      ["UCE", "UCE"],
      ["UACE", "UACE"],
      ["other", "Other"],
      ["not_applicable", "Not applicable"],
    ],

    employmentOptions: [
      ["employed", "Employed"],
      ["self_employed", "Self-employed"],
      ["unemployed", "Unemployed"],
      ["student", "Student"],
      ["retired", "Retired"],
      ["other", "Other"],
    ],

    educationOptions: [
      ["primary", "Primary"],
      ["secondary", "Secondary"],
      ["certificate", "Certificate"],
      ["diploma", "Diploma"],
      ["bachelors", "Bachelor's degree"],
      ["postgraduate_diploma", "Postgraduate diploma"],
      ["masters", "Master's degree"],
      ["doctorate", "Doctorate"],
      ["other", "Other"],
    ],

    contactOptions: [
      ["email", "Email"],
      ["phone", "Phone"],
      ["whatsapp", "WhatsApp"],
      ["none", "Do not contact me directly"],
    ],

    interestOptions: [
      ["mentorship", "Mentorship"],
      ["networking", "Networking"],
      ["career_development", "Career development"],
      ["business_opportunities", "Business opportunities"],
      ["sports_recreation", "Sports and recreation"],
      ["school_development", "School development"],
      ["fundraising", "Fundraising"],
      ["leadership", "Leadership"],
      ["events", "Events"],
    ],
  };
}

export async function showEditProfile(req, res, next) {
  try {
    const profile = await getProfileByUserId(req.user.id);

    res.render("profile/edit", {
      title: "Edit profile — HOSA",
      profileEditPage: true,
      values: normalizeProfileEditValues(profile || {}),
      fieldErrors: {},
      ...profileEditOptions(),
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

export async function submitEditProfile(req, res, next) {
  const parsed = profileSchema.safeParse(req.body);

  if (!parsed.success) {
    try {
      const profile = await getProfileByUserId(req.user.id);
      const { fieldErrors } = flattenZodError(parsed.error);

      return res.status(400).render("profile/edit", {
        title: "Edit profile — HOSA",
        profileEditPage: true,
        values: {
          ...normalizeProfileEditValues(profile || {}),
          ...req.body,
          __from_form: true,
        },
        fieldErrors,
        ...profileEditOptions(),
        layout: "layouts/app",
      });
    } catch (err) {
      return next(err);
    }
  }

  try {
    await saveMemberProfile(req.user.id, parsed.data);
    req.flash("success", "Your profile has been updated successfully.");
    return res.redirect("/dashboard");
  } catch (err) {
    logger.error({ err }, "Profile update failed");
    return next(err);
  }
}
// ---------------------------------------------------------------------------
// Account credentials
// ---------------------------------------------------------------------------

export async function showChangePassword(req, res, next) {
  try {
    const profile = await getProfileByUserId(req.user.id);

    res.render("profile/password", {
      title: "Account Credentials — HOSA",
      values: {
        email: profile?.account_email || req.user.email || "",
        username: profile?.account_username || req.user.username || "",
      },
      fieldErrors: {},
      layout: "layouts/app",
    });
  } catch (err) {
    next(err);
  }
}

export async function submitChangePassword(req, res, next) {
  const parsed = accountCredentialsSchema.safeParse(req.body);

  let values = {
    email: String(req.body.email ?? "").trim(),
    username: String(req.body.username ?? "").trim(),
  };

  if (!parsed.success) {
    const { fieldErrors } = flattenZodError(parsed.error);

    return res.status(400).render("profile/password", {
      title: "Account Credentials — HOSA",
      values,
      fieldErrors,
      layout: "layouts/app",
    });
  }

  try {
    const result = await updateAccountCredentials(req.user.id, parsed.data);

    // Keep the current session active and invalidate sessions on other devices.
    // Credential changes are already committed, so session cleanup failure
    // must not make a successful credential update appear to have failed.
    let removed = 0;

    try {
      removed = await invalidateOtherSessions(req.user.id, req.sessionID);
    } catch (sessionError) {
      logger.warn(
        { err: sessionError, userId: req.user.id },
        "Credentials updated, but other sessions could not be invalidated",
      );
    }

    const changed = [];
    if (result.emailChanged) changed.push("email");
    if (result.usernameChanged) changed.push("username");
    if (result.passwordChanged) changed.push("password");

    const message = `Your account ${changed.join(", ")} ${changed.length === 1 ? "was" : "were"} updated successfully.`;

    req.flash(
      "success",
      removed > 0
        ? `${message} Signed out ${removed} other session${removed === 1 ? "" : "s"}.`
        : message,
    );

    return res.redirect("/dashboard/password");
  } catch (err) {
    const fieldErrors = {};

    if (err.code === "INVALID_CURRENT_PASSWORD") {
      fieldErrors.current_password = "Your current password is incorrect.";
    } else if (err.code === "EMAIL_TAKEN") {
      fieldErrors.email = err.message;
    } else if (err.code === "USERNAME_TAKEN") {
      fieldErrors.username = err.message;
    } else if (err.code === "NO_CREDENTIAL_CHANGES") {
      fieldErrors.general = err.message;
    } else if (err.code === "ACCOUNT_NOT_FOUND") {
      if (req.session) {
        req.session.userId = null;
      }

      req.flash(
        "error",
        "Your account could not be found. Please sign in again.",
      );
      return res.redirect("/login");
    } else {
      logger.error({ err }, "Account credentials update failed");
      return next(err);
    }

    return res.status(err.status || 400).render("profile/password", {
      title: "Account Credentials — HOSA",
      values,
      fieldErrors,
      layout: "layouts/app",
    });
  }
}
// ---------------------------------------------------------------------------
// Profile completion helper (used by dashboard)
// ---------------------------------------------------------------------------

export async function dashboardProfileSummary(userId) {
  const profile = await getProfileByUserId(userId);
  return { profile, completion: profileCompletion(profile) };
}

// ---------------------------------------------------------------------------
// Avatar
// ---------------------------------------------------------------------------

export async function createAvatarUploadAuthorization(req, res, next) {
  try {
    const authorization = await createDirectUploadAuthorization({
      userId: req.user.id,
      featureKey: "avatar",
      originalName: req.body?.originalName,
      fileSizeBytes: req.body?.fileSizeBytes,
      mimeType: req.body?.mimeType,
      resourceType: "profile",
      resourceId: req.user.id,
      context: {},
    });

    return res.status(201).json({
      ok: true,
      ...authorization,
    });
  } catch (err) {
    if (err.status && err.status < 500) {
      return res.status(err.status).json({
        ok: false,
        message: err.message,
      });
    }

    logger.error({ err }, "Avatar upload authorization failed");
    return next(err);
  }
}

export async function uploadAvatar(req, res, next) {
  let verifiedUpload = null;

  try {
    const nonce = req.body?.nonce;

    if (typeof nonce !== "string" || !nonce.trim()) {
      req.flash(
        "error",
        "Your upload authorization is missing. Please try again.",
      );
      return res.redirect("/dashboard/profile");
    }

    verifiedUpload = await verifyDirectUpload({
      nonce: nonce.trim(),
      userId: req.user.id,
      featureKey: "avatar",
      resourceType: "profile",
      resourceId: req.user.id,
      context: {},
    });

    const replacement = await withTransaction(async (client) => {
      const consumed = await consumeDirectUploadAuthorization(client, {
        nonce: verifiedUpload.nonce,
        userId: req.user.id,
        featureKey: "avatar",
        bucketId: verifiedUpload.bucketId,
        storagePath: verifiedUpload.storagePath,
        resourceType: "profile",
        resourceId: req.user.id,
      });

      if (!consumed) {
        const error = new Error(
          "This upload authorization has expired or has already been used. Please upload your photo again.",
        );
        error.status = 409;
        throw error;
      }

      const result = await replaceAvatarPath(
        req.user.id,
        verifiedUpload.storagePath,
        { client },
      );

      if (!result) {
        const error = new Error("Your member profile could not be found.");
        error.status = 404;
        throw error;
      }

      return result;
    });

    // Remove the previous object only after the new path is committed.
    if (
      replacement.previous_avatar_path &&
      replacement.previous_avatar_path !== verifiedUpload.storagePath
    ) {
      await removeStoredAvatarQuietly(replacement.previous_avatar_path);
    }

    req.flash("success", "Avatar updated.");
    return res.redirect("/dashboard/profile");
  } catch (err) {
    // Do not immediately delete the uploaded object after a failed transaction.
    // A competing request or an ambiguous COMMIT result may already have
    // attached this object to the member profile. Orphaned uploads require
    // a separate safe cleanup strategy.

    if (err.status && err.status < 500) {
      req.flash("error", err.message);
      return res.redirect("/dashboard/profile");
    }

    logger.error({ err }, "Avatar upload failed");
    return next(err);
  }
}
export async function removeAvatar(req, res, next) {
  try {
    await deleteUserAvatar(req.user.id);
    req.flash("success", "Avatar removed.");
    res.redirect("/dashboard/profile");
  } catch (err) {
    logger.error({ err }, "Avatar removal failed");
    next(err);
  }
}

export async function serveAvatar(req, res, next) {
  try {
    const isMe = req.params.userId === "me" || req.path.endsWith("/avatar/me");
    const targetId = isMe ? req.user?.id : req.params.userId;

    if (!targetId) {
      return res.status(401).type("text/plain").send("Not authenticated");
    }

    const isOwner = targetId === req.user?.id;

    const profile = isOwner
      ? await getProfileByUserId(targetId)
      : await getPublicAvatarProfileByUserId(targetId);

    if (!profile) {
      return res.status(404).type("text/plain").send("Not found");
    }

    if (!profile.avatar_path) {
      return res.status(404).type("text/plain").send("No avatar");
    }

    const url = await signAvatarPath(profile.avatar_path);

    if (!url) {
      return res.status(502).type("text/plain").send("Storage error");
    }

    res.set("Cache-Control", "private, no-store");
    return res.redirect(302, url);
  } catch (err) {
    next(err);
  }
}

export async function exportMyData(req, res, next) {
  try {
    const userId = req.user.id;

    // Fetch data
    const userData = await query(
      `SELECT email, status, created_at, last_login_at FROM users WHERE id = $1`,
      [userId],
    );

    const profileData = await query(
      `SELECT * FROM member_profiles WHERE user_id = $1`,
      [userId],
    );

    const savedItems = await query(
      `SELECT item_type, item_id, created_at FROM saved_items WHERE user_id = $1`,
      [userId],
    );

    const rsvps = await query(
      `SELECT e.title, r.status, r.created_at FROM event_rsvps r JOIN events e ON e.id = r.event_id WHERE r.user_id = $1`,
      [userId],
    );

    const user = userData.rows[0];
    const profile = profileData.rows[0];

    // Helper to format CSV values (wrap in quotes, escape quotes)
    const csvVal = (val) => {
      if (val === null || val === undefined) return '""';
      const str = String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };

    // Build the CSV rows
    let csv = "Section,Field,Value\n";

    // Account section
    csv += `${csvVal("Account")},${csvVal("Email")},${csvVal(user.email)}\n`;
    csv += `${csvVal("Account")},${csvVal("Status")},${csvVal(user.status)}\n`;
    csv += `${csvVal("Account")},${csvVal("Member Since")},${csvVal(user.created_at)}\n`;

    // Profile section
    csv += `${csvVal("Profile")},${csvVal("First Name")},${csvVal(profile.first_name)}\n`;
    csv += `${csvVal("Profile")},${csvVal("Last Name")},${csvVal(profile.last_name)}\n`;
    csv += `${csvVal("Profile")},${csvVal("Graduation Year")},${csvVal(profile.graduation_year)}\n`;
    csv += `${csvVal("Profile")},${csvVal("Profession")},${csvVal(profile.profession)}\n`;
    csv += `${csvVal("Profile")},${csvVal("Organization")},${csvVal(profile.organization)}\n`;
    csv += `${csvVal("Profile")},${csvVal("District")},${csvVal(profile.district)}\n`;
    csv += `${csvVal("Profile")},${csvVal("Country")},${csvVal(profile.country_code)}\n`;
    csv += `${csvVal("Profile")},${csvVal("Biography")},${csvVal(profile.biography)}\n`;

    // Saved items section
    csv += `\n${csvVal("Saved Items")},${csvVal("Type")},${csvVal("Item ID")},${csvVal("Date Saved")}\n`;
    if (savedItems.rows.length === 0) {
      csv += `${csvVal("Saved Items")},${csvVal("None")},,\n`;
    } else {
      savedItems.rows.forEach((item) => {
        csv += `${csvVal("Saved Item")},${csvVal(item.item_type)},${csvVal(item.item_id)},${csvVal(item.created_at)}\n`;
      });
    }

    // RSVPs section
    csv += `\n${csvVal("Event RSVPs")},${csvVal("Event")},${csvVal("Status")},${csvVal("Date")}\n`;
    if (rsvps.rows.length === 0) {
      csv += `${csvVal("RSVPs")},${csvVal("None")},,\n`;
    } else {
      rsvps.rows.forEach((rsvp) => {
        csv += `${csvVal("RSVP")},${csvVal(rsvp.title)},${csvVal(rsvp.status)},${csvVal(rsvp.created_at)}\n`;
      });
    }

    // Send as CSV
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="hosa-my-data.csv"',
    );
    res.send(csv);
  } catch (err) {
    next(err);
  }
}

export async function deleteMyAccount(req, res, next) {
  try {
    const userId = req.user.id;
    const { password } = req.body;

    // Verify password before deletion
    const user = await findUserById(userId);
    const isValid = await verifyPassword(user.password_hash, password);

    if (!isValid) {
      req.flash("error", "Incorrect password. Account not deleted.");
      return res.redirect("/dashboard/password"); // Or wherever the form is
    }

    // Because of ON DELETE CASCADE in the DB, deleting the user removes
    // their profile, saved items, RSVPs, and sessions automatically.
    await query(`DELETE FROM users WHERE id = $1`, [userId]);

    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie("hosa.sid");
      res.redirect("/?deleted=true");
    });
  } catch (err) {
    next(err);
  }
}
