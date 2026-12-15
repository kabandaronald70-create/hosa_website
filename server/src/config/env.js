import "dotenv/config";

function required(name) {
  const v = process.env[name];
  if (!v || v.trim() === "") {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return v;
}

function optional(name, fallback) {
  const v = process.env[name];
  return v && v.trim() !== "" ? v : fallback;
}

function toInt(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;

  const n = Number.parseInt(v, 10);

  if (Number.isNaN(n)) {
    throw new Error(
      `Environment variable ${name} must be an integer, got: ${v}`,
    );
  }

  return n;
}

function boundedInt(name, fallback, min, max) {
  const value = process.env[name];

  if (value === undefined || value === "") {
    return fallback;
  }

  if (!/^\d+$/.test(value)) {
    throw new Error(`Environment variable ${name} must be a whole number.`);
  }

  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(
      `Environment variable ${name} must be between ${min} and ${max}.`,
    );
  }

  return number;
}

const NODE_ENV = optional("NODE_ENV", "development");

export const env = Object.freeze({
  NODE_ENV,
  isProd: NODE_ENV === "production",
  isDev: NODE_ENV !== "production",

  PORT: toInt("PORT", 3000),
  APP_ORIGIN: optional("APP_ORIGIN", "http://localhost:3000"),

  db: {
    host: optional("PGHOST", "localhost"),
    port: toInt("PGPORT", 5432),
    user: optional("PGUSER", "postgres"),
    password: required("PGPASSWORD"),
    database: optional("PGDATABASE", "hosa_dev"),
  },

  session: {
    secret: required("SESSION_SECRET"),
    name: optional("SESSION_NAME", "hosa.sid"),
    maxAgeMs: toInt("SESSION_MAX_AGE_MS", 1000 * 60 * 60 * 24 * 7),
  },

  csrf: {
    secret: required("CSRF_SECRET"),
    cookieName: optional("CSRF_COOKIE_NAME", "hosa.csrf"),
    headerName: optional("CSRF_HEADER_NAME", "x-csrf-token"),
    fieldName: optional("CSRF_FIELD_NAME", "_csrf"),
  },

  supabase: {
    url: required("SUPABASE_URL"),
    serviceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
    avatarBucket: optional("SUPABASE_AVATAR_BUCKET", "avatars"),
    regionalReportBucket: optional(
      "SUPABASE_REGIONAL_REPORT_BUCKET",
      "regional-reports",
    ),
    contributionProofBucket: optional(
      "SUPABASE_CONTRIBUTION_PROOF_BUCKET",
      "contribution-proofs",
    ),
    projectBucket: optional("SUPABASE_PROJECT_BUCKET", "project-files"),
    eventSubmissionBucket: optional(
      "SUPABASE_EVENT_SUBMISSION_BUCKET",
      "event-submissions",
    ),
    signedUrlTtlSeconds: boundedInt(
      "SUPABASE_SIGNED_URL_TTL_SECONDS",
      60,
      1,
      600,
    ),
  },

  brevo: {
    apiKey: optional("BREVO_API_KEY", ""),
    senderEmail: optional("BREVO_SENDER_EMAIL", ""),
    senderName: optional("BREVO_SENDER_NAME", "HOSA"),
    dailySendLimit: boundedInt("BREVO_DAILY_SEND_LIMIT", 250, 1, 300),
    batchSize: boundedInt("EVENT_REMINDER_BATCH_SIZE", 25, 1, 100),
    maxAttempts: boundedInt("EVENT_REMINDER_MAX_ATTEMPTS", 5, 1, 10),
  },

  log: {
    level: optional("LOG_LEVEL", NODE_ENV === "production" ? "info" : "debug"),
  },
});
