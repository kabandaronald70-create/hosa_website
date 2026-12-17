import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it, expect } from "vitest";

const dbModule = pathToFileURL(
  path.resolve("src/config/db.js"),
).href;

const validEnvironment = {
  NODE_ENV: "test",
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

function loadDatabaseConfig(overrides = {}) {
  const directory = mkdtempSync(
    path.join(tmpdir(), "hosa-db-config-test-"),
  );

  try {
    return spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { pool, shutdownPool } = await import(${JSON.stringify(dbModule)}); console.log(JSON.stringify({ max: pool.options.max, ssl: pool.options.ssl ?? null, idleTimeoutMillis: pool.options.idleTimeoutMillis, connectionTimeoutMillis: pool.options.connectionTimeoutMillis })); await shutdownPool();`,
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
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("PostgreSQL database configuration", () => {
  it("uses one connection by default on Vercel", () => {
    const result = loadDatabaseConfig({
      NODE_ENV: "production",
      VERCEL: "1",
      PGSSL_CA: "test-root-certificate",
    });

    expect(result.status).toBe(0);

    const config = JSON.parse(result.stdout);

    expect(config.max).toBe(1);
    expect(config.ssl).toEqual({
      ca: "test-root-certificate",
      rejectUnauthorized: true,
    });
  });

  it("requires a CA certificate for Vercel production TLS", () => {
    const result = loadDatabaseConfig({
      NODE_ENV: "production",
      VERCEL: "1",
      PGSSL_CA: "",
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("PGSSL_CA is required");
  });

  it("allows an explicit Vercel pool size", () => {
    const result = loadDatabaseConfig({
      NODE_ENV: "production",
      VERCEL: "1",
      PGSSL_CA: "test-root-certificate",
      PGPOOL_MAX: "2",
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).max).toBe(2);
  });

  it("retains the standard pool size outside production Vercel", () => {
    const result = loadDatabaseConfig({
      NODE_ENV: "test",
      VERCEL: "",
    });

    expect(result.status).toBe(0);

    const config = JSON.parse(result.stdout);

    expect(config.max).toBe(10);
    expect(config.ssl).toBeNull();
  });

  it("retains the configured connection timeouts", () => {
    const result = loadDatabaseConfig({
      NODE_ENV: "test",
    });

    expect(result.status).toBe(0);

    const config = JSON.parse(result.stdout);

    expect(config.idleTimeoutMillis).toBe(30000);
    expect(config.connectionTimeoutMillis).toBe(5000);
  });
});
