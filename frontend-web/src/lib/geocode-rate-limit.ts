export type RateLimitDecision =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

export type GeocodeRateLimiter = {
  consume(clientKey: string, nowMs?: number): RateLimitDecision;
  reset(): void;
};

export function createGeocodeRateLimiter({
  windowMs = 60_000,
  perClientLimit = 20,
  globalLimit = 30,
  maxTrackedClients = 500,
}: {
  windowMs?: number;
  perClientLimit?: number;
  globalLimit?: number;
  maxTrackedClients?: number;
} = {}): GeocodeRateLimiter {
  const clientHits = new Map<string, number[]>();
  let globalHits: number[] = [];

  const prune = (timestamps: number[], cutoff: number): number[] => {
    let firstValid = 0;
    while (firstValid < timestamps.length && timestamps[firstValid] <= cutoff) {
      firstValid += 1;
    }
    return firstValid === 0 ? timestamps : timestamps.slice(firstValid);
  };

  return {
    consume(clientKey: string, nowMs = Date.now()): RateLimitDecision {
      const key = clientKey.trim() || "unknown";
      const cutoff = nowMs - windowMs;

      globalHits = prune(globalHits, cutoff);
      if (globalHits.length >= globalLimit) {
        const retryAfterMs = Math.max(1000, globalHits[0] + windowMs - nowMs);
        return { allowed: false, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
      }

      const existing = prune(clientHits.get(key) ?? [], cutoff);
      if (existing.length >= perClientLimit) {
        clientHits.set(key, existing);
        const retryAfterMs = Math.max(1000, existing[0] + windowMs - nowMs);
        return { allowed: false, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
      }

      if (clientHits.has(key)) clientHits.delete(key);
      existing.push(nowMs);
      clientHits.set(key, existing);
      globalHits.push(nowMs);

      while (clientHits.size > maxTrackedClients) {
        const oldestKey = clientHits.keys().next().value;
        if (oldestKey === undefined) break;
        clientHits.delete(oldestKey);
      }

      return { allowed: true };
    },
    reset() {
      clientHits.clear();
      globalHits = [];
    },
  };
}

export function resolveClientIp(headers: Pick<Headers, "get">): string {
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}
