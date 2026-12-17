import pinoHttp from "pino-http";
import { logger } from "../utils/logger.js";

export function createRequestLogger(loggerInstance = logger) {
  return pinoHttp({
    logger: loggerInstance,

    serializers: {
      req(request) {
        const { query, ...safeRequest } = request;

        return {
          ...safeRequest,
          url:
            typeof request.url === "string"
              ? request.url.split("?")[0]
              : request.url,
        };
      },
    },

    customLogLevel(req, res, err) {
      if (err || res.statusCode >= 500) return "error";
      if (res.statusCode >= 400) return "warn";
      return "info";
    },

    customSuccessMessage(req, res) {
      return `${req.method} ${req.path} -> ${res.statusCode}`;
    },

    autoLogging: {
      ignore: (req) => req.path === "/health",
    },
  });
}

export const requestLogger = createRequestLogger();