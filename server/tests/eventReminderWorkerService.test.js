import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildReminderEmail,
  createEventReminderProcessor,
  escapeHtml,
  retryDate,
  safeErrorMessage,
} from "../src/services/eventReminderWorkerService.js";

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  markSent: vi.fn(),
  markUncertain: vi.fn(),
  scheduleRetry: vi.fn(),
  markFailed: vi.fn(),
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const reminder = {
  id: "reminder-123",
  email: "member@example.com",
  member_name: "Jane Member",
  event_title: "HOSA Annual Reunion",
  event_slug: "hosa-annual-reunion",
  reminder_type: "24_hour",
  starts_at: "2027-01-15T09:00:00.000Z",
  timezone: "Africa/Kampala",
  venue: "Kiganda Town Hall",
  attempt_count: 1,
};

function createProcessor(overrides = {}) {
  return createEventReminderProcessor({
    sendEmail: mocks.sendEmail,
    markSent: mocks.markSent,
    markUncertain: mocks.markUncertain,
    scheduleRetry: mocks.scheduleRetry,
    markFailed: mocks.markFailed,
    buildEmail: () => ({
      subject: "Reminder: HOSA Annual Reunion is tomorrow",
      textContent: "Your event starts tomorrow.",
      htmlContent: "<p>Your event starts tomorrow.</p>",
    }),
    appOrigin: "https://hosa.example.com",
    maxAttempts: 5,
    logger: mocks.logger,
    ...overrides,
  });
}

