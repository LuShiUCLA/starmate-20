/**
 * Per-route, per-IP in-memory rate limiter (Section F9).
 * Holds only timestamps keyed by route + IP; never stores message content.
 */

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

export class RouteRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number = 5 * 60 * 1000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(ip: string, now: number = Date.now()): RateLimitResult {
    const key = ip || 'unknown';
    const recent = (this.hits.get(key) ?? []).filter((ts) => now - ts < this.windowMs);

    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.hits.set(key, recent);
      return { allowed: false, retryAfterSec };
    }

    recent.push(now);
    this.hits.set(key, recent);
    return { allowed: true, retryAfterSec: 0 };
  }

  reset(): void {
    this.hits.clear();
  }
}
