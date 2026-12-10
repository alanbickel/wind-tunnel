import type { TypeFields } from "../field-descriptor";
import { ASSUMED_EDGE_EVIDENCE } from "./edge-fields";

export const apiGatewayFields: TypeFields = {
  type: "api-gateway",
  purpose: "the front door; throttles requests over its account's rate.",
  category: "front-door",
  fields: [
    {
      key: "overhead",
      label: "Overhead",
      unit: "ms",
      kind: "distribution",
      help: "API Gateway's own time for each request, before it calls the integration. AWS doesn't publish it; CloudWatch's Latency minus IntegrationLatency shows yours (APIGW-4).",
      evidence: { level: "assumption", fidelityId: "APIGW-4" },
    },
  ],
  // A REST API's integration timeout of 29 s is documented (ENG-5).
  edgeEvidence: {
    ...ASSUMED_EDGE_EVIDENCE,
    timeoutMs: { level: "documented", fidelityId: "ENG-5" },
  },
};
