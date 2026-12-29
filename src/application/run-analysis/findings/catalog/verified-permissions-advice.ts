import type { Fix } from "../finding";
import { say } from "../message";
import type { TypeAdvice } from "./type-advice";

// No template uses Verified Permissions, so no run backs an Observed claim:
// every fix is Documented, from the sources of its fidelity profile. AWS
// links checked 2026-11-29.

const RAISE_THE_QUOTA: Fix = {
  scope: "aws",
  message: say`Raise the quota: request a higher rate for this API in Service Quotas. The quotas are per policy store, and IsAuthorized and IsAuthorizedWithToken have one each, so raising one doesn't raise the other.`,
  claim: {
    kind: "documented",
    title: "Quotas for Amazon Verified Permissions",
    url: "https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html",
  },
  fidelityIds: ["AVP-1"],
};

const CACHE_DECISIONS: Fix = {
  scope: "aws",
  message: say`Cache decisions in the Lambda authorizer: the authorizer's cache answers a repeat request without calling Verified Permissions (120 seconds by default for an API-linked policy store), so a cached decision saves both the Lambda invocation and the call.`,
  claim: {
    kind: "documented",
    title: "Policy stores linked to an API and a user pool",
    url: "https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/policy-stores_api-userpool.html",
  },
  fidelityIds: ["AVP-1"],
  about: "authorizer-cache",
};

const SDKS_RETRY_THROTTLING: Fix = {
  scope: "aws",
  message: say`Look for ThrottlingException in latency, not only in errors: the AWS SDKs retry it as a throttling error, three attempts by default, so a request may only be slower. Give the calling edge the AWS SDK standard retries to see it here.`,
  claim: {
    kind: "documented",
    title: "AWS SDKs retry behavior",
    url: "https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html",
  },
  fidelityIds: ["ENG-2"],
};

const LEARN_MORE =
  "an-authorizer-that-asks-verified-permissions-caps-your-api-at-200-requests-a-second";

const FIXES = [RAISE_THE_QUOTA, CACHE_DECISIONS, SDKS_RETRY_THROTTLING];

export const verifiedPermissionsAdvice: TypeAdvice = {
  type: "verified-permissions",
  limits: {
    isAuthorizedRate: { fixes: FIXES, learnMore: LEARN_MORE },
    isAuthorizedWithTokenRate: { fixes: FIXES, learnMore: LEARN_MORE },
  },
  reasons: {},
  kinds: {},
  wording: {
    reasons: {
      throttled: { long: "throttled", short: "throttled" },
    },
    limits: {
      isAuthorizedRate: {
        long: "isAuthorizedRate",
        short: "isAuthorizedRate",
      },
      isAuthorizedWithTokenRate: {
        long: "isAuthorizedWithTokenRate",
        short: "isAuthorizedWithTokenRate",
      },
    },
  },
};
