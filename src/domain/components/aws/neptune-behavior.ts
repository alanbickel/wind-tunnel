import type { ConcurrencyLimit } from "../../behaviors/concurrency-limit";
import type { Distribution } from "../../random/distribution";
import type { ServiceTime } from "../../behaviors/service-time";
import type {
  ArriveInput,
  ComponentBehavior,
  Effect,
  LimitGauge,
  WaitWhenFull,
} from "../component-behavior";
import { concurrencyGauge } from "../limit-gauges";

/** Refuses a query that finds the line full (`ThrottlingException`). */
export const THROTTLED = "throttled";

/** Queries wait for a thread, holding nothing else: no connection pool in front (NEP-6). */
const WAIT_FOR_THREAD: WaitWhenFull = { kind: "wait", holds: undefined };

/** A query step's request settings, as the definition's schema parses them. */
export interface QuerySettings {
  readonly queryTime: Distribution;
}

export interface NeptuneBehaviorDependencies<T> {
  /** Query threads; full means queued, in a bounded line. */
  readonly threads: ConcurrencyLimit<T>;
  /** Builds the sampler for a step's query time. */
  readonly serviceTimeOf: (distribution: Distribution) => ServiceTime;
}

/**
 * Neptune's run-time state: query threads, and a bounded line behind them. A
 * query's time is sampled from its step's setting when it arrives, so a
 * waiting query's time is kept until a thread frees up.
 */
export class NeptuneBehavior<T> implements ComponentBehavior<T> {
  readonly limits: readonly LimitGauge[];
  private readonly threads: ConcurrencyLimit<T>;
  private readonly serviceTimeOf: (distribution: Distribution) => ServiceTime;
  /** The time of each query in the line, until it gets a thread. */
  private readonly waitingMs = new Map<T, number>();

  constructor({ threads, serviceTimeOf }: NeptuneBehaviorDependencies<T>) {
    this.threads = threads;
    this.serviceTimeOf = serviceTimeOf;
    this.limits = [
      concurrencyGauge({
        name: "queryThreads",
        whenFull: WAIT_FOR_THREAD,
        source: threads,
      }),
    ];
  }

  get inProgress(): number {
    return this.threads.inUse;
  }

  get queueDepth(): number {
    return this.threads.queued;
  }

  arrive({ request, settings }: ArriveInput<T>): Effect<T>[] {
    const result = this.threads.acquire(request);
    if (result === "rejected") {
      return [{ kind: "rejected", request, reason: THROTTLED }];
    }
    // The registry parsed `settings` with the action's schema, so the cast holds.
    const { queryTime } = settings as unknown as QuerySettings;
    const serviceMs = this.serviceTimeOf(queryTime).next();
    if (result === "queued") {
      this.waitingMs.set(request, serviceMs);
      return [{ kind: "queued", request }];
    }
    return [{ kind: "started", request, serviceMs }];
  }

  finish(): Effect<T>[] {
    const next = this.threads.release();
    if (next === undefined) return [];
    const serviceMs = this.waitingMs.get(next) ?? 0;
    this.waitingMs.delete(next);
    return [{ kind: "started", request: next, serviceMs }];
  }
}
