import type {
  RefuseWhenFull,
  WhenFull,
} from "../components/component-behavior";
import type { CacheState } from "../engine/guarded-calls";
import type { LatencySummary } from "./latency-histogram";

/** One component's activity over a window of simulated time. */
export interface ComponentMetrics {
  readonly arrivals: number;
  /** Work that finished successfully, including its nested calls. */
  readonly completed: number;
  /** Work that finished because a nested call failed. */
  readonly failed: number;
  readonly rejected: number;
  /** Callers that gave up waiting on this component. */
  readonly timeouts: number;
  /** Time from arrival to finish of `completed` work. */
  readonly latency: LatencySummary | undefined;
  /** At the window's end. */
  readonly inProgress: number;
  readonly queueDepth: number;
  /** Highest during the window. */
  readonly peakInProgress: number;
  readonly peakQueueDepth: number;
  /** Queue-like components: deliveries of async work that ended. */
  readonly asyncSucceeded: number;
  readonly asyncFailed: number;
  /**
   * Failed deliveries by cause, e.g. `"orders-db: too-many-connections"`,
   * as `WorkflowMetrics.failures` counts failed requests. Sums to
   * `asyncFailed`; empty if none failed.
   */
  readonly asyncFailures: Readonly<Record<string, number>>;
  /** Time from the user's request to the end of a successful delivery. */
  readonly asyncLatency: LatencySummary | undefined;
  /** Type-specific values at the window's end. */
  readonly gauges: Readonly<Record<string, number>>;
  /** Type-specific counts during the window, e.g. Lambda `coldStarts`. */
  readonly counters: Readonly<Record<string, number>>;
  /**
   * The component's own limits, such as RDS `connections`, each with how
   * much of it was used. In the component's order; empty if it has none.
   */
  readonly limits: readonly LimitUse[];
}

/**
 * How much of one of its limits a component used. `peak / limit` is the
 * share used at the busiest moment, and never goes over 1. Whether the limit
 * ran out depends on its kind; `limitExhausted` has the rule. Units depend
 * on `kind`: slots for concurrency, tokens for a rate limit's bucket.
 *
 * `name` and `whenFull` are the component's declarations. They're the same
 * in every snapshot and the totals, so each `LimitUse` says what it is
 * without the component type's definition.
 */
export type LimitUse = ConcurrencyLimitUse | RateLimitUse;

/**
 * Slots held out of a fixed number, e.g. RDS `connections` or Lambda
 * `concurrency`. `peak` never exceeds `limit`; reaching it means a
 * request arriving then was queued or rejected.
 */
export interface ConcurrencyLimitUse {
  readonly kind: "concurrency";
  /** camelCase and unique within the component, e.g. `connections`. */
  readonly name: string;
  /**
   * Whether a full limit refuses work (with which rejection reason) or
   * makes it wait (holding which other limit, if any).
   */
  readonly whenFull: WhenFull;
  /** Most slots that can be held at once. */
  readonly limit: number;
  /** Slots held at the window's end. */
  readonly current: number;
  /** Most slots held at once during the window. */
  readonly peak: number;
  /**
   * Requests this limit refused during the window, when `whenFull` refuses;
   * 0 when it makes requests wait. In the totals, the whole run's. Over 0,
   * the limit ran out.
   */
  readonly refused: number;
}

/**
 * A token bucket, e.g. API Gateway's `requestRate` or DynamoDB's
 * `readUnits`. Use is how far the bucket was drawn down: tokens missing
 * from a full bucket. A request finding less than its cost left is
 * throttled, so the bucket ran out when it `refused` one, however much it
 * still held. Whether it drains depends on the flow: `takenPerSec` against
 * `ratePerSec`.
 */
