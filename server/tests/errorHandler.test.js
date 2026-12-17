import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../src/config/env.js", () => ({
  env: { isDev: false },
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: {
    error: vi.fn(),
  },
}));

import { errorHandler } from "../src/middleware/errorHandler.js";
import { logger } from "../src/utils/logger.js";

function createApp(error) {
  const app = express();

  app.get("/test", (req, res, next) => {
    next(error);
  });

  app.use(errorHandler);

  return app;
}

describe("Error handler security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses HTTP 500 when an error contains an invalid status code", async () => {
    const app = createApp(
      Object.assign(new Error("Invalid status"), { status: 700 }),
    );

    const response = await request(app)
      .get("/test")
      .set("Accept", "application/json")
      .expect(500);

    expect(response.body.error).toBe("Internal Server Error");
  });

  it("uses HTTP 500 when an error contains a non-numeric status code", async () => {
    const app = createApp(
      Object.assign(new Error("Invalid status"), { status: "invalid" }),
    );

    await request(app)
      .get("/test")
      .set("Accept", "application/json")
      .expect(500);
  });

  it("returns 413 for Multer file-size errors", async () => {
    const app = createApp(
      Object.assign(new Error("Original message"), {
        code: "LIMIT_FILE_SIZE",
      }),
    );

    const response = await request(app)
      .get("/test")
      .set("Accept", "application/json")
      .expect(413);

    expect(response.body.error).toBe(
      "Uploaded file exceeds the allowed size limit.",
    );
  });

  it("returns 400 for unexpected multipart file fields", async () => {
    const app = createApp(
      Object.assign(new Error("Original message"), {
        code: "LIMIT_UNEXPECTED_FILE",
      }),
    );

    const response = await request(app)
      .get("/test")
      .set("Accept", "application/json")
      .expect(400);

    expect(response.body.error).toBe("Unexpected file field.");
  });

  it.each([
    "LIMIT_FILE_COUNT",
    "LIMIT_FIELD_COUNT",
    "LIMIT_PART_COUNT",
    "LIMIT_FIELD_KEY",
    "LIMIT_FIELD_VALUE",
  ])("returns 400 for Multer multipart limit error: %s", async (code) => {
    const app = createApp(
      Object.assign(new Error("Original message"), { code }),
    );

    const response = await request(app)
      .get("/test")
      .set("Accept", "application/json")
      .expect(400);

    expect(response.body.error).toBe(
      "Too many form fields or uploaded files.",
    );
  });

  it("does not include query parameters in server error logs", async () => {
    const app = createApp(new Error("Database failure"));

    await request(app)
      .get("/test?token=PRIVATE_TEST_TOKEN")
      .set("Accept", "application/json")
      .expect(500);

    const loggedError = JSON.stringify(logger.error.mock.calls);

    expect(loggedError).not.toContain("PRIVATE_TEST_TOKEN");
    expect(loggedError).toContain("/test");
  });
});