import { describe, it, expect } from "vitest";
import { Writable } from "node:stream";
import express from "express";
import pino from "pino";
import { createRequestLogger } from "../src/middleware/requestLogger.js";
import request from "supertest";

describe("Request logger security", () => {
  it("does not expose query strings or query values in completed HTTP request logs", async () => {
    const chunks = [];

    const destination = new Writable({
      write(chunk, encoding, callback) {
        chunks.push(chunk.toString());
        callback();
      },
    });

    const testLogger = pino({ level: "info" }, destination);

    const app = express();

    app.use(createRequestLogger(testLogger));

    app.get("/directory", (req, res) => {
      res.send("OK");
    });

    await request(app)
      .get("/directory?search=PRIVATE_EMAIL@example.com")
      .expect(200);

    await new Promise((resolve) => setImmediate(resolve));

    const output = chunks.join("");

    expect(output).toContain("GET /directory -> 200");
    expect(output).not.toContain("PRIVATE_EMAIL@example.com");
    expect(output).not.toContain("?search=");

    await new Promise((resolve) => destination.end(resolve));
  });
});
