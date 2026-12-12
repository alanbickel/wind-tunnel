import type { TypeFields } from "../field-descriptor";
import { ASSUMED_EDGE_EVIDENCE } from "./edge-fields";

export const lambdaFields: TypeFields = {
  type: "lambda",
  purpose:
    "runs your code; throttles invocations over its account's concurrency.",
  category: "compute",
  fields: [
    {
      key: "coldStart",
      label: "Cold start",
      unit: "ms",
      kind: "distribution",
      help: "Extra time an invocation spends starting an execution environment when no warm one is free. It counts against concurrency. In AWS it runs from under 100 ms to over 1 s, by runtime, package size, and initialization code (LMB-6).",
      evidence: { level: "assumption", fidelityId: "LMB-6" },
    },
    {
      key: "idleTimeoutSec",
      label: "Idle timeout",
      unit: "s",
      kind: "number",
      range: { min: 0, minExclusive: false, max: undefined },
      help: "How long an idle execution environment stays warm; the next invocation after that pays a cold start. AWS has no such setting and doesn't publish the time; measurements put it at 5 to 15 minutes (LMB-5).",
      evidence: { level: "observed", fidelityId: "LMB-5" },
    },
    {
      key: "reservedConcurrency",
      label: "Reserved concurrency",
      unit: undefined,
      kind: "whole-number",
      range: { min: 0, minExclusive: false, max: undefined },
      help: "Concurrency set aside for this function alone, which also caps it. 0 throttles every invocation. Leave it empty to share what the account leaves unreserved.",
      evidence: { level: "documented", fidelityId: undefined },
      optional: { placeholder: "Unreserved" },
    },
    {
      key: "computeTime",
      label: "Compute time",
      unit: "ms",
      kind: "distribution",
      help: "The handler's own work in each invocation, not counting the calls it makes. In AWS, more memory brings more CPU, which can shorten it; memory size isn't modeled (LMB-7).",
      evidence: { level: "assumption", fidelityId: undefined },
    },
  ],
  edgeEvidence: ASSUMED_EDGE_EVIDENCE,
  quotaFields: {
    memberNoun: { one: "function", other: "functions" },
    fields: [
      {
        key: "concurrency",
        label: "Concurrency",
        unit: undefined,
        kind: "whole-number",
        range: { min: 0, minExclusive: false, max: undefined },
        help: "How many invocations can run at once across the account. Its Lambda functions share it, reservations included, and at least 100 stay unreserved. 0 throttles every invocation. AWS's default is 1,000.",
        evidence: { level: "documented", fidelityId: undefined },
      },
    ],
  },
};
