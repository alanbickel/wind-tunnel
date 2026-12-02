import type { LimitSample, RateLimitSample } from "../engine/simulation-events";
import { handleKind, type KindHandlers } from "../shared/kind-handlers";
import type { LimitUse, RateLimitUse } from "./metrics-snapshot";

/**
 * A limit's running totals since the start. `taken` is a rate limit's
 * tokens, and 0 for a concurrency limit, which only refuses.
 */
interface RunningTotals {
  readonly taken: number;
  readonly refused: number;
}

const NO_TOTALS: RunningTotals = { taken: 0, refused: 0 };

/** A limit's sample, and what's needed to turn it into its use in a window. */
interface LimitUseContext {
  /** The limit's running totals at the previous tick. */
  readonly before: RunningTotals;
  readonly windowMs: number;
}

/** A tick's samples of an owner's limits, and what's needed to read them. */
export interface LimitTallySampleInput {
  readonly samples: readonly LimitSample[];
  /** The run's totals before this window, for the running totals' increase. */
  readonly soFar: LimitTally;
  /** The window's length. */
  readonly windowMs: number;
}

/**
 * The use of one owner's limits, a component's or an account's: a window's,
 * or the run's so far.
 */
export class LimitTally {
  /** In the owner's order; empty if it has none. */
  limits: readonly LimitUse[] = [];
  /** Each limit's running totals at the latest tick, by index. */
  private totalsSoFar: readonly RunningTotals[] = [];

  /** Records a tick's samples at the end of this window. */
  sample({ samples, soFar, windowMs }: LimitTallySampleInput): void {
    this.limits = samples.map((limit, index) =>
      handleKind(
        LIMIT_USES,
        limit,
      )({
        before: soFar.totalsSoFar[index] ?? NO_TOTALS,
        windowMs,
      }),
    );
    this.totalsSoFar = samples.map(runningTotals);
  }

  /** Adds a finished window into these run totals. */
  add(window: LimitTally): void {
    this.limits = window.limits.map((limit, index) =>
      addLimit(limit, this.limits[index]),
    );
    this.totalsSoFar = window.totalsSoFar;
  }
}

/** A limit's use in the window that a tick closes. */
const LIMIT_USES: KindHandlers<
  LimitSample,
  (context: LimitUseContext) => LimitUse
> = {
  concurrency:
    ({ name, whenFull, limit, inUse, peakInUse, refused }) =>
    ({ before }) => ({
      kind: "concurrency",
      name,
      whenFull,
      limit,
      current: inUse,
      peak: peakInUse,
      refused: refused - before.refused,
    }),
  rate: (sample) => (context) => rateLimitUse(sample, context),
};

function rateLimitUse(
  sample: RateLimitSample,
  { before, windowMs }: LimitUseContext,
): RateLimitUse {
  return {
    kind: "rate",
    name: sample.name,
    whenFull: sample.whenFull,
    limit: sample.burst,
    current: sample.drawnDown,
    peak: sample.peakDrawnDown,
    ratePerSec: sample.ratePerSec,
    takenPerSec: perSecond({ count: sample.taken - before.taken, windowMs }),
    refused: sample.refused - before.refused,
  };
}

/** Input for `perSecond`. */
interface PerSecondInput {
  readonly count: number;
  readonly windowMs: number;
}

function perSecond({ count, windowMs }: PerSecondInput): number {
  if (windowMs <= 0) return 0;
  return (count * 1000) / windowMs;
}

const RUNNING_TOTALS: KindHandlers<LimitSample, RunningTotals> = {
  concurrency: ({ refused }) => ({ taken: 0, refused }),
  rate: ({ taken, refused }) => ({ taken, refused }),
};

function runningTotals(limit: LimitSample): RunningTotals {
  return handleKind(RUNNING_TOTALS, limit);
}

/**
 * A window's limit added to the run so far: the highest peak, every
 * window's refusals, and for a rate limit, the busiest window's flow.
 * Everything else is the window's.
 */
function addLimit(window: LimitUse, soFar: LimitUse | undefined): LimitUse {
  if (soFar === undefined) return window;
  const peak = Math.max(window.peak, soFar.peak);
  const refused = window.refused + soFar.refused;
  return { ...handleKind(BUSIEST_FLOW, window)(soFar), peak, refused };
}

/** A rate limit keeps the busiest window's `takenPerSec`. */
const BUSIEST_FLOW: KindHandlers<LimitUse, (soFar: LimitUse) => LimitUse> = {
  concurrency: (window) => () => window,
  rate: (window) => (soFar) => ({
    ...window,
    takenPerSec: Math.max(window.takenPerSec, handleKind(FLOW, soFar)),
  }),
};

/** What a limit's totals carry over as its flow; a concurrency limit has none. */
const FLOW: KindHandlers<LimitUse, number> = {
  concurrency: () => 0,
  rate: ({ takenPerSec }) => takenPerSec,
};
