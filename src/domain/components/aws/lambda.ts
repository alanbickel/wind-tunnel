import { z } from "zod";
import { SampledServiceTime } from "../../behaviors/sampled-service-time";
import { distributionSchema } from "../../random/distribution";
import type { ComponentBehavior } from "../component-behavior";
import { AWS_EDGE_DEFAULTS } from "./edge-defaults";
import type {
  BuildContext,
  ComponentDefinition,
} from "../component-definition";
import {
  buildLambdaAccountState,
  isLambdaAccountPool,
} from "./lambda-account-pool";
import { LambdaBehavior, THROTTLED } from "./lambda-behavior";

const lambdaConfig = z.object({
  /** Extra time when no warm execution environment is free. */
  coldStart: distributionSchema,
  /**
   * How long an idle environment stays warm. AWS doesn't publish this;
   * observed values are roughly 5 to 15 minutes.
   */
  idleTimeoutSec: z.number().nonnegative(),
  /** The handler's own work, not counting its nested calls. */
  computeTime: distributionSchema,
});
export type LambdaConfig = z.infer<typeof lambdaConfig>;

/**
 * The account's Lambda quotas (ADR-0027): the concurrency its functions
 * share, 1,000 by default. 0 throttles every invocation.
 */
const lambdaQuotas = z.strictObject({
  concurrency: z.number().int().min(0).default(1_000),
});

/**
 * AWS Lambda (MVP design §3.2): a concurrency limit that throttles instead of
 * queueing, a request rate of 10 × the concurrency that throttles too, plus
 * warm execution environments. Both limits are the account's, shared by its
 * functions (`accountLimits`). The rate is a token bucket holding one
 * second of invocations, full at the start (LMB-10), so very short
 * functions at high rates throttle while concurrency has room.
 *
 * Each finished invocation leaves a warm environment behind. An invocation
 * that finds one warm starts right away; otherwise it pays a cold start
 * first. Environments idle for `idleTimeoutSec` go cold. That check happens
 * when the next request arrives, so no timer is needed (ADR-0006).
 *
 * The concurrency slot is held for the whole invocation: cold start, compute
 * time, and all nested calls. That's why slow dependencies raise concurrency.
 *
 * Differences from AWS (shared account pool, scaling rate, no function
 * timeout, ...) are listed in docs/design/fidelity/lambda/lambda-fidelity.md.
 */
export const lambdaDefinition: ComponentDefinition<LambdaConfig> = {
  type: "lambda",
  displayName: "Lambda",
  configSchema: lambdaConfig,
  defaultConfig: {
    coldStart: { kind: "lognormal", medianMs: 300, p99Ms: 1_000 },
    idleTimeoutSec: 600,
    computeTime: { kind: "lognormal", medianMs: 20, p99Ms: 80 },
  },
  edgeDefaults: AWS_EDGE_DEFAULTS,
  actions: ["invoke"],
  deliversAsync: false,
  // A 429 TooManyRequestsException (ADR-0025 decision 7).
  rejectionReasons: { [THROTTLED.reason]: "throttling" },
  accountLimits: {
    quotaSchema: lambdaQuotas,
    build: ({ quotas }) =>
      buildLambdaAccountState(lambdaQuotas.parse(quotas).concurrency),
  },
  build<T>(
    config: LambdaConfig,
    { random, accountState }: BuildContext,
  ): ComponentBehavior<T> {
    if (!isLambdaAccountPool(accountState)) {
      throw new Error("Lambda needs its account's shared state to build");
    }
    return new LambdaBehavior<T>({
      pool: accountState,
      coldStart: new SampledServiceTime(config.coldStart, random),
      computeTime: new SampledServiceTime(config.computeTime, random),
      idleTimeoutMs: config.idleTimeoutSec * 1000,
    });
  },
};
