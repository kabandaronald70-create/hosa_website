import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProfileByUserId: vi.fn(),
  replaceAvatarPath: vi.fn(),
  getPublicAvatarProfileByUserId: vi.fn(),
  createDirectUploadAuthorization: vi.fn(),
  verifyDirectUpload: vi.fn(),
  consumeDirectUploadAuthorization: vi.fn(),
  withTransaction: vi.fn(),
  removeStoredAvatarQuietly: vi.fn(),
  profileCompletion: vi.fn(),
  saveMemberProfile: vi.fn(),
  invalidateOtherSessions: vi.fn(),
  uploadUserAvatar: vi.fn(),
  deleteUserAvatar: vi.fn(),
  signAvatarPath: vi.fn(),
  query: vi.fn(),
  findUserById: vi.fn(),
  verifyPassword: vi.fn(),
  updateAccountCredentials: vi.fn(),
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
}));

vi.mock("../src/models/profileModel.js", () => ({
  getProfileByUserId: mocks.getProfileByUserId,
  replaceAvatarPath: mocks.replaceAvatarPath,
  getPublicAvatarProfileByUserId: mocks.getPublicAvatarProfileByUserId,
  profileCompletion: mocks.profileCompletion,
}));

vi.mock("../src/services/profileService.js", () => ({
  invalidateOtherSessions: mocks.invalidateOtherSessions,
}));

vi.mock("../src/services/profileUpdateService.js", () => ({
  saveMemberProfile: mocks.saveMemberProfile,
}));

vi.mock("../src/services/avatarService.js", () => ({
  uploadUserAvatar: mocks.uploadUserAvatar,
  deleteUserAvatar: mocks.deleteUserAvatar,
  signAvatarPath: mocks.signAvatarPath,
  removeStoredAvatarQuietly: mocks.removeStoredAvatarQuietly,
}));

vi.mock("../src/services/directUploadService.js", () => ({
  createDirectUploadAuthorization: mocks.createDirectUploadAuthorization,
  verifyDirectUpload: mocks.verifyDirectUpload,
}));

vi.mock("../src/models/directUploadAuthorizationModel.js", () => ({
  consumeDirectUploadAuthorization: mocks.consumeDirectUploadAuthorization,
}));

vi.mock("../src/config/db.js", () => ({
  query: mocks.query,
  withTransaction: mocks.withTransaction,
}));

vi.mock("../src/models/userModel.js", () => ({
  findUserById: mocks.findUserById,
}));

vi.mock("../src/services/passwordService.js", () => ({
  verifyPassword: mocks.verifyPassword,
}));

vi.mock("../src/services/accountCredentialsService.js", () => ({
  updateAccountCredentials: mocks.updateAccountCredentials,
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: {
    error: mocks.loggerError,
    warn: mocks.loggerWarn,
  },
}));

import {
  showEditProfile,
  submitEditProfile,
  showChangePassword,
  submitChangePassword,
  serveAvatar,
  createAvatarUploadAuthorization,
  uploadAvatar,
} from "../src/controllers/profileController.js";

const validBody = {
  email: "member@example.com",
  username: "member.test",
  current_password: "current-password",
  new_password: "",
  confirm_new_password: "",
};

function createMocks({ body = validBody } = {}) {
  const req = {
    user: {
      id: "member-id",
      email: "member@example.com",
    },
    sessionID: "current-session-id",
    session: {
      userId: "member-id",
    },
    body,
    flash: vi.fn(),
  };

  const res = {
    render: vi.fn(),
    redirect: vi.fn(),
    status: vi.fn(),
    json: vi.fn(),
    set: vi.fn(),
    type: vi.fn(),
    send: vi.fn(),
  };

  res.status.mockReturnValue(res);
  res.set.mockReturnValue(res);
  res.type.mockReturnValue(res);

  return {
    req,
    res,
    next: vi.fn(),
  };
}

