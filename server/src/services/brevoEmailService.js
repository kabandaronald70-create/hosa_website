import { env } from "../config/env.js";

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";
const REQUEST_TIMEOUT_MS = 15_000;

export class BrevoEmailError extends Error {
  constructor(message, { retryable = false, status = null, code = null, retryAfterMs = null } = {}) {
    super(message);
    this.name = "BrevoEmailError";
    this.retryable = retryable;
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

function validateConfiguration() {
  const apiKey = String(env.brevo.apiKey || "").trim();
  const senderEmail = String(env.brevo.senderEmail || "").trim();
  const senderName = String(env.brevo.senderName || "HOSA").trim();

  if (!apiKey) {
    throw new BrevoEmailError("Brevo API key is not configured.", {
      code: "BREVO_API_KEY_MISSING",
    });
  }

  if (!senderEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)) {
    throw new BrevoEmailError("A valid Brevo sender email is required.", {
      code: "BREVO_SENDER_INVALID",
    });
  }

  return {
    apiKey,
    sender: {
      email: senderEmail,
      name: senderName || "HOSA",
    },
  };
}

function parseResponseBody(body) {
  try {
    return JSON.parse(body);
  } catch {
    return {};
  }
}

export async function sendBrevoEmail({
  to,
  subject,
  htmlContent,
  textContent,
}) {
  const configuration = validateConfiguration();

  const recipient = String(to || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    throw new BrevoEmailError("A valid recipient email is required.", {
      code: "BREVO_RECIPIENT_INVALID",
    });
  }

  if (!String(subject || "").trim()) {
    throw new BrevoEmailError("An email subject is required.", {
      code: "BREVO_SUBJECT_MISSING",
    });
  }

  if (!String(htmlContent || "").trim() && !String(textContent || "").trim()) {
    throw new BrevoEmailError("Email content is required.", {
      code: "BREVO_CONTENT_MISSING",
    });
  }

  let response;

  try {
    response = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: {
        accept: "application/json",
        "api-key": configuration.apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sender: configuration.sender,
        to: [{ email: recipient }],
        subject: String(subject).trim(),
        ...(htmlContent ? { htmlContent: String(htmlContent) } : {}),
        ...(textContent ? { textContent: String(textContent) } : {}),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new BrevoEmailError("Unable to reach the Brevo email service.", {
      retryable: true,
      code: error?.name === "TimeoutError" ? "BREVO_TIMEOUT" : "BREVO_NETWORK_ERROR",
    });
  }

  const responseText = await response.text();
  const responseBody = parseResponseBody(responseText);

  if (!response.ok) {
    const message =
      responseBody.message ||
      responseBody.code ||
      `Brevo rejected the email request with HTTP ${response.status}.`;

    const retryAfterHeader = response.headers?.get?.("retry-after");
    let retryAfterMs = null;

    if (retryAfterHeader) {
      const seconds = Number(retryAfterHeader);

      if (Number.isFinite(seconds) && seconds >= 0) {
        retryAfterMs = seconds * 1000;
      } else {
        const retryDate = Date.parse(retryAfterHeader);

        if (Number.isFinite(retryDate)) {
          retryAfterMs = Math.max(0, retryDate - Date.now());
        }
      }
    }

    throw new BrevoEmailError(String(message).slice(0, 500), {
      retryable: response.status === 429 || response.status >= 500,
      status: response.status,
      code: responseBody.code || "BREVO_REQUEST_REJECTED",
      retryAfterMs: response.status === 429 ? retryAfterMs : null,
    });
  }

  if (!responseBody.messageId) {
    throw new BrevoEmailError(
      "Brevo accepted the request without returning a message ID.",
      {
        retryable: true,
        status: response.status,
        code: "BREVO_MESSAGE_ID_MISSING",
      },
    );
  }

  return {
    messageId: responseBody.messageId,
  };
}