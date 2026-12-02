import type { ConcurrencyLimit } from "../../behaviors/concurrency-limit";
import type { RateLimit } from "../../behaviors/rate-limit";
import type { ServiceTime } from "../../behaviors/service-time";
import type {
  ArriveInput,
  ComponentBehavior,
  Effect,
  FinishInput,
  LimitGauge,
  RefuseWhenFull,
} from "../component-behavior";
import { concurrencyGauge, rateGauge, type RateSource } from "../limit-gauges";
import type { LambdaAccountPool } from "./lambda-account-pool";

/**
 * Rejects an invocation that finds every concurrency slot taken, or the
 * request rate spent: AWS returns `429 TooManyRequestsException` for both.
 */
export const THROTTLED: RefuseWhenFull = {
  kind: "refuse",
  reason: "throttled",
};

export interface LambdaBehaviorDependencies {
  /**
   * The account's concurrency slots and request rate, shared with its other
   * functions: full means throttled, not queued.
   */
  readonly pool: LambdaAccountPool;
  readonly coldStart: ServiceTime;
  readonly computeTime: ServiceTime;
  /** How long an idle environment stays warm. */
  readonly idleTimeoutMs: number;
}

/** What one function has used of its account's limits. */
interface OwnUse {
  readonly inFlight: number;
  readonly taken: number;
  readonly refused: number;
}

/** The account's bucket, with the function's own `taken` and `refused`. */
function ownRateSource(bucket: RateLimit, own: () => OwnUse): RateSource {
  return {
    ratePerSec: bucket.ratePerSec,
    burst: bucket.burst,
    get taken() {
      return own().taken;
    },
    get refused() {
      return own().refused;
    },
    available: (nowMs) => bucket.available(nowMs),
  };
}

/**
 * One function's run-time state: the warm environments, and its share of
 * the account's concurrency slots and request rate.
 */
export class LambdaBehavior<T> implements ComponentBehavior<T> {
  readonly queueDepth = 0;
  readonly limits: readonly LimitGauge[];
  private readonly slots: ConcurrencyLimit<unknown>;
  private readonly requestRate: RateLimit;
  /** This function's invocations in progress: its share of the slots. */
  private inFlight = 0;
  /** Tokens this function took from the account's bucket, and its requests the bucket refused. */
  private tokensTaken = 0;
  private tokensRefused = 0;
  private readonly coldStart: ServiceTime;
  private readonly computeTime: ServiceTime;
  private readonly idleTimeoutMs: number;
  /**
   * When each idle warm environment last finished, oldest first. Finishes
   * happen in time order, so pushing keeps the array sorted.
   */
  private readonly idleSince: number[] = [];
  private coldStarts = 0;

  constructor(dependencies: LambdaBehaviorDependencies) {
    const { slots, requestRate } = dependencies.pool;
    this.slots = slots;
    this.requestRate = requestRate;
    this.coldStart = dependencies.coldStart;
    this.computeTime = dependencies.computeTime;
    this.idleTimeoutMs = dependencies.idleTimeoutMs;
    this.limits = this.ownLimits();
  }

  /**
   * Interim, until the account reports the shared limits itself (#365
   * part 2): this function's own use of the account's limits, so no metric
   * changes. The bucket's level is the account's.
   */
  private ownLimits(): LimitGauge[] {
    const own = (): OwnUse => ({
      inFlight: this.inFlight,
      taken: this.tokensTaken,
      refused: this.tokensRefused,
    });
    return [
      concurrencyGauge({
        name: "concurrency",
        whenFull: THROTTLED,
        source: {
          limit: this.slots.limit,
          get inUse() {
            return own().inFlight;
          },
        },
      }),
      rateGauge({
        name: "requestRate",
        whenFull: THROTTLED,
        source: ownRateSource(this.requestRate, () => own()),
      }),
    ];
  }

  get inProgress(): number {
    return this.inFlight;
  }

  get counters(): Readonly<Record<string, number>> {
    return { coldStarts: this.coldStarts };
  }

  arrive({ request, nowMs }: ArriveInput<T>): Effect<T>[] {
    if (!this.admits(request, nowMs)) {
      return [{ kind: "rejected", request, reason: THROTTLED.reason }];
    }
    // The cold start, if any, is drawn before the compute time.
    const serviceMs = this.initMs(nowMs) + this.computeTime.next();
    return [{ kind: "started", request, serviceMs }];
  }

  finish({ nowMs }: FinishInput<T>): Effect<T>[] {
    this.slots.release();
    this.inFlight--;
    this.idleSince.push(nowMs);
    return [];
  }

  /**
   * Whether the invocation gets both a token and a slot. AWS doesn't say
   * which limit it checks first (LMB-10), so neither is spent on an
   * invocation the other refuses: a slot is looked for before the token is
   * taken, and taken after. A full concurrency limit therefore refuses
   * first, so `concurrency: 0` refuses every invocation at `concurrency`.
   */
  private admits(request: T, nowMs: number): boolean {
    if (this.slots.inUse >= this.slots.limit) return false;
    if (!this.requestRate.tryTake({ nowMs, cost: 1 })) {
      this.tokensRefused++;
      return false;
    }
    this.tokensTaken++;
    if (this.slots.acquire(request) !== "admitted") return false;
    this.inFlight++;
    return true;
  }

  /** 0 in a warm environment; otherwise a cold start, which is counted. */
  private initMs(nowMs: number): number {
    if (this.takeWarm(nowMs)) return 0;
    this.coldStarts++;
    return this.coldStart.next();
  }

  /** Takes the most recently used warm environment, if any is still warm. */
  private takeWarm(nowMs: number): boolean {
    let expired = 0;
    for (const since of this.idleSince) {
      if (nowMs - since < this.idleTimeoutMs) break;
      expired++;
    }
    this.idleSince.splice(0, expired);
    return this.idleSince.pop() !== undefined;
  }
}