export interface RateLimitUse {
  readonly kind: "rate";
  /** camelCase and unique within the component, e.g. `readUnits`. */
  readonly name: string;
  /** An empty bucket refuses work, with this rejection reason. */
  readonly whenFull: RefuseWhenFull;
  /** The bucket's size, its burst: the most tokens it holds. */
  readonly limit: number;
  /** Tokens missing from a full bucket at the window's end. */
  readonly current: number;
  /** Most tokens missing at once during the window: its lowest level. */
  readonly peak: number;
  /** Tokens the bucket refills per second: the sustained rate. */
  readonly ratePerSec: number;
  /**
   * Tokens taken per second over the window. In the totals, the busiest
   * window's. Over `ratePerSec`, the bucket is draining.
   */
  readonly takenPerSec: number;
  /**
   * Requests refused during the window for finding less than their cost
   * left. In the totals, the whole run's. Over 0, the bucket ran out.
   */
  readonly refused: number;
}

/**
 * One account's limits for one component type: the ones its components
 * share, such as Lambda's `concurrency`, reported here once and not by each
 * component (ADR-0027 decision 6.1).
 */
export interface AccountMetrics {
  /** In the type's order, each tagged with the component type that shares it. */
  readonly limits: readonly AccountLimitUse[];
}

/**
 * A limit's use, tagged with the component type whose members share it and
 * the IDs of the members that take from it (not a reserving function).
 */
export type AccountLimitUse = LimitUse & {
  readonly type: string;
  readonly memberIds: readonly string[];
};

/**
 * A guarded call's cache: what it is, as the run planned it, and its
 * lookups during the window (ADR-0028 decision 4.2). Hits + misses =
 * lookups, and the misses by cause add up to misses. A cache that's off
 * has none. The hit share is hits / lookups, left to whoever shows it.
 */
export interface CacheMetrics {
  /** The guarded step. */
  readonly stepId: string;
  /** The component whose cache guards the call. */
  readonly ownerId: string;
  readonly workflowId: string;
  /** The component the call goes to, which a hit doesn't reach. */
  readonly componentId: string;
  /** With the owner type's default filled in. */
  readonly ttlSeconds: number;
  /** The hit ratio set: the calibration, not the share the run got. */
  readonly hitRatio: number;
  /** The workload's mean rate times the workflow's share of the mix. */
  readonly plannedRequestsPerSec: number;
  /** The keys lookups draw from; undefined when the cache is off. */
  readonly keyCount: number | undefined;
  readonly state: CacheState;
  readonly lookups: number;
  readonly hits: number;
  /** Lookups whose call was made. */
  readonly misses: number;
  readonly missesBy: CacheMissCounts;
}

/** Why each miss missed: the cache was cold, its entry expired, or the key's call was still in flight. */
export interface CacheMissCounts {
  readonly cold: number;
  readonly expired: number;
  readonly inFlight: number;
}

/** One workflow's user requests that got an answer during a window. */
export interface WorkflowMetrics {
  readonly started: number;
  readonly succeeded: number;
  readonly failed: number;
  /** Failed requests by cause, e.g. `"orders-db: too-many-connections"`. */
  readonly failures: Readonly<Record<string, number>>;
  /** End-to-end latency of `succeeded` requests. */
  readonly latency: LatencySummary | undefined;
}

/**
 * Metrics for a window of simulated time, `[startMs, endMs)`. The last
 * window of a run also includes events at exactly `endMs`.
 */
export interface MetricsSnapshot {
  readonly startMs: number;
  readonly endMs: number;
  /** Keyed by component ID, in architecture order. */
  readonly components: Readonly<Record<string, ComponentMetrics>>;
  /**
   * The limits components share with the others in their account, keyed by
   * account ID: the implicit account's `IMPLICIT_ACCOUNT_ID` for components
   * in no group, a group's ID for its members. Only accounts with a shared
   * limit appear; empty before the first tick.
   */
  readonly accounts: Readonly<Record<string, AccountMetrics>>;
  /**
   * Each guarded call the workload reaches, off caches included, in the
   * project's workflow and step order. Empty before the first tick.
   */
  readonly caches: readonly CacheMetrics[];
  /** Keyed by workflow ID. */
  readonly workflows: Readonly<Record<string, WorkflowMetrics>>;
}
