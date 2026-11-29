import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  registerMember: vi.fn(),
  loginUser: vi.fn(),
  registerSafeParse: vi.fn(),
  loginSafeParse: vi.fn(),
  flattenZodError: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("../src/services/authService.js", () => ({
  registerMember: mocks.registerMember,
  loginUser: mocks.loginUser,
}));

vi.mock("../src/validators/authValidators.js", () => ({
  registerSchema: { safeParse: mocks.registerSafeParse },
  loginSchema: { safeParse: mocks.loginSafeParse },
  flattenZodError: mocks.flattenZodError,
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: { error: mocks.loggerError },
}));

vi.mock("../src/config/env.js", () => ({
  env: { session: { name: "hosa.test.sid" } },
}));

vi.mock("../src/constants/registrationOptions.js", () => ({
  EAST_AFRICAN_COUNTRIES: [],
  UGANDA_DISTRICTS: [],
  UGANDA_CITIES: [],
  NATIONALITY_OPTIONS: [],
}));

import {
  submitLogin,
  submitRegister,
  logout,
} from "../src/controllers/authController.js";

function createResponse() {
  const res = {
    status: vi.fn(),
    render: vi.fn(),
    redirect: vi.fn(),
    clearCookie: vi.fn(),
  };

  res.status.mockReturnValue(res);

  return res;
}

function createRequest({
  body = {},
  query = {},
  userId = "member-123",
} = {}) {
  return {
    body,
    query,
    session: {
      userId: null,
      flash: null,
      regenerate: vi.fn((callback) => callback(null)),
      destroy: vi.fn((callback) => callback(null)),
    },
  };
}

const validLogin = {
  identifier: "member@example.com",
  password: "correct-password",
};

const approvedUser = {
  id: "member-123",
  membership_approved_at: "2026-11-01T10:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();

  mocks.loginSafeParse.mockReturnValue({
    success: true,
    data: validLogin,
  });

  mocks.registerSafeParse.mockReturnValue({
    success: true,
    data: {},
  });

  mocks.flattenZodError.mockReturnValue({
    fieldErrors: { identifier: "Required" },
  });
});

