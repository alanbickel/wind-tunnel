import type { TypeFields } from "../field-descriptor";
import { ASSUMED_EDGE_EVIDENCE } from "./edge-fields";

export const verifiedPermissionsFields: TypeFields = {
  type: "verified-permissions",
  purpose: "a policy store; throttles authorization requests over its rates.",
  category: "security-and-identity",
  fields: [
    {
      key: "isAuthorizedPerSec",
      label: "IsAuthorized rate",
      unit: "requests/s",
      kind: "number",
      range: { min: 0, minExclusive: true, max: undefined },
      help: "IsAuthorized requests a second the policy store serves before Verified Permissions answers ThrottlingException: 200 by default per policy store, and you can request more in Service Quotas. IsAuthorizedWithToken has its own rate. The bucket holds one second of requests (AVP-1).",
      evidence: { level: "documented", fidelityId: undefined },
    },
    {
      key: "isAuthorizedWithTokenPerSec",
      label: "IsAuthorizedWithToken rate",
      unit: "requests/s",
      kind: "number",
      range: { min: 0, minExclusive: true, max: undefined },
      help: "IsAuthorizedWithToken requests a second the policy store serves before ThrottlingException: 200 by default per policy store, apart from IsAuthorized's. A Lambda authorizer set up by Verified Permissions makes these calls. The bucket holds one second of requests (AVP-1).",
      evidence: { level: "documented", fidelityId: undefined },
    },
    {
      key: "isAuthorizedLatency",
      label: "IsAuthorized latency",
      unit: "ms",
      kind: "distribution",
      help: "How long a decision takes, for a request its rate allows. AWS publishes no figure, or whether it grows with the policies in the store or the entities in the request (AVP-2).",
      evidence: { level: "assumption", fidelityId: "AVP-2" },
    },
    {
      key: "isAuthorizedWithTokenLatency",
      label: "IsAuthorizedWithToken latency",
      unit: "ms",
      kind: "distribution",
      help: "How long a decision takes, for a request its rate allows. AWS publishes no figure; it also checks the token's signature and claims, so it's assumed a little slower (AVP-2).",
      evidence: { level: "assumption", fidelityId: "AVP-2" },
    },
  ],
  edgeEvidence: ASSUMED_EDGE_EVIDENCE,
};
