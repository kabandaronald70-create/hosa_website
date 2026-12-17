import { query } from "../config/db.js";
import { logger } from "../utils/logger.js";

const CLEANUP_INTERVAL = 500;
const CLEANUP_BATCH_SIZE = 500;

export class PostgresRateLimitStore {
  constructor(prefix) {
    if (!prefix || typeof prefix !== "string") {
      throw new TypeError("A rate-limit store prefix is required.");
    }

    this.prefix = prefix;
    this.localKeys = false;
    this.windowMs = null;
    this.requestCount = 0;
  }

  init(options) {
    if (!Number.isFinite(options?.windowMs) || options.windowMs <= 0) {
      throw new TypeError("A valid rate-limit windowMs is required.");
    }

    this.windowMs = options.windowMs;
  }

  async increment(key) {
    if (!this.windowMs) {
      throw new Error("Rate-limit store has not been initialized.");
    }

    const limiterKey = `${this.prefix}:${key}`;

    const result = await query(
      `INSERT INTO public.rate_limit_counters (
         limiter_key,
         total_hits,
         reset_at
       )
       VALUES ($1, 1, now() + ($2 * interval '1 millisecond'))
       ON CONFLICT (limiter_key)
       DO UPDATE SET
         total_hits = CASE
           WHEN rate_limit_counters.reset_at <= now() THEN 1
           ELSE rate_limit_counters.total_hits + 1
         END,
         reset_at = CASE
           WHEN rate_limit_counters.reset_at <= now()
             THEN EXCLUDED.reset_at
           ELSE rate_limit_counters.reset_at
         END,
         updated_at = now()
       RETURNING total_hits, reset_at`,
      [limiterKey, this.windowMs],
    );

    this.requestCount += 1;

    if (this.requestCount >= CLEANUP_INTERVAL) {
      this.requestCount = 0;

      try {
        await this.cleanupExpiredCounters();
      } catch (err) {
        logger.warn({ err }, "Failed to clean up expired rate-limit counters.");
      }
    }

    const row = result.rows[0];

    return {
      totalHits: row.total_hits,
      resetTime: new Date(row.reset_at),
    };
  }

  async decrement(key) {
    await query(
      `UPDATE public.rate_limit_counters
       SET total_hits = GREATEST(total_hits - 1, 0),
           updated_at = now()
       WHERE limiter_key = $1
         AND reset_at > now()`,
      [`${this.prefix}:${key}`],
    );
  }

  async resetKey(key) {
    await query(
      `DELETE FROM public.rate_limit_counters
       WHERE limiter_key = $1`,
      [`${this.prefix}:${key}`],
    );
  }

  async cleanupExpiredCounters() {
    await query(
      `DELETE FROM public.rate_limit_counters
       WHERE ctid IN (
         SELECT ctid
         FROM public.rate_limit_counters
         WHERE reset_at <= now()
         ORDER BY reset_at
         LIMIT $1
       )`,
      [CLEANUP_BATCH_SIZE],
    );
  }
}
