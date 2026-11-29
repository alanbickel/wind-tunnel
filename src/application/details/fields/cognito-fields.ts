import type { TypeFields } from "../field-descriptor";
import { ASSUMED_EDGE_EVIDENCE } from "./edge-fields";

export const cognitoFields: TypeFields = {
  type: "cognito",
  purpose: "a user pool; refuses sign-ins and refreshes over its rate.",
  category: "security-and-identity",
  fields: [
    {
      key: "userAuthenticationPerSec",
      label: "Sign-in and refresh rate",
      unit: "requests/s",
      kind: "number",
      range: { min: 0, minExclusive: true, max: undefined },
      help: "Sign-ins and token refreshes a second, together, before Cognito answers TooManyRequestsException: the UserAuthentication quota, 120 by default. You can raise it, and pay for the rate above 120. In AWS every user pool in the account and Region shares it; here each component has its own (COG-1).",
      evidence: { level: "documented", fidelityId: "COG-1" },
    },
    {
      key: "signInLatency",
      label: "Sign-in latency",
      unit: "ms",
      kind: "distribution",
      help: "How long Cognito takes to answer a sign-in its rate allows, all its calls together. AWS publishes no figure; one user measured 200–300 ms a call (COG-5).",
      evidence: { level: "assumption", fidelityId: "COG-5" },
    },
    {
      key: "refreshLatency",
      label: "Refresh latency",
      unit: "ms",
      kind: "distribution",
      help: "How long Cognito takes to answer a token refresh its rate allows. AWS publishes no figure; a refresh checks no password, so it's assumed faster than a sign-in (COG-5).",
      evidence: { level: "assumption", fidelityId: "COG-5" },
    },
  ],
  edgeEvidence: ASSUMED_EDGE_EVIDENCE,
};
