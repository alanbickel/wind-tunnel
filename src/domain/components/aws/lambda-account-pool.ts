import { CountingSemaphore } from "../../behaviors/counting-semaphore";
import type { ConcurrencyLimit } from "../../behaviors/concurrency-limit";
import type { RateLimit } from "../../behaviors/rate-limit";
import { oneSecondOf, TokenBucket } from "../../behaviors/token-bucket";
import type { LimitGauge } from "../component-behavior";
import type { AccountState } from "../component-definition";
import { concurrencyGauge, rateGauge } from "../limit-gauges";
import { THROTTLED } from "./lambda-behavior";

/**
 * Invocations a second Lambda allows per unit of concurrency: an account
 * with `concurrency` 1,000 is throttled over 10,000 a second.
 */
export const REQUESTS_PER_SEC_PER_CONCURRENCY = 10;

/**
 * One level of Lambda limits (ADR-0027 decision 5.2): concurrency, as slots
 * that throttle when full, and a request rate, a bucket holding one second
 * of invocations, full at the start (LMB-10). The account's unreserved
 * functions share one; each function with reserved concurrency has its own.
 */
export interface LambdaLevel {
  readonly slots: ConcurrencyLimit<unknown>;
  readonly requestRate: RateLimit;
}

/** What an account's unreserved Lambda functions share (ADR-0027). */
export interface LambdaAccountPool extends LambdaLevel {
  /** Tells the pool from other types' shared state, which is opaque to the engine. */
  readonly kind: "lambda-account-pool";
}

/** True if the opaque state a function was built with is a Lambda account's pool. */
export function isLambdaAccountPool(
  state: unknown,
): state is LambdaAccountPool {
  return (
    typeof state === "object" &&
    state !== null &&
    "kind" in state &&
    state.kind === "lambda-account-pool"
  );
}

/** A level with this much `concurrency`, and a rate of 10 × it. */
export function buildLambdaLevel(concurrency: number): LambdaLevel {
  return {
    slots: new CountingSemaphore<unknown>({
      limit: concurrency,
      whenFull: "reject",
    }),
    requestRate: new TokenBucket(
      oneSecondOf(concurrency * REQUESTS_PER_SEC_PER_CONCURRENCY),
    ),
  };
}

/** Live views of a level's two limits, as `concurrency` and `requestRate`. */
export function lambdaLevelGauges(level: LambdaLevel): LimitGauge[] {
  return [
    concurrencyGauge({
      name: "concurrency",
      whenFull: THROTTLED,
      source: level.slots,
    }),
    rateGauge({
      name: "requestRate",
      whenFull: THROTTLED,
      source: level.requestRate,
    }),
  ];
}

/** What an account's `concurrency` and its functions' reservations leave unreserved. */
export function unreservedConcurrency(input: ReservationsInput): number {
  return Math.max(0, input.concurrency - reservedIn(input.configs));
}

/** The sum of the reservations the functions' configs make. */
export function reservedIn(configs: readonly ReservingConfig[]): number {
  return configs.reduce((sum, c) => sum + (c.reservedConcurrency ?? 0), 0);
}

/** The part of a function's config that reserves concurrency. */
export interface ReservingConfig {
  readonly reservedConcurrency?: number | undefined;
}

/** An account's concurrency, and the configs of its functions. */
export interface ReservationsInput {
  readonly concurrency: number;
  readonly configs: readonly ReservingConfig[];
}

/**
 * The pool for an account's unreserved functions: what `concurrency` leaves
 * after their reservations, and its limits' views.
 */
export function buildLambdaAccountState(
  input: ReservationsInput,
): AccountState {
  const level = buildLambdaLevel(unreservedConcurrency(input));
  const pool: LambdaAccountPool = { kind: "lambda-account-pool", ...level };
  return { state: pool, limits: lambdaLevelGauges(pool) };
}