describe("Auth Controller — Login", () => {
  it("regenerates the session before assigning the user ID", async () => {
    const req = createRequest({ body: validLogin });
    const res = createResponse();
    const next = vi.fn();

    mocks.loginUser.mockResolvedValue({ user: approvedUser });

    await submitLogin(req, res, next);

    expect(req.session.regenerate).toHaveBeenCalledOnce();
    expect(req.session.userId).toBe("member-123");
    expect(res.redirect).toHaveBeenCalledWith("/dashboard");
    expect(next).not.toHaveBeenCalled();
  });

  it("redirects pending members to the approval page", async () => {
    const req = createRequest({ body: validLogin });
    const res = createResponse();

    mocks.loginUser.mockResolvedValue({
      user: { id: "pending-123", membership_approved_at: null },
    });

    await submitLogin(req, res, vi.fn());

    expect(req.session.regenerate).toHaveBeenCalledOnce();
    expect(req.session.userId).toBe("pending-123");
    expect(res.redirect).toHaveBeenCalledWith("/pending-approval");
    expect(req.session.flash.error).toMatch(/pending administrator approval/i);
  });

  it("allows a safe local return URL after login", async () => {
    const req = createRequest({
      body: { ...validLogin, next: "/directory?page=2" },
    });
    const res = createResponse();

    mocks.loginUser.mockResolvedValue({ user: approvedUser });

    await submitLogin(req, res, vi.fn());

    expect(res.redirect).toHaveBeenCalledWith("/directory?page=2");
  });

  it.each([
    "//evil.example",
    "https://evil.example",
    "///evil.example",
    "/\\evil.example",
    "/safe\\@evil.example",
    "/safe\nLocation: https://evil.example",
  ])("rejects unsafe return URL: %s", async (unsafeUrl) => {
    const req = createRequest({
      body: { ...validLogin, next: unsafeUrl },
    });
    const res = createResponse();

    mocks.loginUser.mockResolvedValue({ user: approvedUser });

    await submitLogin(req, res, vi.fn());

    expect(res.redirect).toHaveBeenCalledWith("/dashboard");
  });

  it("renders a validation error without attempting login", async () => {
    const req = createRequest({ body: { identifier: "" } });
    const res = createResponse();

    mocks.loginSafeParse.mockReturnValue({
      success: false,
      error: {},
    });

    await submitLogin(req, res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.render).toHaveBeenCalledWith(
      "auth/login",
      expect.objectContaining({
        fieldErrors: { identifier: "Required" },
      }),
    );
    expect(mocks.loginUser).not.toHaveBeenCalled();
  });

  it.each(["INVALID_CREDENTIALS", "ACCOUNT_INACTIVE"])(
    "handles %s without creating an authenticated session",
    async (code) => {
      const req = createRequest({ body: validLogin });
      const res = createResponse();
      const error = new Error("Login rejected");
      error.code = code;

      mocks.loginUser.mockRejectedValue(error);

      await submitLogin(req, res, vi.fn());

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.render).toHaveBeenCalledWith(
        "auth/login",
        expect.objectContaining({
          fieldErrors: {
            _form: "Invalid username/email or password.",
          },
        }),
      );
      expect(req.session.regenerate).not.toHaveBeenCalled();
      expect(req.session.userId).toBeNull();
    }
  );

  it("forwards unexpected login errors to error middleware", async () => {
    const req = createRequest({ body: validLogin });
    const res = createResponse();
    const next = vi.fn();
    const error = new Error("Database unavailable");

    mocks.loginUser.mockRejectedValue(error);

    await submitLogin(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(mocks.loggerError).toHaveBeenCalled();
  });

  it("forwards session regeneration failures", async () => {
    const req = createRequest({ body: validLogin });
    const res = createResponse();
    const next = vi.fn();
    const error = new Error("Session store unavailable");

    req.session.regenerate.mockImplementation((callback) =>
      callback(error),
    );

    mocks.loginUser.mockResolvedValue({ user: approvedUser });

    await submitLogin(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(req.session.userId).toBeNull();
    expect(res.redirect).not.toHaveBeenCalled();
  });
});

describe("Auth Controller — Registration", () => {
  it("regenerates the session after successful registration", async () => {
    const req = createRequest({ body: {} });
    const res = createResponse();
    const next = vi.fn();

    mocks.registerMember.mockResolvedValue({
      user: { id: "new-member-123" },
    });

    await submitRegister(req, res, next);

    expect(req.session.regenerate).toHaveBeenCalledOnce();
    expect(req.session.userId).toBe("new-member-123");
    expect(req.session.flash.success).toMatch(/submitted successfully/i);
    expect(res.redirect).toHaveBeenCalledWith("/");
    expect(next).not.toHaveBeenCalled();
  });

  it("does not authenticate the new account if session regeneration fails", async () => {
    const req = createRequest({ body: {} });
    const res = createResponse();
    const next = vi.fn();
    const error = new Error("Session store unavailable");

    req.session.regenerate.mockImplementation((callback) =>
      callback(error),
    );

    mocks.registerMember.mockResolvedValue({
      user: { id: "new-member-123" },
    });

    await submitRegister(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(req.session.userId).toBeNull();
    expect(res.redirect).not.toHaveBeenCalled();
  });
});

describe("Auth Controller — Logout", () => {
  it("destroys the session and clears the configured cookie", () => {
    const req = createRequest();
    const res = createResponse();

    logout(req, res, vi.fn());

    expect(req.session.destroy).toHaveBeenCalledOnce();
    expect(res.clearCookie).toHaveBeenCalledWith("hosa.test.sid");
    expect(res.redirect).toHaveBeenCalledWith("/");
  });

  it("forwards session destruction failures without clearing the cookie", () => {
    const req = createRequest();
    const res = createResponse();
    const next = vi.fn();
    const error = new Error("Session destruction failed");

    req.session.destroy.mockImplementation((callback) =>
      callback(error),
    );

    logout(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.clearCookie).not.toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("redirects safely when no session exists", () => {
    const req = { session: null };
    const res = createResponse();

    logout(req, res, vi.fn());

    expect(res.redirect).toHaveBeenCalledWith("/");
    expect(res.clearCookie).not.toHaveBeenCalled();
  });
});
