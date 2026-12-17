import { describe, it, expect } from "vitest";
import { Writable } from "node:stream";
import pino from "pino";

import { LOGGER_REDACTION } from "../src/utils/logger.js";

describe("Application logger security", () => {
  it("redacts signed URLs from response Location headers", async () => {
    expect(LOGGER_REDACTION.paths).toContain("res.headers.location");

    const chunks = [];

    const destination = new Writable({
      write(chunk, encoding, callback) {
        chunks.push(chunk.toString());
        callback();
      },
    });

    const testLogger = pino(
      {
        level: "info",
        redact: LOGGER_REDACTION,
      },
      destination,
    );

    const signedUrl =
      "https://example.supabase.co/storage/v1/object/sign/private/file?token=TEST_SECRET_TOKEN";

    testLogger.info(
      {
        res: {
          headers: {
            location: signedUrl,
          },
        },
      },
      "redaction test",
    );

    await new Promise((resolve) => destination.end(resolve));

    const output = chunks.join("");

    expect(output).toContain("[REDACTED]");
    expect(output).not.toContain("TEST_SECRET_TOKEN");
    expect(output).not.toContain("example.supabase.co");
  });
});
