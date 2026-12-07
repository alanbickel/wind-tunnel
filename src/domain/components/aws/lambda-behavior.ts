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
import type { LambdaLevel } from "./lambda-account-pool";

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
   * The slots and request rate it takes from: the account's unreserved
   * level, shared with its other unreserved functions, or its own, if it
   * reserves concurrency (ADR-0027 decision 5.2). Full means throttled, not
   * queued.
   */
  readonly level: LambdaLevel;
  /**
   * The views of the limits it owns: its own level's when it reserves
   * concurrency, none when it takes from the account's.
   */
  readonly limits: readonly LimitGauge[];
  readonly coldStart: ServiceTime;
  readonly computeTime: ServiceTime;
  /** How long an idle environment stays warm. */
  readonly idleTimeoutMs: number;
}

/**
 * One function's run-time state: the warm environments, and its share of
 * the slots and request rate it takes from. It reports only the limits it
 * owns, a reserved function's own level; the account reports the shared one
 * (ADR-0027 decision 6.1).
 */
export class LambdaBehavior<T> implements ComponentBehavior<T> {
  readonly queueDepth = 0;
  readonly limits: readonly LimitGauge[];
  private readonly slots: ConcurrencyLimit<unknown>;
  private readonly requestRate: RateLimit;
  /** This function's invocations in progress: its share of the slots. */
  private inFlight = 0;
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
    const { slots, requestRate } = dependencies.level;
    this.limits = dependencies.limits;
    this.slots = slots;
    this.requestRate = requestRate;
    this.coldStart = dependencies.coldStart;
    this.computeTime = dependencies.computeTime;
    this.idleTimeoutMs = dependencies.idleTimeoutMs;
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
   * Whether the invocation gets both a slot and a token. AWS doesn't say
   * which limit it checks first (LMB-10), so neither is spent on an
   * invocation the other refuses: a full concurrency limit refuses first,
   * counting the refusal, before the bucket is touched, so `concurrency: 0`
   * refuses every invocation at `concurrency`. An invocation the bucket
   * refuses gives its slot back at once, and the bucket counts the refusal.
   * Either way exactly one limit counts it.
   */
  private admits(request: T, nowMs: number): boolean {
    if (this.slots.acquire(request) !== "admitted") return false;
    if (!this.requestRate.tryTake({ nowMs, cost: 1 })) {
      this.slots.release();
      return false;
    }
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