describe("event reminder worker service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.sendEmail.mockResolvedValue({
      messageId: "brevo-message-123",
    });
    mocks.markSent.mockResolvedValue(true);
    mocks.markUncertain.mockResolvedValue(true);
    mocks.scheduleRetry.mockResolvedValue(true);
    mocks.markFailed.mockResolvedValue(true);
  });

  it("escapes HTML special characters", () => {
    expect(escapeHtml(`<script>alert("x") & 'y'</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;) &amp; &#39;y&#39;&lt;/script&gt;",
    );
  });

  it("builds a reminder email with the event URL and details", () => {
    const email = buildReminderEmail(
      reminder,
      "https://hosa.example.com/",
    );

    expect(email.subject).toContain("HOSA Annual Reunion");
    expect(email.textContent).toContain("Jane Member");
    expect(email.textContent).toContain("Kiganda Town Hall");
    expect(email.textContent).toContain(
      "https://hosa.example.com/events/hosa-annual-reunion",
    );
    expect(email.htmlContent).toContain("Jane Member");
    expect(email.htmlContent).toContain("View event details");
  });

  it("escapes event and member content in generated HTML", () => {
    const email = buildReminderEmail(
      {
        ...reminder,
        member_name: "<img src=x onerror=alert(1)>",
        event_title: "<script>alert(1)</script>",
        venue: "<b>Unsafe venue</b>",
      },
      "https://hosa.example.com",
    );

    expect(email.htmlContent).not.toContain("<script>");
    expect(email.htmlContent).not.toContain("<img");
    expect(email.htmlContent).toContain("&lt;script&gt;");
    expect(email.htmlContent).toContain("&lt;b&gt;Unsafe venue&lt;/b&gt;");
  });

  it("uses the Kampala timezone when no timezone is supplied", () => {
    const email = buildReminderEmail(
      { ...reminder, timezone: null },
      "https://hosa.example.com",
    );

    expect(email.textContent).toContain("Date and time:");
  });

  it("calculates exponential retry delays", () => {
    const now = 1_800_000_000_000;

    expect(retryDate(1, null, now).getTime()).toBe(now + 60_000);
    expect(retryDate(2, null, now).getTime()).toBe(now + 300_000);
    expect(retryDate(3, null, now).getTime()).toBe(now + 900_000);
    expect(retryDate(4, null, now).getTime()).toBe(now + 3_600_000);
    expect(retryDate(5, null, now).getTime()).toBe(now + 10_800_000);
  });

  it("honours a longer provider Retry-After delay", () => {
    const now = 1_800_000_000_000;

    expect(retryDate(1, 120_000, now).getTime()).toBe(now + 120_000);
  });

  it("sanitizes sensitive values from error messages", () => {
    const result = safeErrorMessage(
      new Error("api-key=secret-value authorization: Bearer secret-token"),
    );

    expect(result).not.toContain("secret-value");
    expect(result).not.toContain("secret-token");
    expect(result).toContain("[REDACTED]");
  });

  it("sends an email and records successful delivery", async () => {
    const processReminder = createProcessor();

    await expect(processReminder(reminder)).resolves.toEqual({
      status: "sent",
    });

    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: reminder.email,
      }),
    );
    expect(mocks.markSent).toHaveBeenCalledWith(
      reminder.id,
      "brevo-message-123",
    );
    expect(mocks.scheduleRetry).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
    expect(mocks.logger.info).toHaveBeenCalled();
  });

  it("schedules a retry for a temporary provider failure", async () => {
    mocks.sendEmail.mockRejectedValue({
      message: "Provider temporarily unavailable",
      retryable: true,
      code: "BREVO_NETWORK_ERROR",
    });

    const processReminder = createProcessor();

    await expect(processReminder(reminder)).resolves.toEqual({
      status: "retry_scheduled",
    });

    expect(mocks.scheduleRetry).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleRetry).toHaveBeenCalledWith(
      reminder.id,
      expect.any(Date),
      expect.any(String),
    );
    expect(mocks.markSent).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
  });

  it("marks a permanent provider rejection as failed", async () => {
    mocks.sendEmail.mockRejectedValue({
      message: "Invalid sender",
      retryable: false,
      code: "BREVO_SENDER_INVALID",
      status: 400,
    });

    const processReminder = createProcessor();

    await expect(processReminder(reminder)).resolves.toEqual({
      status: "failed",
    });

    expect(mocks.markFailed).toHaveBeenCalledWith(
      reminder.id,
      expect.any(String),
    );
    expect(mocks.scheduleRetry).not.toHaveBeenCalled();
    expect(mocks.markSent).not.toHaveBeenCalled();
  });

  it("marks a retryable failure as failed after maximum attempts", async () => {
    mocks.sendEmail.mockRejectedValue({
      message: "Provider unavailable",
      retryable: true,
      code: "BREVO_NETWORK_ERROR",
    });

    const processReminder = createProcessor({
      maxAttempts: 5,
    });

    await expect(
      processReminder({ ...reminder, attempt_count: 5 }),
    ).resolves.toEqual({
      status: "failed",
    });

    expect(mocks.markFailed).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleRetry).not.toHaveBeenCalled();
  });

  it("does not resend when Brevo accepts but database confirmation throws", async () => {
    mocks.markSent.mockRejectedValue(
      new Error("PostgreSQL connection lost"),
    );

    const processReminder = createProcessor();

    await expect(processReminder(reminder)).resolves.toEqual({
      status: "delivery_unconfirmed",
      providerMessageId: "brevo-message-123",
    });

    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.markSent).toHaveBeenCalledTimes(1);
    expect(mocks.markUncertain).toHaveBeenCalledWith(
      reminder.id,
      "brevo-message-123",
      "PostgreSQL connection lost",
    );
    expect(mocks.scheduleRetry).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
    expect(mocks.logger.error).toHaveBeenCalled();
  });

  it("does not resend when delivery confirmation returns false", async () => {
    mocks.markSent.mockResolvedValue(false);

    const processReminder = createProcessor();

    await expect(processReminder(reminder)).resolves.toEqual({
      status: "delivery_unconfirmed",
      providerMessageId: "brevo-message-123",
    });

    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.markUncertain).toHaveBeenCalledWith(
      reminder.id,
      "brevo-message-123",
      "Brevo accepted the email, but the sent status update affected no row.",
    );
    expect(mocks.scheduleRetry).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
  });

  it("does not resend if persisting an uncertain delivery also fails", async () => {
    mocks.markSent.mockRejectedValue(new Error("Database unavailable"));
    mocks.markUncertain.mockRejectedValue(new Error("Database still unavailable"));

    const processReminder = createProcessor();

    await expect(processReminder(reminder)).resolves.toEqual({
      status: "delivery_unconfirmed",
      providerMessageId: "brevo-message-123",
    });

    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.markUncertain).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleRetry).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
    expect(mocks.logger.error).toHaveBeenCalledTimes(2);
  });
});