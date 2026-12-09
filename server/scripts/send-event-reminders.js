import { env } from "../src/config/env.js";
import { pool, shutdownPool } from "../src/config/db.js";
import { logger } from "../src/utils/logger.js";
import { sendBrevoEmail } from "../src/services/brevoEmailService.js";
import {
  scheduleUpcomingReminders,
  cancelIneligibleReminders,
  claimDueReminders,
  countRecentlySentReminders,
  markReminderSent,
  markReminderUncertain,
  scheduleReminderRetry,
  markReminderFailed,
} from "../src/models/eventReminderModel.js";
import {
  buildReminderEmail,
  createEventReminderProcessor,
  safeErrorMessage,
} from "../src/services/eventReminderWorkerService.js";

const processReminder = createEventReminderProcessor({
  sendEmail: sendBrevoEmail,
  markSent: markReminderSent,
  markUncertain: markReminderUncertain,
  scheduleRetry: scheduleReminderRetry,
  markFailed: markReminderFailed,
  buildEmail: buildReminderEmail,
  appOrigin: env.APP_ORIGIN,
  maxAttempts: env.brevo.maxAttempts,
  logger,
});

async function run() {
  if (!env.brevo.apiKey || !env.brevo.senderEmail) {
    logger.warn(
      "Brevo is not configured. Reminder worker will not send emails.",
    );
    return;
  }

  const scheduled = await scheduleUpcomingReminders();
  const cancelled = await cancelIneligibleReminders();

  logger.info(
    { scheduled, cancelled },
    "Event reminder queue prepared.",
  );

  let sentThisRun = 0;
  let processedThisRun = 0;
  let unconfirmedThisRun = 0;

  while (processedThisRun < env.brevo.batchSize) {
    const sentRecently = await countRecentlySentReminders();
    const remainingDailyCapacity =
      env.brevo.dailySendLimit - sentRecently;

    if (remainingDailyCapacity <= 0) {
      logger.warn(
        {
          dailyLimit: env.brevo.dailySendLimit,
          sentRecently,
          sentThisRun,
        },
        "Event reminder daily send limit reached.",
      );
      break;
    }

    const availableBatch = Math.min(
      env.brevo.batchSize - processedThisRun,
      remainingDailyCapacity,
    );

    const reminders = await claimDueReminders(availableBatch);

    if (reminders.length === 0) {
      break;
    }

    for (const reminder of reminders) {
      const result = await processReminder(reminder);
      processedThisRun += 1;

      if (result.status === "sent") {
        sentThisRun += 1;
      } else if (result.status === "delivery_unconfirmed") {
        unconfirmedThisRun += 1;
      }
    }
  }

  logger.info(
    {
      processed: processedThisRun,
      sent: sentThisRun,
      deliveryUnconfirmed: unconfirmedThisRun,
    },
    "Event reminder worker finished.",
  );
}

const REMINDER_WORKER_LOCK = 741852963;
let lockClient = null;
let lockAcquired = false;

try {
  lockClient = await pool.connect();

  const lockResult = await lockClient.query(
    "SELECT pg_try_advisory_lock($1::bigint) AS locked",
    [REMINDER_WORKER_LOCK],
  );

  lockAcquired = lockResult.rows[0]?.locked === true;

  if (!lockAcquired) {
    logger.info(
      "Another event reminder worker is already running. Skipping this run.",
    );
  } else {
    await run();
  }
} catch (error) {
  logger.error(
    { error: safeErrorMessage(error) },
    "Event reminder worker encountered an unexpected error.",
  );
  process.exitCode = 1;
} finally {
  if (lockClient) {
    try {
      if (lockAcquired) {
        await lockClient.query(
          "SELECT pg_advisory_unlock($1::bigint)",
          [REMINDER_WORKER_LOCK],
        );
      }
    } catch (error) {
      logger.error(
        { error: safeErrorMessage(error) },
        "Could not release the reminder worker lock.",
      );
      process.exitCode = 1;
    } finally {
      lockClient.release();
    }
  }

  try {
    await shutdownPool();
  } catch (error) {
    logger.error(
      { error: safeErrorMessage(error) },
      "Could not close the reminder worker database pool.",
    );
    process.exitCode = 1;
  }
}