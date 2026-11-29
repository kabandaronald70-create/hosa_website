import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withTransaction: vi.fn(),
  clientQuery: vi.fn(),
  normalizeEmail: vi.fn((email) => String(email).trim().toLowerCase()),
  hashPassword: vi.fn(),
  verifyPassword: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  withTransaction: mocks.withTransaction,
}));

vi.mock("../src/models/userModel.js", () => ({
  normalizeEmail: mocks.normalizeEmail,
}));

vi.mock("../src/services/passwordService.js", () => ({
  hashPassword: mocks.hashPassword,
  verifyPassword: mocks.verifyPassword,
}));

import {
  updateAccountCredentials,
} from "../src/services/accountCredentialsService.js";

const existingUser = {
  id: "member-123",
  email: "old@example.com",
  email_normalized: "old@example.com",
  username: "olduser",
  password_hash: "existing-hash",
};

describe("Account credentials service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.clientQuery.mockResolvedValue({
      rowCount: 1,
      rows: [],
    });

    mocks.clientQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ ...existingUser }],
    });

    mocks.withTransaction.mockImplementation(async (callback) =>
      callback({ query: mocks.clientQuery }),
    );

    mocks.verifyPassword.mockResolvedValue(true);
    mocks.hashPassword.mockResolvedValue("new-password-hash");
  });

  it("updates email and username together after verifying the current password", async () => {
    await expect(
      updateAccountCredentials("member-123", {
        email: " NEW@EXAMPLE.COM ",
        username: "newuser",
        current_password: "current-password",
      }),
    ).resolves.toEqual({
      ok: true,
      emailChanged: true,
      usernameChanged: true,
      passwordChanged: false,
    });

    expect(mocks.withTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.verifyPassword).toHaveBeenCalledWith(
      "existing-hash",
      "current-password",
    );

    const [updateSql, updateParams] = mocks.clientQuery.mock.calls[1];

    expect(updateSql).toContain("UPDATE users");
    expect(updateParams).toEqual([
      "member-123",
      "new@example.com",
      "new@example.com",
      "newuser",
      null,
    ]);

    expect(mocks.hashPassword).not.toHaveBeenCalled();
  });

  it("updates all three credentials when a new password is supplied", async () => {
    await expect(
      updateAccountCredentials("member-123", {
        email: "new@example.com",
        username: "newuser",
        current_password: "current-password",
        new_password: "new-password-123",
      }),
    ).resolves.toEqual({
      ok: true,
      emailChanged: true,
      usernameChanged: true,
      passwordChanged: true,
    });

    expect(mocks.hashPassword).toHaveBeenCalledWith("new-password-123");

    const [updateSql, updateParams] = mocks.clientQuery.mock.calls[1];

    expect(updateSql).toContain("COALESCE($5, password_hash)");
    expect(updateParams[4]).toBe("new-password-hash");
  });

  it("rejects an incorrect current password without updating the account", async () => {
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(
      updateAccountCredentials("member-123", {
        email: "new@example.com",
        username: "newuser",
        current_password: "wrong-password",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_CURRENT_PASSWORD",
      status: 400,
    });

    expect(mocks.clientQuery).toHaveBeenCalledTimes(1);
    expect(mocks.hashPassword).not.toHaveBeenCalled();
  });

  it("rejects an account that does not exist", async () => {
    mocks.clientQuery.mockReset();
    mocks.clientQuery.mockResolvedValueOnce({
      rowCount: 0,
      rows: [],
    });

    await expect(
      updateAccountCredentials("missing-member", {
        email: "new@example.com",
        username: "newuser",
        current_password: "current-password",
      }),
    ).rejects.toMatchObject({
      code: "ACCOUNT_NOT_FOUND",
      status: 404,
    });

    expect(mocks.verifyPassword).not.toHaveBeenCalled();
  });

  it("rejects submissions that do not change any credentials", async () => {
    await expect(
      updateAccountCredentials("member-123", {
        email: "old@example.com",
        username: "olduser",
        current_password: "current-password",
      }),
    ).rejects.toMatchObject({
      code: "NO_CREDENTIAL_CHANGES",
      status: 400,
    });

    expect(mocks.clientQuery).toHaveBeenCalledTimes(1);
  });

  it("converts duplicate email database errors into a field-specific error", async () => {
    mocks.clientQuery.mockReset();
    mocks.clientQuery
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ ...existingUser }] })
      .mockRejectedValueOnce({
        code: "23505",
        constraint: "users_email_normalized_key",
      });

    await expect(
      updateAccountCredentials("member-123", {
        email: "taken@example.com",
        username: "newuser",
        current_password: "current-password",
      }),
    ).rejects.toMatchObject({
      code: "EMAIL_TAKEN",
      status: 409,
      message: "That email address is already in use.",
    });
  });

  it("converts duplicate username database errors into a field-specific error", async () => {
    mocks.clientQuery.mockReset();
    mocks.clientQuery
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ ...existingUser }] })
      .mockRejectedValueOnce({
        code: "23505",
        constraint: "users_username_lower_key",
      });

    await expect(
      updateAccountCredentials("member-123", {
        email: "new@example.com",
        username: "takenuser",
        current_password: "current-password",
      }),
    ).rejects.toMatchObject({
      code: "USERNAME_TAKEN",
      status: 409,
      message: "That username is already taken.",
    });
  });

  it("propagates unexpected database errors", async () => {
    mocks.clientQuery.mockReset();
    mocks.clientQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ ...existingUser }],
    });
    const databaseError = new Error("Database unavailable");
    mocks.clientQuery.mockRejectedValueOnce(databaseError);

    await expect(
      updateAccountCredentials("member-123", {
        email: "new@example.com",
        username: "newuser",
        current_password: "current-password",
      }),
    ).rejects.toBe(databaseError);
  });
});
