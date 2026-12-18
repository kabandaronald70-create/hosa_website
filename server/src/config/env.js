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
  return v && v.trim() !== "" ? v.trim() : fallback;
}

function requiredSecret(name) {
  const value = required(name);

  if (value.length < 32) {
    throw new Error(
      `Environment variable ${name} must contain at least 32 characters.`,
    );
  }

  return value;
}

function validatedOrigin(name, fallback) {
  const value = optional(name, fallback);
  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error(`Environment variable ${name} must be a valid URL origin.`);
  }

  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      `Environment variable ${name} must be an HTTP or HTTPS origin without credentials, path, query, or fragment.`,
    );
  }

  return url.origin;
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
const isVercel = process.env.VERCEL === "1";

const isVercelProduction =
  isVercel && process.env.VERCEL_ENV === "production";

const vercelPreviewOrigin =
  isVercel &&
  process.env.VERCEL_ENV === "preview" &&
  process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : "http://localhost:3000";

if (isVercelProduction) {
  required("APP_ORIGIN");
}

if (!["development", "test", "production"].includes(NODE_ENV)) {
  throw new Error(
    'Environment variable NODE_ENV must be development, test, or production.',
  );
}

export const env = Object.freeze({
  NODE_ENV,
  isProd: NODE_ENV === "production",
  isDev: NODE_ENV !== "production",

  isVercel,
  PORT: boundedInt("PORT", 3000, 1, 65535),
  APP_ORIGIN: validatedOrigin("APP_ORIGIN", vercelPreviewOrigin),

  db: {
    host: optional("PGHOST", "localhost"),
    port: boundedInt("PGPORT", 5432, 1, 65535),
    user: optional("PGUSER", "postgres"),
    password: required("PGPASSWORD"),
    database: optional("PGDATABASE", "hosa_dev"),
    poolMax: boundedInt("PGPOOL_MAX", isVercel ? 1 : 10, 1, 10),
    sslCa: optional("PGSSL_CA", ""),
  },

  session: {
    secret: requiredSecret("SESSION_SECRET"),
    name: optional("SESSION_NAME", "hosa.sid"),
    maxAgeMs: boundedInt(
      "SESSION_MAX_AGE_MS",
      1000 * 60 * 60 * 24 * 7,
      1,
      1000 * 60 * 60 * 24 * 365,
    ),
  },

  csrf: {
    secret: requiredSecret("CSRF_SECRET"),
    cookieName: optional("CSRF_COOKIE_NAME", "hosa.csrf"),
    headerName: optional("CSRF_HEADER_NAME", "x-csrf-token"),
    fieldName: optional("CSRF_FIELD_NAME", "_csrf"),
  },

  supabase: {
    url: required("SUPABASE_URL"),
    serviceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
    avatarBucket: optional("SUPABASE_AVATAR_BUCKET", "avatars"),
    businessLogoBucket: optional(
      "SUPABASE_BUSINESS_LOGO_BUCKET",
      "business-logos",
    ),
    regionalReportBucket: optional(
      "SUPABASE_REGIONAL_REPORT_BUCKET",
      "regional-reports",
    ),
    contributionProofBucket: optional(
      "SUPABASE_CONTRIBUTION_PROOF_BUCKET",
      "contribution-proofs",
    ),
    projectBucket: optional("SUPABASE_PROJECT_BUCKET", "project-files"),
    documentBucket: optional("SUPABASE_DOCUMENT_BUCKET", "hosa-documents"),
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
