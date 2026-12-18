import pg from "pg";
import { readFileSync } from "node:fs";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";
import { withTransactionOnClient } from "./transaction.js";

const { Pool } = pg;

const poolConfig = {
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.database,
};

if (env.isProd && env.isVercel) {
  if (!env.db.sslCa) {
    throw new Error(
      "PGSSL_CA is required for verified PostgreSQL TLS on Vercel.",
    );
  }

  poolConfig.ssl = {
    ca: env.db.sslCa,
    rejectUnauthorized: true,
  };
} else if (env.isProd) {
  poolConfig.ssl = {
    ca: readFileSync("/etc/secrets/prod-ca-2021.crt", "utf8"),
    rejectUnauthorized: true,
  };
}

export const pool = new Pool({
  ...poolConfig,
  max: env.db.poolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on("error", (err) => {
  logger.error({ err }, "Unexpected error on idle Postgres client");
});

export { withTransactionOnClient };

export function query(text, params) {
  return pool.query(text, params);
}

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function ping() {
  const { rows } = await pool.query("SELECT 1 AS ok");
  return rows[0]?.ok === 1;
}

export async function shutdownPool() {
  await pool.end();
}
