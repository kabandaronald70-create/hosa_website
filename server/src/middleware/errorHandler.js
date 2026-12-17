import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";

export function errorHandler(err, req, res, next) {
  // Translate multer errors into user-facing messages.
  if (err && err.code === "LIMIT_FILE_SIZE") {
    err.status = 413;
    err.message = "Uploaded file exceeds the allowed size limit.";
  } else if (err && err.code === "LIMIT_UNEXPECTED_FILE") {
    err.status = 400;
    err.message = "Unexpected file field.";
  } else if (
    err &&
    [
      "LIMIT_FILE_COUNT",
      "LIMIT_FIELD_COUNT",
      "LIMIT_PART_COUNT",
      "LIMIT_FIELD_KEY",
      "LIMIT_FIELD_VALUE",
    ].includes(err.code)
  ) {
    err.status = 400;
    err.message = "Too many form fields or uploaded files.";
  }

  // Accept only valid HTTP client and server error status codes.
  const candidateStatus = err.status ?? err.statusCode;
  const status =
    Number.isInteger(candidateStatus) &&
    candidateStatus >= 400 &&
    candidateStatus <= 599
      ? candidateStatus
      : 500;

  const isServerError = status >= 500;

  if (isServerError) {
    // req.path excludes query parameters, which may contain sensitive data.
    logger.error({ err, url: req.path }, "Unhandled error");
  }

  // JSON response for API routes
  if (
    req.path.startsWith("/api/") ||
    req.accepts(["html", "json"]) === "json"
  ) {
    const payload = {
      error: isServerError
        ? "Internal Server Error"
        : err.message || "Request failed",
    };
    if (env.isDev && isServerError) {
      payload.stack = err.stack;
    }
    return res.status(status).json(payload);
  }

  // HTML response for browser routes
  // Render the styled error page and expose details only in development.
  return res.status(status).render("public/500", {
    title: status >= 500 ? "Something went wrong" : "Request failed",
    layout: "layouts/public",
    statusCode: status,
    errorMessage: env.isDev ? err.message : null,
  });
}