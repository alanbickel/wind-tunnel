import { z } from "zod";
import { oneSecondOf } from "../../behaviors/token-bucket";
import { distributionSchema } from "../../random/distribution";
import type { RefuseWhenFull } from "../component-behavior";
import { rateLimitedServiceDefinition } from "../rate-limited-service";
import { AWS_EDGE_DEFAULTS } from "./edge-defaults";

const verifiedPermissionsConfig = z.object({
  /** `IsAuthorized` requests a second the policy store serves before `ThrottlingException`. */
  isAuthorizedPerSec: z.number().positive(),
  /** `IsAuthorizedWithToken` requests a second, likewise: its own quota. */
  isAuthorizedWithTokenPerSec: z.number().positive(),
  /** How long a decision takes, for an `IsAuthorized` its rate allows. */
  isAuthorizedLatency: distributionSchema,
  /** How long a decision takes, for an `IsAuthorizedWithToken` its rate allows. */
  isAuthorizedWithTokenLatency: distributionSchema,
});
export type VerifiedPermissionsConfig = z.infer<
  typeof verifiedPermissionsConfig
>;

/** Rejects a request over a rate, as Verified Permissions' `ThrottlingException`. */
const THROTTLED: RefuseWhenFull = { kind: "refuse", reason: "throttled" };

/**
 * Amazon Verified Permissions: one policy store. `IsAuthorized` and
 * `IsAuthorizedWithToken` each take from a token bucket of their own, then a
 * latency drawn for the action. Over a rate, Verified Permissions answers
 * `ThrottlingException`.
 *
 * Each bucket holds one second of requests and starts full (AVP-1), since AWS
 * documents no burst. A decision takes the same time whatever the policies
 * and entities (AVP-2), and a Deny is served like an Allow (AVP-4). Batches
 * (AVP-3), policy management (AVP-5), and an identity source (AVP-6) aren't
 * modeled. See
 * docs/design/fidelity/verified-permissions/verified-permissions-fidelity.md.
 */
export const verifiedPermissionsDefinition = rateLimitedServiceDefinition({
  type: "verified-permissions",
  displayName: "Verified Permissions",
  configSchema: verifiedPermissionsConfig,
  defaultConfig: {
    isAuthorizedPerSec: 200,
    isAuthorizedWithTokenPerSec: 200,
    // Assumptions: AWS publishes no latency (AVP-2).
    isAuthorizedLatency: { kind: "lognormal", medianMs: 10, p99Ms: 40 },
    isAuthorizedWithTokenLatency: {
      kind: "lognormal",
      medianMs: 12,
      p99Ms: 50,
    },
  },
  edgeDefaults: AWS_EDGE_DEFAULTS,
  refusal: THROTTLED,
  // A ThrottlingException, which the SDKs class as throttling.
  refusalKind: "throttling",
  limits: {
    isAuthorizedRate: ({ isAuthorizedPerSec }) =>
      oneSecondOf(isAuthorizedPerSec),
    isAuthorizedWithTokenRate: ({ isAuthorizedWithTokenPerSec }) =>
      oneSecondOf(isAuthorizedWithTokenPerSec),
  },
  actions: {
    "is-authorized": {
      limit: "isAuthorizedRate",
      serviceTime: "isAuthorizedLatency",
    },
    "is-authorized-with-token": {
      limit: "isAuthorizedWithTokenRate",
      serviceTime: "isAuthorizedWithTokenLatency",
    },
  },
});
