import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  brevo: {
    apiKey: "test-api-key",
    senderEmail: "notifications@example.com",
    senderName: "HOSA",
  },
}));

vi.mock("../src/config/env.js", () => ({
  env: {
    brevo: mocks.brevo,
  },
}));

import {
  BrevoEmailError,
  sendBrevoEmail,
} from "../src/services/brevoEmailService.js";

describe("Brevo email service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brevo.apiKey = "test-api-key";
    mocks.brevo.senderEmail = "notifications@example.com";
    mocks.brevo.senderName = "HOSA";
  });

  it("sends a transactional email and returns the provider message ID", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      text: async () => JSON.stringify({
        messageId: "<brevo-message-id>",
      }),
    });

    vi.stubGlobal("fetch", fetchMock);

    await expect(
      sendBrevoEmail({
        to: "member@example.com",
        subject: "Upcoming HOSA event",
        htmlContent: "<p>Your event starts tomorrow.</p>",
        textContent: "Your event starts tomorrow.",
      }),
    ).resolves.toEqual({
      messageId: "<brevo-message-id>",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, options] = fetchMock.mock.calls[0];

    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(options.method).toBe("POST");
    expect(options.headers["api-key"]).toBe("test-api-key");
    expect(JSON.parse(options.body)).toMatchObject({
      sender: {
        email: "notifications@example.com",
        name: "HOSA",
      },
      to: [{ email: "member@example.com" }],
      subject: "Upcoming HOSA event",
    });
  });

  it("rejects sending when the API key is missing", async () => {
    mocks.brevo.apiKey = "";

    await expect(
      sendBrevoEmail({
        to: "member@example.com",
        subject: "Reminder",
        textContent: "Event reminder",
      }),
    ).rejects.toMatchObject({
      name: "BrevoEmailError",
      code: "BREVO_API_KEY_MISSING",
      retryable: false,
    });
  });

  it("rejects an invalid sender email before making a request", async () => {
    mocks.brevo.senderEmail = "invalid-sender";

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      sendBrevoEmail({
        to: "member@example.com",
        subject: "Reminder",
        textContent: "Event reminder",
      }),
    ).rejects.toMatchObject({
      code: "BREVO_SENDER_INVALID",
      retryable: false,
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid recipient before making a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      sendBrevoEmail({
        to: "invalid-recipient",
        subject: "Reminder",
        textContent: "Event reminder",
      }),
    ).rejects.toMatchObject({
      code: "BREVO_RECIPIENT_INVALID",
      retryable: false,
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("classifies provider rate limits as retryable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        text: async () => JSON.stringify({
          code: "rate_limit",
          message: "Too many requests",
        }),
      }),
    );

    await expect(
      sendBrevoEmail({
        to: "member@example.com",
        subject: "Reminder",
        textContent: "Event reminder",
      }),
    ).rejects.toMatchObject({
      name: "BrevoEmailError",
      status: 429,
      retryable: true,
      code: "rate_limit",
    });
  });

  it("parses numeric Retry-After headers as seconds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        headers: {
          get: vi.fn().mockReturnValue("120"),
        },
        text: async () => JSON.stringify({
          code: "rate_limit",
          message: "Too many requests",
        }),
      }),
    );

    await expect(
      sendBrevoEmail({
        to: "member@example.com",
        subject: "Reminder",
        textContent: "Event reminder",
      }),
    ).rejects.toMatchObject({
      status: 429,
      retryable: true,
      retryAfterMs: 120000,
    });
  });

  it("parses HTTP-date Retry-After headers", async () => {
    const retryDate = new Date(Date.now() + 120000).toUTCString();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        headers: {
          get: vi.fn().mockReturnValue(retryDate),
        },
        text: async () => JSON.stringify({
          code: "rate_limit",
          message: "Too many requests",
        }),
      }),
    );

    let caughtError;

    try {
      await sendBrevoEmail({
        to: "member@example.com",
        subject: "Reminder",
        textContent: "Event reminder",
      });
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(BrevoEmailError);
    expect(caughtError.retryable).toBe(true);
    expect(caughtError.retryAfterMs).toBeGreaterThan(0);
    expect(caughtError.retryAfterMs).toBeLessThanOrEqual(120000);
  });
  it("classifies provider server errors as retryable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        text: async () => "Service unavailable",
      }),
    );

    await expect(
      sendBrevoEmail({
        to: "member@example.com",
        subject: "Reminder",
        textContent: "Event reminder",
      }),
    ).rejects.toMatchObject({
      status: 503,
      retryable: true,
    });
  });

  it("classifies other provider rejections as permanent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({
          code: "invalid_parameter",
          message: "Invalid sender",
        }),
      }),
    );

    await expect(
      sendBrevoEmail({
        to: "member@example.com",
        subject: "Reminder",
        textContent: "Event reminder",
      }),
    ).rejects.toMatchObject({
      status: 400,
      retryable: false,
      code: "invalid_parameter",
    });
  });

  it("classifies network failures as retryable without exposing credentials", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("Connection failed")),
    );

    let caughtError;

    try {
      await sendBrevoEmail({
        to: "member@example.com",
        subject: "Reminder",
        textContent: "Event reminder",
      });
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(BrevoEmailError);
    expect(caughtError.retryable).toBe(true);
    expect(caughtError.code).toBe("BREVO_NETWORK_ERROR");
    expect(caughtError.message).not.toContain("test-api-key");
  });

  it("rejects a successful provider response without a message ID", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        text: async () => JSON.stringify({}),
      }),
    );

    await expect(
      sendBrevoEmail({
        to: "member@example.com",
        subject: "Reminder",
        textContent: "Event reminder",
      }),
    ).rejects.toMatchObject({
      code: "BREVO_MESSAGE_ID_MISSING",
      retryable: true,
    });
  });
});