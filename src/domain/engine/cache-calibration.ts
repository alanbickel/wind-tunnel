/** What a guarded call's key count is worked out from (ADR-0028 decision 2.2). */
export interface KeyCountInput {
  /** The call's planned rate, λ. */
  readonly ratePerSec: number;
  readonly ttlSeconds: number;
  /** Above 0 and below 1. */
  readonly hitRatio: number;
}

/**
 * How many keys a cache draws from so that, in steady state, the share of
 * lookups that hit is `hitRatio`: N = λ × TTL × (1 − ratio) / ratio, rounded,
 * and at least 1. Each key then misses once and hits for a TTL, so the hit
 * share is λ·TTL/N / (1 + λ·TTL/N), which is the ratio (ADR-0028 decision 2.2).
 */
export function keyCount({
  ratePerSec,
  ttlSeconds,
  hitRatio,
}: KeyCountInput): number {
  const keys = (ratePerSec * ttlSeconds * (1 - hitRatio)) / hitRatio;
  return Math.max(1, Math.round(keys));
}
