/** Per-key token bucket: `capacity` burst, refilled at `refillPerMin` tokens per minute. */
export function createRateLimiter(capacity: number, refillPerMin: number, maxKeys = 10_000) {
  const buckets = new Map<string, { tokens: number; at: number }>();

  return function allow(key: string, now = Date.now()): boolean {
    const bucket = buckets.get(key) ?? { tokens: capacity, at: now };
    bucket.tokens = Math.min(capacity, bucket.tokens + ((now - bucket.at) / 60_000) * refillPerMin);
    bucket.at = now;
    // Trade-off: bounded memory by dropping the oldest key; per-instance only — use Redis if scaled out.
    if (!buckets.has(key) && buckets.size >= maxKeys) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined) buckets.delete(oldest);
    }
    buckets.set(key, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  };
}