describe("Account credentials controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getProfileByUserId.mockResolvedValue({
      account_email: "member@example.com",
      account_username: "member.test",
    });

    mocks.updateAccountCredentials.mockResolvedValue({
      ok: true,
      emailChanged: true,
      usernameChanged: false,
      passwordChanged: false,
    });

    mocks.invalidateOtherSessions.mockResolvedValue(0);
  });

  describe("showChangePassword", () => {
    it("loads the registered email and username into the credentials form", async () => {
      const { req, res, next } = createMocks();

      await showChangePassword(req, res, next);

      expect(mocks.getProfileByUserId).toHaveBeenCalledWith("member-id");

      expect(res.render).toHaveBeenCalledWith(
        "profile/password",
        expect.objectContaining({
          title: "Account Credentials — HOSA",
          values: {
            email: "member@example.com",
            username: "member.test",
          },
          fieldErrors: {},
          layout: "layouts/app",
        }),
      );

      expect(next).not.toHaveBeenCalled();
    });

    it("forwards errors when the account details cannot be loaded", async () => {
      const error = new Error("Profile lookup failed");
      mocks.getProfileByUserId.mockRejectedValue(error);

      const { req, res, next } = createMocks();

      await showChangePassword(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(res.render).not.toHaveBeenCalled();
    });
  });

  describe("submitChangePassword", () => {
    it("updates credentials, preserves the current session and redirects", async () => {
      const { req, res, next } = createMocks();

      await submitChangePassword(req, res, next);

      expect(mocks.updateAccountCredentials).toHaveBeenCalledWith(
        "member-id",
        expect.objectContaining({
          email: "member@example.com",
          username: "member.test",
          current_password: "current-password",
        }),
      );

      expect(mocks.invalidateOtherSessions).toHaveBeenCalledWith(
        "member-id",
        "current-session-id",
      );

      expect(req.session.userId).toBe("member-id");

      expect(req.flash).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("email"),
      );

      expect(res.redirect).toHaveBeenCalledWith("/dashboard/password");
      expect(next).not.toHaveBeenCalled();
    });

    it("reports how many other sessions were invalidated", async () => {
      mocks.invalidateOtherSessions.mockResolvedValue(2);

      const { req, res, next } = createMocks();

      await submitChangePassword(req, res, next);

      expect(req.flash).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("Signed out 2 other sessions"),
      );

      expect(res.redirect).toHaveBeenCalledWith("/dashboard/password");
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects invalid form submissions without updating credentials", async () => {
      const { req, res, next } = createMocks({
        body: {
          email: "not-an-email",
          username: "x",
          current_password: "",
        },
      });

      await submitChangePassword(req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.render).toHaveBeenCalledWith(
        "profile/password",
        expect.objectContaining({
          values: {
            email: "not-an-email",
            username: "x",
          },
          fieldErrors: expect.any(Object),
        }),
      );

      expect(mocks.updateAccountCredentials).not.toHaveBeenCalled();
      expect(mocks.invalidateOtherSessions).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it("does not repopulate password fields after validation errors", async () => {
      const { req, res, next } = createMocks({
        body: {
          ...validBody,
          new_password: "NewSecret123",
          confirm_new_password: "DifferentSecret123",
        },
      });

      await submitChangePassword(req, res, next);

      const renderArgs = res.render.mock.calls[0][1];

      expect(renderArgs.values).not.toHaveProperty("current_password");
      expect(renderArgs.values).not.toHaveProperty("new_password");
      expect(renderArgs.values).not.toHaveProperty("confirm_new_password");
      expect(mocks.updateAccountCredentials).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it("shows an incorrect current-password error on the form", async () => {
      mocks.updateAccountCredentials.mockRejectedValue(
        Object.assign(new Error("Incorrect password"), {
          code: "INVALID_CURRENT_PASSWORD",
          status: 400,
        }),
      );

      const { req, res, next } = createMocks();

      await submitChangePassword(req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.render).toHaveBeenCalledWith(
        "profile/password",
        expect.objectContaining({
          fieldErrors: expect.objectContaining({
            current_password: expect.any(String),
          }),
        }),
      );

      expect(mocks.invalidateOtherSessions).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it.each([
      ["EMAIL_TAKEN", "email"],
      ["USERNAME_TAKEN", "username"],
    ])("shows a field error when %s occurs", async (code, field) => {
      mocks.updateAccountCredentials.mockRejectedValue(
        Object.assign(new Error("Already in use"), {
          code,
          status: 409,
        }),
      );

      const { req, res, next } = createMocks();

      await submitChangePassword(req, res, next);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.render).toHaveBeenCalledWith(
        "profile/password",
        expect.objectContaining({
          fieldErrors: expect.objectContaining({
            [field]: "Already in use",
          }),
        }),
      );

      expect(mocks.invalidateOtherSessions).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it("clears a stale session and redirects to login when the account no longer exists", async () => {
      mocks.updateAccountCredentials.mockRejectedValue(
        Object.assign(new Error("Account not found"), {
          code: "ACCOUNT_NOT_FOUND",
          status: 404,
        }),
      );

      const { req, res, next } = createMocks();

      await submitChangePassword(req, res, next);

      expect(req.session.userId).toBeNull();
      expect(req.flash).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("sign in again"),
      );
      expect(res.redirect).toHaveBeenCalledWith("/login");
      expect(next).not.toHaveBeenCalled();
    });

    it("reports successful credential updates even when other-session cleanup fails", async () => {
      const cleanupError = new Error("Session store unavailable");
      mocks.invalidateOtherSessions.mockRejectedValue(cleanupError);

      const { req, res, next } = createMocks();

      await submitChangePassword(req, res, next);

      expect(mocks.updateAccountCredentials).toHaveBeenCalled();
      expect(mocks.loggerWarn).toHaveBeenCalledWith(
        expect.objectContaining({
          err: cleanupError,
          userId: "member-id",
        }),
        expect.stringContaining("could not be invalidated"),
      );

      expect(req.flash).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("updated successfully"),
      );

      expect(res.redirect).toHaveBeenCalledWith("/dashboard/password");
      expect(next).not.toHaveBeenCalled();
    });
    it("forwards unexpected credential-update errors", async () => {
      const error = new Error("Database unavailable");
      mocks.updateAccountCredentials.mockRejectedValue(error);

      const { req, res, next } = createMocks();

      await submitChangePassword(req, res, next);

      expect(mocks.loggerError).toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(error);
      expect(res.render).not.toHaveBeenCalled();
      expect(res.redirect).not.toHaveBeenCalled();
    });
  });
});

describe("Member profile editing controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getProfileByUserId.mockResolvedValue({
      first_name: "Sarah",
      other_name: "Grace",
      last_name: "Kato",
      profession: "Statistician",
      school_record: {
        school_status: null,
        admission_year: 2010,
      },
      selected_interests: ["networking"],
    });

    mocks.saveMemberProfile.mockResolvedValue({ ok: true });
  });

  it("loads and normalizes the member profile and registration dropdown options", async () => {
    mocks.getProfileByUserId.mockResolvedValue({
      first_name: "Sarah",
      other_name: "Grace",
      last_name: "Kato",
      profession: "Statistician",
      town_city: "Kiganda",
      nationality: "Uganda",
      school_record: {
        school_status: "old_student",
        admission_year: 2010,
        completion_year: 2015,
        last_class_attended: "S6",
        school_house: "Nyerere",
        examination_level: "UACE",
        examination_year: 2015,
        examination_index_number: "U1234/001",
        former_teacher: "Jane Teacher",
      },
      selected_interests: ["networking", "mentorship"],
    });

    const { req, res, next } = createMocks();

    await showEditProfile(req, res, next);

    expect(mocks.getProfileByUserId).toHaveBeenCalledWith("member-id");

    const [view, options] = res.render.mock.calls[0];

    expect(view).toBe("profile/edit");

    expect(options.values).toMatchObject({
      first_name: "Sarah",
      other_name: "Grace",
      last_name: "Kato",
      school_status: "old_student",
      admission_year: 2010,
      completion_year: 2015,
      last_class_attended: "S6",
      school_house: "Nyerere",
      examination_level: "UACE",
      examination_year: 2015,
      examination_index_number: "U1234/001",
      former_teacher: "Jane Teacher",
      interests: ["networking", "mentorship"],
      town_city: "Other",
      town_city_other: "Kiganda",
      nationality: "Uganda",
    });

    expect(options.values.school_record.school_status).toBe("old_student");
    expect(options.eastAfricanCountries.length).toBeGreaterThan(0);
    expect(options.ugandaDistricts.length).toBeGreaterThan(0);
    expect(options.ugandaCities.length).toBeGreaterThan(0);
    expect(options.nationalityOptions.length).toBeGreaterThan(0);
    expect(options.layout).toBe("layouts/app");
    expect(next).not.toHaveBeenCalled();
  });

  it("restores custom town and nationality values through their Other fields", async () => {
    mocks.getProfileByUserId.mockResolvedValue({
      town_city: "My Custom Town",
      nationality: "My Custom Nationality",
      school_record: {},
      selected_interests: [],
    });

    const { req, res, next } = createMocks();

    await showEditProfile(req, res, next);

    const options = res.render.mock.calls[0][1];

    expect(options.values).toMatchObject({
      town_city: "Other",
      town_city_other: "My Custom Town",
      nationality: "Other",
      nationality_other: "My Custom Nationality",
      interests: [],
    });

    expect(next).not.toHaveBeenCalled();
  });

  it("re-renders invalid submissions with submitted values and field errors", async () => {
    const submittedBody = {
      first_name: "",
      last_name: "Kato",
      profession: "Statistician",
      school_status: "old_student",
      completion_year: "2015",
      town_city: "Other",
      town_city_other: "Kiganda",
      nationality: "Other",
      nationality_other: "Ugandan",
      interests: ["networking", "mentorship"],
    };

    const { req, res, next } = createMocks({
      body: submittedBody,
    });

    await submitEditProfile(req, res, next);

    expect(mocks.getProfileByUserId).toHaveBeenCalledWith("member-id");
    expect(res.status).toHaveBeenCalledWith(400);

    const [view, options] = res.render.mock.calls[0];

    expect(view).toBe("profile/edit");
    expect(options.values).toMatchObject(submittedBody);
    expect(options.values.__from_form).toBe(true);
    expect(options.values.school_status).toBe("old_student");
    expect(options.values.completion_year).toBe("2015");
    expect(options.values.town_city_other).toBe("Kiganda");
    expect(options.values.nationality_other).toBe("Ugandan");
    expect(options.values.interests).toEqual(["networking", "mentorship"]);
    expect(options.fieldErrors).toHaveProperty("first_name");
    expect(options.ugandaDistricts.length).toBeGreaterThan(0);

    expect(mocks.saveMemberProfile).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("saves valid profile data and redirects to the dashboard", async () => {
    const submittedBody = {
      first_name: "Sarah",
      other_name: "Grace",
      last_name: "Kato",
      profession: "Statistician",
    };

    const { req, res, next } = createMocks({
      body: submittedBody,
    });

    await submitEditProfile(req, res, next);

    expect(mocks.saveMemberProfile).toHaveBeenCalledWith(
      "member-id",
      expect.objectContaining({
        first_name: "Sarah",
        other_name: "Grace",
        last_name: "Kato",
        profession: "Statistician",
      }),
    );

    expect(req.flash).toHaveBeenCalledWith(
      "success",
      expect.stringContaining("updated successfully"),
    );
    expect(res.redirect).toHaveBeenCalledWith("/dashboard");
    expect(next).not.toHaveBeenCalled();
  });

  it("logs and forwards unexpected profile update errors", async () => {
    const error = new Error("Database unavailable");
    mocks.saveMemberProfile.mockRejectedValue(error);

    const { req, res, next } = createMocks({
      body: {
        first_name: "Sarah",
        last_name: "Kato",
      },
    });

    await submitEditProfile(req, res, next);

    expect(mocks.loggerError).toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(error);
    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe("Avatar controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getProfileByUserId.mockResolvedValue({
      user_id: "member-id",
      avatar_path: "member-id/avatar.webp",
    });

    mocks.getPublicAvatarProfileByUserId.mockResolvedValue({
      user_id: "other-member-id",
      avatar_path: "other-member-id/avatar.webp",
    });

    mocks.signAvatarPath.mockResolvedValue(
      "https://storage.example.com/signed-avatar",
    );

    mocks.createDirectUploadAuthorization.mockResolvedValue({
      nonce: "upload-nonce",
      signedUrl: "https://storage.example.com/signed-upload",
      expiresIn: 600,
    });

    mocks.verifyDirectUpload.mockResolvedValue({
      nonce: "upload-nonce",
      userId: "member-id",
      featureKey: "avatar",
      bucketId: "avatars",
      storagePath: "member-id/new-avatar.webp",
      resourceType: "profile",
      resourceId: "member-id",
      context: {},
    });

    mocks.consumeDirectUploadAuthorization.mockResolvedValue(true);

    mocks.replaceAvatarPath.mockResolvedValue({
      user_id: "member-id",
      avatar_path: "member-id/new-avatar.webp",
      previous_avatar_path: "member-id/old-avatar.webp",
    });

    mocks.removeStoredAvatarQuietly.mockResolvedValue(undefined);

    mocks.withTransaction.mockImplementation(async (callback) =>
      callback({ query: vi.fn() }),
    );
  });

  it("creates an avatar upload authorization for the authenticated member", async () => {
    const { req, res, next } = createMocks({
      body: {
        originalName: "portrait.webp",
        fileSizeBytes: 120000,
        mimeType: "image/webp",
      },
    });

    await createAvatarUploadAuthorization(req, res, next);

    expect(mocks.createDirectUploadAuthorization).toHaveBeenCalledWith({
      userId: "member-id",
      featureKey: "avatar",
      originalName: "portrait.webp",
      fileSizeBytes: 120000,
      mimeType: "image/webp",
      resourceType: "profile",
      resourceId: "member-id",
      context: {},
    });

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({
      ok: true,
      nonce: "upload-nonce",
      signedUrl: "https://storage.example.com/signed-upload",
      expiresIn: 600,
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("returns client errors when avatar authorization creation fails", async () => {
    const error = new Error("Avatar exceeds the permitted file size.");
    error.status = 413;

    mocks.createDirectUploadAuthorization.mockRejectedValue(error);

    const { req, res, next } = createMocks();

    await createAvatarUploadAuthorization(req, res, next);

    expect(res.status).toHaveBeenCalledWith(413);
    expect(res.json).toHaveBeenCalledWith({
      ok: false,
      message: error.message,
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("forwards unexpected avatar authorization errors", async () => {
    const error = new Error("Authorization database unavailable");

    mocks.createDirectUploadAuthorization.mockRejectedValue(error);

    const { req, res, next } = createMocks();

    await createAvatarUploadAuthorization(req, res, next);

    expect(mocks.loggerError).toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(error);
    expect(res.json).not.toHaveBeenCalled();
  });

  it("rejects avatar submission when the upload nonce is missing", async () => {
    const { req, res, next } = createMocks({
      body: { nonce: "   " },
    });

    await uploadAvatar(req, res, next);

    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "Your upload authorization is missing. Please try again.",
    );
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/profile");
    expect(mocks.verifyDirectUpload).not.toHaveBeenCalled();
    expect(mocks.withTransaction).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("uses the private profile lookup for the member's own avatar", async () => {
    const { req, res, next } = createMocks();

    req.params = { userId: "me" };
    req.path = "/dashboard/avatar/me";

    await serveAvatar(req, res, next);

    expect(mocks.getProfileByUserId).toHaveBeenCalledWith("member-id");
    expect(mocks.getPublicAvatarProfileByUserId).not.toHaveBeenCalled();

    expect(mocks.signAvatarPath).toHaveBeenCalledWith("member-id/avatar.webp");

    expect(res.set).toHaveBeenCalledWith("Cache-Control", "private, no-store");

    expect(res.redirect).toHaveBeenCalledWith(
      302,
      "https://storage.example.com/signed-avatar",
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("uses the public eligibility lookup for another member's avatar", async () => {
    const { req, res, next } = createMocks();

    req.user = { id: "viewer-id" };
    req.params = { userId: "other-member-id" };
    req.path = "/dashboard/avatar/other-member-id";

    await serveAvatar(req, res, next);

    expect(mocks.getPublicAvatarProfileByUserId).toHaveBeenCalledWith(
      "other-member-id",
    );

    expect(mocks.getProfileByUserId).not.toHaveBeenCalled();

    expect(res.set).toHaveBeenCalledWith("Cache-Control", "private, no-store");

    expect(res.redirect).toHaveBeenCalledWith(
      302,
      "https://storage.example.com/signed-avatar",
    );

    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when the requested public profile is unavailable", async () => {
    mocks.getPublicAvatarProfileByUserId.mockResolvedValue(null);

    const { req, res, next } = createMocks();

    req.user = { id: "viewer-id" };
    req.params = { userId: "private-member-id" };
    req.path = "/dashboard/avatar/private-member-id";

    await serveAvatar(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.type).toHaveBeenCalledWith("text/plain");
    expect(res.send).toHaveBeenCalledWith("Not found");

    expect(mocks.signAvatarPath).not.toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when an eligible profile has no avatar", async () => {
    mocks.getPublicAvatarProfileByUserId.mockResolvedValue({
      user_id: "other-member-id",
      avatar_path: null,
    });

    const { req, res, next } = createMocks();

    req.user = { id: "viewer-id" };
    req.params = { userId: "other-member-id" };
    req.path = "/dashboard/avatar/other-member-id";

    await serveAvatar(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith("No avatar");

    expect(mocks.signAvatarPath).not.toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 502 when the storage URL cannot be generated", async () => {
    mocks.signAvatarPath.mockResolvedValue(null);

    const { req, res, next } = createMocks();

    req.params = { userId: "me" };
    req.path = "/dashboard/avatar/me";

    await serveAvatar(req, res, next);

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.send).toHaveBeenCalledWith("Storage error");

    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("verifies and replaces an avatar inside one transaction", async () => {
    const client = { query: vi.fn() };

    mocks.withTransaction.mockImplementation(async (callback) =>
      callback(client),
    );

    const { req, res, next } = createMocks({
      body: { nonce: "  upload-nonce  " },
    });

    await uploadAvatar(req, res, next);

    expect(mocks.verifyDirectUpload).toHaveBeenCalledWith({
      nonce: "upload-nonce",
      userId: "member-id",
      featureKey: "avatar",
      resourceType: "profile",
      resourceId: "member-id",
      context: {},
    });

    expect(mocks.withTransaction).toHaveBeenCalledTimes(1);

    expect(mocks.consumeDirectUploadAuthorization).toHaveBeenCalledWith(
      client,
      {
        nonce: "upload-nonce",
        userId: "member-id",
        featureKey: "avatar",
        bucketId: "avatars",
        storagePath: "member-id/new-avatar.webp",
        resourceType: "profile",
        resourceId: "member-id",
      },
    );

    expect(mocks.replaceAvatarPath).toHaveBeenCalledWith(
      "member-id",
      "member-id/new-avatar.webp",
      { client },
    );

    expect(mocks.removeStoredAvatarQuietly).toHaveBeenCalledWith(
      "member-id/old-avatar.webp",
    );

    expect(req.flash).toHaveBeenCalledWith("success", "Avatar updated.");
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/profile");
    expect(next).not.toHaveBeenCalled();
  });

  it("does not delete an upload when another request has consumed its authorization", async () => {
    mocks.consumeDirectUploadAuthorization.mockResolvedValue(false);

    const { req, res, next } = createMocks({
      body: { nonce: "upload-nonce" },
    });

    await uploadAvatar(req, res, next);

    expect(mocks.replaceAvatarPath).not.toHaveBeenCalled();
    expect(mocks.removeStoredAvatarQuietly).not.toHaveBeenCalled();
    expect(req.flash).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("expired or has already been used"),
    );
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/profile");
    expect(next).not.toHaveBeenCalled();
  });

  it("does not immediately delete the upload when the member profile cannot be replaced", async () => {
    mocks.replaceAvatarPath.mockResolvedValue(null);

    const { req, res, next } = createMocks({
      body: { nonce: "upload-nonce" },
    });

    await uploadAvatar(req, res, next);

    expect(mocks.removeStoredAvatarQuietly).not.toHaveBeenCalled();
    expect(req.flash).toHaveBeenCalledWith(
      "error",
      "Your member profile could not be found.",
    );
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/profile");
    expect(next).not.toHaveBeenCalled();
  });

  it("does not immediately delete the upload when the database transaction fails", async () => {
    const error = new Error("Database transaction failed");

    mocks.withTransaction.mockRejectedValue(error);

    const { req, res, next } = createMocks({
      body: { nonce: "upload-nonce" },
    });

    await uploadAvatar(req, res, next);

    expect(mocks.removeStoredAvatarQuietly).not.toHaveBeenCalled();
    expect(mocks.loggerError).toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(error);
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("does not remove the previous avatar when the replacement has no previous path", async () => {
    mocks.replaceAvatarPath.mockResolvedValue({
      user_id: "member-id",
      avatar_path: "member-id/new-avatar.webp",
      previous_avatar_path: null,
    });

    const { req, res, next } = createMocks({
      body: { nonce: "upload-nonce" },
    });

    await uploadAvatar(req, res, next);

    expect(mocks.removeStoredAvatarQuietly).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith("/dashboard/profile");
    expect(next).not.toHaveBeenCalled();
  });

  it("forwards unexpected avatar lookup errors", async () => {
    const error = new Error("Avatar lookup failed");

    mocks.getProfileByUserId.mockRejectedValue(error);

    const { req, res, next } = createMocks();

    req.params = { userId: "me" };
    req.path = "/dashboard/avatar/me";

    await serveAvatar(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.redirect).not.toHaveBeenCalled();
  });
});
