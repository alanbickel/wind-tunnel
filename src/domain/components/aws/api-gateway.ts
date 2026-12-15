import { z } from "zod";
import { distributionSchema } from "../../random/distribution";
import type { CacheDeclaration } from "../cache-settings";
import type { RefuseWhenFull } from "../component-behavior";
import { rateLimitedServiceDefinition } from "../rate-limited-service";
import { AWS_EDGE_DEFAULTS } from "./edge-defaults";

const apiGatewayConfig = z.object({
  /** API Gateway's own processing time per request, before the integration. */
  overhead: distributionSchema,
});
export type ApiGatewayConfig = z.infer<typeof apiGatewayConfig>;

/**
 * The account's API Gateway quotas per Region (ADR-0027), shared by every
 * API in it: 10,000 requests/s steady, with a burst of 5,000.
 */
const apiGatewayQuotas = z.strictObject({
  /** Steady requests per second before throttling (HTTP 429). */
  ratePerSec: z.number().positive().default(10_000),
  /** Requests that can arrive at once after a quiet period. */
  burst: z.number().int().min(1).default(5_000),
});

/**
 * The caches an API holds, such as its authorizer's result cache (ADR-0029
 * decision 4.2): a TTL from 0 to 3,600 s, 300 s by default (APIGW profile).
 */
export const apiGatewayCaches: CacheDeclaration = {
  ttlSeconds: z.number().min(0).max(3600).default(300),
};

/** Rejects a request that finds less than one token in the bucket. */
const THROTTLED: RefuseWhenFull = { kind: "refuse", reason: "throttled" };

/**
 * Amazon API Gateway (MVP design §3.2): a token bucket in front of a short
 * overhead. The bucket is the account's request rate, shared by every API in
 * the account (`accountLimits`), as AWS shares it across an account and
 * Region (fidelity APIGW-1). Stage, method, and usage-plan throttles aren't
 * modeled.
 */
export const apiGatewayDefinition = rateLimitedServiceDefinition({
  type: "api-gateway",
  displayName: "API Gateway",
  configSchema: apiGatewayConfig,
  defaultConfig: {
    overhead: { kind: "lognormal", medianMs: 10, p99Ms: 25 },
  },
  // A REST API waits up to 29 s for its integration (ENG-5).
  edgeDefaults: { ...AWS_EDGE_DEFAULTS, timeoutMs: 29_000 },
  refusal: THROTTLED,
  // A 429 Too Many Requests (ADR-0025 decision 7).
  refusalKind: "throttling",
  accountLimits: {
    quotaSchema: apiGatewayQuotas,
    limits: {
      requestRate: ({ ratePerSec, burst }) => ({ ratePerSec, burst }),
    },
  },
  actions: { invoke: { limit: "requestRate", serviceTime: "overhead" } },
  caches: apiGatewayCaches,
});
