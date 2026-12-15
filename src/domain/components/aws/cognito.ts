import { z } from "zod";
import { oneSecondOf } from "../../behaviors/token-bucket";
import { distributionSchema } from "../../random/distribution";
import type { RefuseWhenFull } from "../component-behavior";
import { rateLimitedServiceDefinition } from "../rate-limited-service";
import { AWS_EDGE_DEFAULTS } from "./edge-defaults";

const cognitoConfig = z.object({
  /** How long Cognito takes to answer a sign-in its rate allows. */
  signInLatency: distributionSchema,
  /** How long Cognito takes to answer a token refresh its rate allows. */
  refreshLatency: distributionSchema,
});
export type CognitoConfig = z.infer<typeof cognitoConfig>;

/**
 * The account's Cognito quota per Region (ADR-0027), shared by every user
 * pool in it.
 */
const cognitoQuotas = z.strictObject({
  /**
   * Sign-ins and token refreshes a second, together, before
   * `TooManyRequestsException`: the `UserAuthentication` quota.
   */
  userAuthenticationPerSec: z.number().positive().default(120),
});

/** Rejects a request over the rate, as Cognito's `TooManyRequestsException`. */
const TOO_MANY_REQUESTS: RefuseWhenFull = {
  kind: "refuse",
  reason: "too-many-requests",
};

/**
 * Amazon Cognito: one user pool. Sign-ins and token refreshes take from one
 * token bucket, the `UserAuthentication` quota, then a latency drawn for
 * the action. Over the rate, Cognito answers `TooManyRequestsException`.
 *
 * AWS shares the quota among every user pool in the account and Region, so
 * the bucket is the account's (`accountLimits`), shared by every pool in it.
 * It holds one second of requests and starts full (COG-2), since AWS
 * documents no burst. A sign-in is one request, whatever its challenges
 * (COG-3), and only sign-in and refresh reach the pool (COG-8): a token is
 * checked without calling it.
 * See docs/design/fidelity/cognito/cognito-fidelity.md.
 */
export const cognitoDefinition = rateLimitedServiceDefinition({
  type: "cognito",
  displayName: "Cognito",
  configSchema: cognitoConfig,
  defaultConfig: {
    // Assumptions: AWS publishes no latency (COG-5).
    signInLatency: { kind: "lognormal", medianMs: 200, p99Ms: 800 },
    refreshLatency: { kind: "lognormal", medianMs: 100, p99Ms: 400 },
  },
  edgeDefaults: AWS_EDGE_DEFAULTS,
  refusal: TOO_MANY_REQUESTS,
  // A TooManyRequestsException, which the SDKs class as throttling.
  refusalKind: "throttling",
  accountLimits: {
    quotaSchema: cognitoQuotas,
    limits: {
      userAuthentication: ({ userAuthenticationPerSec }) =>
        oneSecondOf(userAuthenticationPerSec),
    },
  },
  // The calling component checks the token itself, so `check-token` isn't
  // one of `actions` (ADR-0029 decisions 1.3 and 1.4).
  authorizer: { action: "check-token", checkedByCaller: true },
  actions: {
    "sign-in": { limit: "userAuthentication", serviceTime: "signInLatency" },
    refresh: { limit: "userAuthentication", serviceTime: "refreshLatency" },
  },
});
