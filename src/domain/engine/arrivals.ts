import type { ProfilePoint } from "../model/project";

/**
 * Target request rate at `atMs`: linear between profile points, flat before
 * the first point and after the last (MVP design §3.4).
 */
export function rateAt(profile: readonly ProfilePoint[], atMs: number): number {
  const index = profile.findIndex((point) => atMs <= point.atMs);
  const point = profile[index];
  // Past the last point (index -1), or an empty profile.
  if (point === undefined) return profile.at(-1)?.requestsPerSec ?? 0;
  const previous = profile[index - 1];
  if (previous === undefined || point.atMs === previous.atMs) {
    return point.requestsPerSec;
  }
  return interpolate({ from: previous, to: point, atMs });
}

interface Interpolation {
  readonly from: ProfilePoint;
  readonly to: ProfilePoint;
  /** Between `from.atMs` and `to.atMs`. */
  readonly atMs: number;
}

/** The rate on the straight line between two profile points. */
function interpolate({ from, to, atMs }: Interpolation): number {
  const share = (atMs - from.atMs) / (to.atMs - from.atMs);
  return (
    from.requestsPerSec + share * (to.requestsPerSec - from.requestsPerSec)
  );
}

/**
 * The profile's mean rate over `[0, durationMs]`: the area under `rateAt`'s
 * line, by the trapezoid rule, divided by the duration. The line is straight
 * between profile points, so the trapezoids are exact. `rateAt` at 0 for a
 * duration of 0 or less.
 */
export function meanRate(
  profile: readonly ProfilePoint[],
  durationMs: number,
): number {
  if (durationMs <= 0) return rateAt(profile, 0);
  const inside = profile
    .map((point) => point.atMs)
    .filter((atMs) => atMs > 0 && atMs < durationMs);
  const times = [0, ...inside, durationMs];
  let area = 0;
  for (const [index, toMs] of times.entries()) {
    const fromMs = times[index - 1];
    if (fromMs === undefined) continue;
    const sum = rateAt(profile, fromMs) + rateAt(profile, toMs);
    area += ((toMs - fromMs) * sum) / 2;
  }
  return area / durationMs;
}
