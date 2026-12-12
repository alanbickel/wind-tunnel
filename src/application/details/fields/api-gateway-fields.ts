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
  quotaFields: {
    memberNoun: { one: "API", other: "APIs" },
    fields: [
      {
        key: "ratePerSec",
        label: "Request rate",
        unit: "/s",
        kind: "number",
        range: { min: 0, minExclusive: true, max: undefined },
        help: "Steady requests a second the account's APIs can take together before API Gateway answers 429. Its APIs share it; no API has a lower limit of its own (APIGW-1). AWS's default is 10,000.",
        evidence: { level: "documented", fidelityId: "APIGW-1" },
      },
      {
        key: "burst",
        label: "Burst",
        unit: undefined,
        kind: "whole-number",
        range: { min: 1, minExclusive: false, max: undefined },
        help: "Requests that can arrive at once after a quiet period, across the account's APIs, which share it (APIGW-1). AWS's default is 5,000.",
        evidence: { level: "documented", fidelityId: "APIGW-1" },
      },
    ],
  },
};
