import type { TypeFields } from "../field-descriptor";
import { ASSUMED_EDGE_EVIDENCE } from "./edge-fields";

export const cognitoFields: TypeFields = {
  type: "cognito",
  purpose: "a user pool; refuses sign-ins and refreshes over its rate.",
  category: "security-and-identity",
  fields: [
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
