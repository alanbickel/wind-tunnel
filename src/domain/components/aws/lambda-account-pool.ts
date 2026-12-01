import { CountingSemaphore } from "../../behaviors/counting-semaphore";
import type { ConcurrencyLimit } from "../../behaviors/concurrency-limit";
import type { RateLimit } from "../../behaviors/rate-limit";
import { oneSecondOf, TokenBucket } from "../../behaviors/token-bucket";
import type { AccountState } from "../component-definition";
import { concurrencyGauge, rateGauge } from "../limit-gauges";
import { THROTTLED } from "./lambda-behavior";

/**
 * Invocations a second Lambda allows per unit of concurrency: an account
 * with `concurrency` 1,000 is throttled over 10,000 a second.
 */
export const REQUESTS_PER_SEC_PER_CONCURRENCY = 10;

/**
 * What an account's Lambda functions share (ADR-0027): the account's
 * concurrency, as slots that throttle when full, and its request rate, a
 * bucket holding one second of invocations, full at the start (LMB-10).
 */
export interface LambdaAccountPool {
  /** Tells the pool from other types' shared state, which is opaque to the engine. */
  readonly kind: "lambda-account-pool";
  readonly slots: ConcurrencyLimit<unknown>;
  readonly requestRate: RateLimit;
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

/** The pool for an account with this `concurrency`, and its limits' views. */
export function buildLambdaAccountState(concurrency: number): AccountState {
  const pool: LambdaAccountPool = {
    kind: "lambda-account-pool",
    slots: new CountingSemaphore<unknown>({
      limit: concurrency,
      whenFull: "reject",
    }),
    requestRate: new TokenBucket(
      oneSecondOf(concurrency * REQUESTS_PER_SEC_PER_CONCURRENCY),
    ),
  };
  return {
    state: pool,
    limits: [
      concurrencyGauge({
        name: "concurrency",
        whenFull: THROTTLED,
        source: pool.slots,
      }),
      rateGauge({
        name: "requestRate",
        whenFull: THROTTLED,
        source: pool.requestRate,
      }),
    ],
  };
}
