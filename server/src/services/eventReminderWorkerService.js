const RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  15 * 60_000,
  60 * 60_000,
  3 * 60 * 60_000,
];

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

export function formatEventDate(value, timezone) {
  return new Intl.DateTimeFormat("en-UG", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: timezone || "Africa/Kampala",
  }).format(new Date(value));
}

export function buildReminderEmail(reminder, appOrigin) {
  const origin = String(appOrigin || "").replace(/\/+$/, "");
  const eventUrl = `${origin}/events/${encodeURIComponent(reminder.event_slug)}`;
  const eventTitle = String(reminder.event_title || "Upcoming HOSA event");
  const memberName = String(reminder.member_name || "HOSA member");
  const reminderLabel =
    reminder.reminder_type === "24_hour" ? "tomorrow" : "in about one hour";

  const date = formatEventDate(reminder.starts_at, reminder.timezone);
  const subject = `Reminder: ${eventTitle} is ${reminderLabel}`;

  const textContent = [
    `Hello ${memberName},`,
    "",
    `This is a reminder that "${eventTitle}" is ${reminderLabel}.`,
    `Date and time: ${date}`,
    reminder.venue ? `Venue: ${reminder.venue}` : "",
    "",
    `View event: ${eventUrl}`,
    "",
    "You are receiving this because you registered as Going.",
    "Highway Old Students' Association (HOSA)",
  ].filter(Boolean).join("\n");

  const htmlContent = `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#222">
      <h2>Upcoming HOSA event</h2>
      <p>Hello ${escapeHtml(memberName)},</p>
      <p>This is a reminder that
        <strong>${escapeHtml(eventTitle)}</strong>
        is ${escapeHtml(reminderLabel)}.
      </p>
      <p><strong>Date and time:</strong> ${escapeHtml(date)}</p>
      ${reminder.venue
        ? `<p><strong>Venue:</strong> ${escapeHtml(reminder.venue)}</p>`
        : ""}
      <p><a href="${escapeHtml(eventUrl)}">View event details</a></p>
      <p>You are receiving this because you registered as Going.</p>
      <p>Highway Old Students' Association (HOSA)</p>
    </div>
  `;

  return { subject, textContent, htmlContent };
}

export function retryDate(attemptCount, retryAfterMs = null, now = Date.now()) {
  const index = Math.min(
    Math.max(0, attemptCount - 1),
    RETRY_DELAYS_MS.length - 1,
  );

  const backoffMs = RETRY_DELAYS_MS[index];
  const providerDelayMs = Number(retryAfterMs);

  const delayMs =
    retryAfterMs !== null &&
    Number.isFinite(providerDelayMs) &&
    providerDelayMs >= 0
      ? Math.max(backoffMs, providerDelayMs)
      : backoffMs;

  return new Date(now + delayMs);
}

export function safeErrorMessage(error) {
  const message = String(error?.message || "Email delivery failed.");

  return message
    .replace(/api[-_ ]?key\s*[:=]\s*\S+/gi, "API key [REDACTED]")
    .replace(/authorization\s*[:=]\s*(?:bearer\s+)?\S+/gi, "authorization [REDACTED]")
    .slice(0, 500);
}

export function createEventReminderProcessor({
  sendEmail,
  markSent,
  markUncertain,
  scheduleRetry,
  markFailed,
  buildEmail,
  appOrigin,
  maxAttempts,
  logger,
}) {
  async function recordUncertainDelivery(reminder, providerMessageId, reason) {
    try {
      const recorded = await markUncertain(
        reminder.id,
        providerMessageId,
        reason,
      );

      if (!recorded) {
        logger.error(
          { reminderId: reminder.id, providerMessageId },
          "Could not persist the uncertain reminder delivery state.",
        );
      }
    } catch (error) {
      logger.error(
        {
          reminderId: reminder.id,
          providerMessageId,
          error: safeErrorMessage(error),
        },
        "Could not persist the uncertain reminder delivery state.",
      );
    }
  }

  return async function processReminder(reminder) {
    let emailResult;

    try {
      const email = buildEmail(reminder, appOrigin);
      emailResult = await sendEmail({
        to: reminder.email,
        ...email,
      });
    } catch (error) {
      const message = safeErrorMessage(error);
      const attempts = Number(reminder.attempt_count) || 1;
      const retryable = error?.retryable === true;

      if (retryable && attempts < maxAttempts) {
        await scheduleRetry(
          reminder.id,
          retryDate(attempts, error?.retryAfterMs),
          message,
        );

        logger.warn(
          {
            reminderId: reminder.id,
            attempt: attempts,
            maxAttempts,
            errorCode: error?.code || "DELIVERY_ERROR",
          },
          "Event reminder delivery will be retried.",
        );

        return { status: "retry_scheduled" };
      }

      await markFailed(reminder.id, message);

      logger.error(
        {
          reminderId: reminder.id,
          attempt: attempts,
          maxAttempts,
          errorCode: error?.code || "DELIVERY_ERROR",
          status: error?.status || null,
        },
        "Event reminder delivery failed permanently.",
      );

      return { status: "failed" };
    }

    try {
      const marked = await markSent(reminder.id, emailResult.messageId);

      if (!marked) {
        const reason = "Brevo accepted the email, but the sent status update affected no row.";

        logger.error(
          {
            reminderId: reminder.id,
            providerMessageId: emailResult.messageId,
          },
          "Brevo accepted a reminder but its delivery record was not marked sent.",
        );

        await recordUncertainDelivery(
          reminder,
          emailResult.messageId,
          reason,
        );

        return {
          status: "delivery_unconfirmed",
          providerMessageId: emailResult.messageId,
        };
      }
    } catch (error) {
      const reason = safeErrorMessage(error);

      logger.error(
        {
          reminderId: reminder.id,
          providerMessageId: emailResult.messageId,
          error: reason,
        },
        "Brevo accepted a reminder but database confirmation failed.",
      );

      await recordUncertainDelivery(
        reminder,
        emailResult.messageId,
        reason,
      );

      return {
        status: "delivery_unconfirmed",
        providerMessageId: emailResult.messageId,
      };
    }

    logger.info(
      {
        reminderId: reminder.id,
        reminderType: reminder.reminder_type,
        providerMessageId: emailResult.messageId,
      },
      "Event reminder sent.",
    );

    return { status: "sent" };
  };
}