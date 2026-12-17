import type { Fix } from "../finding";
import { say } from "../message";
import type { TypeAdvice } from "./type-advice";

// No template uses Cognito, so no run backs an Observed claim: every fix is
// Documented, from the sources of Cognito's fidelity profile. AWS links
// checked 2026-11-26.

const RAISE_THE_QUOTA: Fix = {
  scope: "aws",
  message: say`Raise the UserAuthentication quota: request a higher maximum in Service Quotas, then set the user pool's provisioned limit. You pay for the rate above 120 a second, and the quota is shared by every user pool in the account and Region, so their sign-ins count against it too. Wind Tunnel shares it among the Cognito components of an account group.`,
  claim: {
    kind: "documented",
    title: "Quotas in Amazon Cognito",
    url: "https://docs.aws.amazon.com/cognito/latest/developerguide/quotas.html",
  },
  fidelityIds: [],
};

const REFRESH_LESS_OFTEN: Fix = {
  scope: "aws",
  message: say`Refresh tokens less often: a refresh counts against the same quota as a sign-in, and a client refreshes about once per access token lifetime. A longer access token lifetime (1 hour by default, up to 1 day) means fewer refreshes, and leaves more of the rate for sign-ins.`,
  claim: {
    kind: "documented",
    title: "Refresh tokens",
    url: "https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html",
  },
  fidelityIds: ["COG-7"],
};

const SPREAD_SIGN_INS: Fix = {
  scope: "aws",
  message: say`Spread sign-ins out: the quota is a rate a second, with no documented burst over it, so a rush of users signing in at once is refused even when the hour's average is well under it. If the rush comes from your own clients, such as an app that signs everyone in again after a deploy, stagger them.`,
  claim: {
    kind: "documented",
    title: "Quotas in Amazon Cognito",
    url: "https://docs.aws.amazon.com/cognito/latest/developerguide/quotas.html",
  },
  fidelityIds: ["COG-2"],
};

const SDKS_RETRY_TOO_MANY_REQUESTS: Fix = {
  scope: "aws",
  message: say`Look for TooManyRequestsException in latency, not only in errors: the AWS SDKs retry it as a throttling error, three attempts by default, so a sign-in may only be slower. Give the calling edge the AWS SDK standard retries to see it here.`,
  claim: {
    kind: "documented",
    title: "AWS SDKs retry behavior",
    url: "https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html",
  },
  fidelityIds: ["ENG-2"],
};

export const cognitoAdvice: TypeAdvice = {
  type: "cognito",
  limits: {
    userAuthentication: {
      fixes: [
        RAISE_THE_QUOTA,
        REFRESH_LESS_OFTEN,
        SPREAD_SIGN_INS,
        SDKS_RETRY_TOO_MANY_REQUESTS,
      ],
      learnMore:
        "token-refreshes-share-cognitos-sign-in-quota-and-so-do-all-your-user-pools",
    },
  },
  reasons: {},
  kinds: {},
  wording: {
    reasons: {
      "too-many-requests": {
        long: "too-many-requests",
        short: "too-many-requests",
      },
    },
    limits: {
      userAuthentication: {
        long: "userAuthentication",
        short: "userAuthentication",
      },
    },
  },
};
