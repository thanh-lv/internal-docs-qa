/**
 * Token bucket per API key: `limit` requests per minute, refilled continuously.
 * In-memory, so it is per instance; use Redis if you run several instances.
 */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; updated: number }>();

  constructor(private readonly limitPerMinute: number, private readonly now = () => Date.now()) {}

  /** Returns 0 if allowed, otherwise the seconds to wait. */
  take(key: string): number {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.limitPerMinute, updated: t };
    const refill = ((t - b.updated) / 60_000) * this.limitPerMinute;
    b.tokens = Math.min(this.limitPerMinute, b.tokens + refill);
    b.updated = t;
    this.buckets.set(key, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return 0;
    }
    return Math.ceil(((1 - b.tokens) / this.limitPerMinute) * 60);
  }
}
