import { withTransaction } from "../config/db.js";
import { normalizeEmail } from "../models/userModel.js";
import { hashPassword, verifyPassword } from "./passwordService.js";

function createCredentialsError(message, code, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

/**
 * Update a member's email, username and optionally password atomically.
 * The current password is required for every credentials update.
 */
export async function updateAccountCredentials(userId, data) {
  try {
    return await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT id, email, email_normalized, username, password_hash
         FROM users
         WHERE id = $1
         FOR UPDATE`,
        [userId],
      );

      const user = rows[0];

      if (!user) {
        throw createCredentialsError(
          "Your account could not be found.",
          "ACCOUNT_NOT_FOUND",
          404,
        );
      }

      const passwordIsValid = await verifyPassword(
        user.password_hash,
        data.current_password,
      );

      if (!passwordIsValid) {
        throw createCredentialsError(
          "Your current password is incorrect.",
          "INVALID_CURRENT_PASSWORD",
          400,
        );
      }

      const email = normalizeEmail(data.email);
      const username = String(data.username ?? "").trim();

      const emailChanged = email !== user.email_normalized;
      const usernameChanged =
        username.toLowerCase() !== String(user.username ?? "").toLowerCase();

      const passwordChanged = Boolean(data.new_password);

      if (!emailChanged && !usernameChanged && !passwordChanged) {
        throw createCredentialsError(
          "No account credential changes were made.",
          "NO_CREDENTIAL_CHANGES",
          400,
        );
      }

      const passwordHash = passwordChanged
        ? await hashPassword(data.new_password)
        : null;

      await client.query(
        `UPDATE users
         SET email = $2,
             email_normalized = $3,
             username = $4,
             password_hash = COALESCE($5, password_hash),
             updated_at = NOW()
         WHERE id = $1`,
        [userId, email, email, username, passwordHash],
      );

      return {
        ok: true,
        emailChanged,
        usernameChanged,
        passwordChanged,
      };
    });
  } catch (error) {
    if (
      error.code === "23505" &&
      error.constraint === "users_email_normalized_key"
    ) {
      throw createCredentialsError(
        "That email address is already in use.",
        "EMAIL_TAKEN",
        409,
      );
    }

    if (
      error.code === "23505" &&
      error.constraint === "users_username_lower_key"
    ) {
      throw createCredentialsError(
        "That username is already taken.",
        "USERNAME_TAKEN",
        409,
      );
    }

    throw error;
  }
}
