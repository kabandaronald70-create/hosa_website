import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createMember: vi.fn(),
  findUserByEmail: vi.fn(),
  findUserByUsername: vi.fn(),
  findUserByIdentifier: vi.fn(),
  getRolesForUser: vi.fn(),
  getProfileForUser: vi.fn(),
  touchLastLogin: vi.fn(),
  hashPassword: vi.fn(),
  verifyPassword: vi.fn(),
  getDummyHash: vi.fn(),
}));

vi.mock("../src/models/userModel.js", () => ({
  createMember: mocks.createMember,
  findUserByEmail: mocks.findUserByEmail,
  findUserByUsername: mocks.findUserByUsername,
  findUserByIdentifier: mocks.findUserByIdentifier,
  getRolesForUser: mocks.getRolesForUser,
  getProfileForUser: mocks.getProfileForUser,
  touchLastLogin: mocks.touchLastLogin,
}));

vi.mock("../src/services/passwordService.js", () => ({
  hashPassword: mocks.hashPassword,
  verifyPassword: mocks.verifyPassword,
  getDummyHash: mocks.getDummyHash,
}));

import { loginUser } from "../src/services/authService.js";

const activeUser = {
  id: "member-123",
  email: "member@example.com",
  username: "member.test",
  password_hash: "argon-hash",
  status: "active",
  membership_approved_at: new Date(),
};

describe("Authentication Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.findUserByIdentifier.mockResolvedValue(activeUser);
    mocks.verifyPassword.mockResolvedValue(true);
    mocks.getRolesForUser.mockResolvedValue(["member"]);
    mocks.touchLastLogin.mockResolvedValue(undefined);
    mocks.getDummyHash.mockResolvedValue("dummy-argon-hash");
  });

  it("authenticates an active account", async () => {
    const result = await loginUser({
      identifier: "member@example.com",
      password: "correct-password",
    });

    expect(result.user).toEqual(activeUser);
    expect(result.roles).toEqual(["member"]);
    expect(mocks.findUserByIdentifier).toHaveBeenCalledWith(
      "member@example.com",
    );
    expect(mocks.verifyPassword).toHaveBeenCalledWith(
      "argon-hash",
      "correct-password",
    );
    expect(mocks.touchLastLogin).toHaveBeenCalledWith(activeUser.id);
    expect(mocks.getRolesForUser).toHaveBeenCalledWith(activeUser.id);
  });

  it("trims whitespace from the login identifier", async () => {
    await loginUser({
      identifier: "  member.test  ",
      password: "correct-password",
    });

    expect(mocks.findUserByIdentifier).toHaveBeenCalledWith("member.test");
  });

  it("allows pending-approval accounts to log in", async () => {
    const pendingUser = {
      ...activeUser,
      status: "pending_approval",
      membership_approved_at: null,
    };

    mocks.findUserByIdentifier.mockResolvedValue(pendingUser);

    const result = await loginUser({
      identifier: "member.test",
      password: "correct-password",
    });

    expect(result.user.status).toBe("pending_approval");
    expect(mocks.touchLastLogin).toHaveBeenCalledWith(pendingUser.id);
  });

  it("allows legacy pending-verification accounts to log in", async () => {
    const legacyUser = {
      ...activeUser,
      status: "pending_verification",
      membership_approved_at: null,
    };

    mocks.findUserByIdentifier.mockResolvedValue(legacyUser);

    const result = await loginUser({
      identifier: "member.test",
      password: "correct-password",
    });

    expect(result.user.status).toBe("pending_verification");
  });

  it.each(["suspended", "deactivated"])(
    "rejects a %s account",
    async (status) => {
      mocks.findUserByIdentifier.mockResolvedValue({
        ...activeUser,
        status,
      });

      await expect(
        loginUser({
          identifier: "member.test",
          password: "correct-password",
        }),
      ).rejects.toMatchObject({
        code: "ACCOUNT_INACTIVE",
        status: 403,
      });

      expect(mocks.touchLastLogin).not.toHaveBeenCalled();
      expect(mocks.getRolesForUser).not.toHaveBeenCalled();
    },
  );

  it("rejects an incorrect password", async () => {
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(
      loginUser({
        identifier: "member.test",
        password: "wrong-password",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
      status: 401,
    });

    expect(mocks.touchLastLogin).not.toHaveBeenCalled();
  });

  it("uses a dummy hash when the account does not exist", async () => {
    mocks.findUserByIdentifier.mockResolvedValue(null);
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(
      loginUser({
        identifier: "unknown@example.com",
        password: "some-password",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    });

    expect(mocks.getDummyHash).toHaveBeenCalledOnce();
    expect(mocks.verifyPassword).toHaveBeenCalledWith(
      "dummy-argon-hash",
      "some-password",
    );
    expect(mocks.touchLastLogin).not.toHaveBeenCalled();
  });

  it("rejects an empty identifier", async () => {
    await expect(
      loginUser({ identifier: " ", password: "some-password" }),
    ).rejects.toMatchObject({ code: "INCOMPLETE_LOGIN" });

    expect(mocks.findUserByIdentifier).not.toHaveBeenCalled();
  });

  it("rejects a missing password", async () => {
    await expect(
      loginUser({ identifier: "member.test", password: "" }),
    ).rejects.toMatchObject({ code: "INCOMPLETE_LOGIN" });

    expect(mocks.findUserByIdentifier).not.toHaveBeenCalled();
  });
});
