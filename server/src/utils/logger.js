import pino from "pino";
import { env } from "../config/env.js";

export const LOGGER_REDACTION = {
  paths: [
    "req.headers.authorization",
    "req.headers.cookie",
    'res.headers["set-cookie"]',
    "res.headers.location",
    "*.password",
    "*.password_hash",
    "*.token",
    "*.secret",
  ],
  censor: "[REDACTED]",
};

export const logger = pino({
  level: env.log.level,
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: LOGGER_REDACTION,
  transport: env.isDev
    ? {
        target: "pino-pretty",
        options: { colorize: true, translateTime: "SYS:HH:MM:ss" },
      }
    : undefined,
});
