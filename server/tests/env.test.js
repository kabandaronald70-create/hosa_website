import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const envModule = pathToFileURL(
  path.resolve("src/config/env.js"),
).href;

const validEnvironment = {
  NODE_ENV: "test",
  PORT: "3000",
  APP_ORIGIN: "http://localhost:3000",
  PGHOST: "localhost",
  PGPORT: "5432",
  PGUSER: "postgres",
  PGPASSWORD: "test-database-password",
  PGDATABASE: "hosa_test",
  SESSION_SECRET: "a".repeat(64),
  CSRF_SECRET: "b".repeat(64),
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
};

function loadEnvironment(overrides = {}) {
  const directory = mkdtempSync(
    path.join(tmpdir(), "hosa-env-test-"),
  );

  try {
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { env } = await import(${JSON.stringify(envModule)}); console.log(JSON.stringify({ isVercel: env.isVercel, appOrigin: env.APP_ORIGIN, poolMax: env.db.poolMax, sslCa: env.db.sslCa, csrfHeaderName: env.csrf.headerName, csrfFieldName: env.csrf.fieldName }));`,
      ],
      {
        cwd: directory,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          ...validEnvironment,
          ...overrides,
        },
      },
    );

    return result;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("environment configuration", () => {
  it("loads valid configuration", () => {
    const result = loadEnvironment();

    expect(result.status).toBe(0);
  });

  it("trims whitespace from optional CSRF configuration values", () => {
    const result = loadEnvironment({
      CSRF_HEADER_NAME: "  x-csrf-token  ",
      CSRF_FIELD_NAME: "  _csrf  ",
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      csrfHeaderName: "x-csrf-token",
      csrfFieldName: "_csrf",
    });
  });
  it.each(["staging", "Production", "prod"])(
    "rejects invalid NODE_ENV: %s",
    (value) => {
      const result = loadEnvironment({ NODE_ENV: value });

      expect(result.status).not.toBe(0);
    },
  );

  it.each(["3000abc", "3000.5", "-1", "0", "65536"])(
    "rejects invalid PORT: %s",
    (value) => {
      const result = loadEnvironment({ PORT: value });

      expect(result.status).not.toBe(0);
    },
  );

  it.each(["5432abc", "5432.5", "-1", "0", "65536"])(
    "rejects invalid PGPORT: %s",
    (value) => {
      const result = loadEnvironment({ PGPORT: value });

      expect(result.status).not.toBe(0);
    },
  );

  it.each(["1000abc", "1000.5", "-1", "0"])(
    "rejects invalid session lifetime: %s",
    (value) => {
      const result = loadEnvironment({
        SESSION_MAX_AGE_MS: value,
      });

      expect(result.status).not.toBe(0);
    },
  );

  it.each([
    "not-a-url",
    "ftp://example.com",
    "https://",
    "https://user:password@example.com",
  ])("rejects invalid APP_ORIGIN: %s", (value) => {
    const result = loadEnvironment({ APP_ORIGIN: value });

    expect(result.status).not.toBe(0);
  });

  it.each(["short", "1234567890123456789012345678901"])(
    "rejects weak SESSION_SECRET",
    (value) => {
      const result = loadEnvironment({ SESSION_SECRET: value });

      expect(result.status).not.toBe(0);
    },
  );

  it.each(["short", "1234567890123456789012345678901"])(
    "rejects weak CSRF_SECRET",
    (value) => {
      const result = loadEnvironment({ CSRF_SECRET: value });

      expect(result.status).not.toBe(0);
    },
  );

  it("uses the deployment URL as the origin for Vercel Preview", () => {
    const result = loadEnvironment({
      VERCEL: "1",
      VERCEL_ENV: "preview",
      VERCEL_URL: "hosa-kiganda-preview.vercel.app",
      APP_ORIGIN: "",
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).appOrigin).toBe(
      "https://hosa-kiganda-preview.vercel.app",
    );
  });

  it("requires an explicit APP_ORIGIN for Vercel Production", () => {
    const result = loadEnvironment({
      VERCEL: "1",
      VERCEL_ENV: "production",
      NODE_ENV: "production",
      APP_ORIGIN: "",
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(
      "Missing required environment variable: APP_ORIGIN",
    );
  });

  it("accepts an explicit APP_ORIGIN for Vercel Production", () => {
    const result = loadEnvironment({
      VERCEL: "1",
      VERCEL_ENV: "production",
      NODE_ENV: "production",
      APP_ORIGIN: "https://hosa-kiganda.vercel.app",
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).appOrigin).toBe(
      "https://hosa-kiganda.vercel.app",
    );
  });


  it("detects Vercel when VERCEL is set to 1", () => {
    const result = loadEnvironment({ VERCEL: "1" });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      isVercel: true,
      poolMax: 1,
    });
  });

  it("uses the standard pool size outside Vercel", () => {
    const result = loadEnvironment({ VERCEL: "" });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      isVercel: false,
      poolMax: 10,
    });
  });

  it("accepts an explicit PostgreSQL pool size", () => {
    const result = loadEnvironment({
      VERCEL: "1",
      PGPOOL_MAX: "2",
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).poolMax).toBe(2);
  });

  it.each(["0", "11", "-1", "2.5", "abc"])(
    "rejects invalid PGPOOL_MAX: %s",
    (value) => {
      const result = loadEnvironment({ PGPOOL_MAX: value });

      expect(result.status).not.toBe(0);
    },
  );

  it("loads the PostgreSQL CA certificate setting", () => {
    const certificate = "test-certificate-content";
    const result = loadEnvironment({
      VERCEL: "1",
      PGSSL_CA: certificate,
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).sslCa).toBe(certificate);
  });

  it("rejects a missing required database password", () => {
    const result = loadEnvironment({ PGPASSWORD: "" });

    expect(result.status).not.toBe(0);
  });
});
