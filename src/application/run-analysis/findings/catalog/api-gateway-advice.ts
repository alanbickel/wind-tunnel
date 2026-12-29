import type { Fix } from "../finding";
import { say } from "../message";
import type { TypeAdvice } from "./type-advice";

// A failed authorizer's advice is about the architecture around the
// authorizer; the limit that refused inside it brings its own type's
// advice (Lambda's, for a throttled authorizer function). Neither fix
// mentions the cache's hit ratio: that's a setting of the model, not of
// AWS. AWS links checked 2026-12-16.

const AUTHORIZER_CACHE: Fix = {
  scope: "aws",
  message: say`Look at the authorizer's failure, in brackets, for what refused. Then turn the authorizer's result cache on, or lengthen its TTL (300 s by default, up to 3,600 s): a cached answer skips the authorizer's invocation and everything it calls, so fewer requests reach what refused.`,
  claim: {
    kind: "documented",
    title: "Configure an API Gateway Lambda authorizer",
    url: "https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html",
  },
  fidelityIds: ["APIGW-6"],
  about: "authorizer-cache",
};

const AUTHORIZER_CONCURRENCY: Fix = {
  scope: "aws",
  message: say`If the authorizer's function was throttled, give it reserved concurrency: no other function can use it, so the handlers it shares the account with can't take its slots, and every request needs it before any handler runs.`,
  claim: {
    kind: "documented",
    title: "Configuring reserved concurrency",
    url: "https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html",
  },
  fidelityIds: [],
};

export const apiGatewayAdvice: TypeAdvice = {
  type: "api-gateway",
  limits: {},
  reasons: {
    "authorizer-failed": {
      fixes: [AUTHORIZER_CACHE, AUTHORIZER_CONCURRENCY],
      learnMore: undefined,
    },
  },
  kinds: {},
  wording: {
    reasons: {
      throttled: { long: "throttled", short: "throttled" },
      "authorizer-failed": {
        long: "authorizer-failed",
        short: "authorizer-failed",
      },
    },
    limits: {
      requestRate: { long: "requestRate", short: "requestRate" },
    },
  },
};
