import type { ConfigFieldDescriptor, TypeFields } from "../field-descriptor";
import { ASSUMED_EDGE_EVIDENCE } from "./edge-fields";

/** A query's time, on a `read` or `write` step; `kind` says which. */
function queryTime(kind: string): ConfigFieldDescriptor {
  return {
    key: "queryTime",
    label: "Query time",
    unit: "ms",
    kind: "distribution",
    help: `How long ${kind} holds a query thread, not counting its wait. It depends on the query and the graph, so each step gives its own. AWS publishes no figure; the default is a short lookup from a client in the same VPC. It doesn't grow with load or a cold cache (NEP-3).`,
    evidence: { level: "assumption", fidelityId: "NEP-3" },
  };
}

export const neptuneFields: TypeFields = {
  type: "neptune",
  purpose:
    "a graph database instance; queues queries for its threads, and refuses them once its line is full.",
  category: "data",
  fields: [
    {
      key: "queryThreads",
      label: "Query threads",
      unit: "queries",
      kind: "whole-number",
      range: { min: 1, minExclusive: false, max: undefined },
      help: "How many queries the instance runs at once: 2 per vCPU of its instance class, so 4 for a large. Other queries wait, first in, first out, in a line of 8,192 that AWS fixes; past it they're refused with ThrottlingException. A larger instance class has more threads (NEP-1).",
      evidence: { level: "documented", fidelityId: "NEP-1" },
    },
  ],
  requestFields: {
    read: [queryTime("a read")],
    write: [queryTime("a write")],
  },
  edgeEvidence: ASSUMED_EDGE_EVIDENCE,
};
