import type { Fix } from "../finding";
import { say } from "../message";
import type { TypeAdvice } from "./type-advice";

// No template uses Neptune, so no run backs an Observed claim: every fix is
// Documented, from the sources of its fidelity profile. AWS links checked
// 2026-11-29.

const LARGER_INSTANCE: Fix = {
  scope: "aws",
  message: say`Move to a larger instance class: each vCPU gives the instance 2 more query threads. The line behind the threads is 8,192 whatever the size, so it doesn't grow.`,
  claim: {
    kind: "documented",
    title: "Neptune instance types",
    url: "https://docs.aws.amazon.com/neptune/latest/userguide/instance-types.html",
  },
  fidelityIds: ["NEP-1"],
};

const READ_REPLICA: Fix = {
  scope: "wind-tunnel",
  message: say`Add a read replica as another Neptune component and point the read steps at it: the replica has threads and a line of its own. Neptune doesn't spread queries across replicas, so the application does.`,
  claim: {
    kind: "documented",
    title: "Neptune DB clusters and instances",
    url: "https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-db-clusters.html",
  },
  fidelityIds: ["NEP-5"],
};

const SHORTER_QUERIES: Fix = {
  scope: "aws",
  message: say`Make the queries shorter: a thread is held for the whole query, so a query that takes half as long lets the threads serve twice as many a second. Check that the buffer cache hit rate is high, since a miss reads from storage.`,
  claim: {
    kind: "documented",
    title: "Neptune basic operational guidelines",
    url: "https://docs.aws.amazon.com/neptune/latest/userguide/best-practices-general-basic.html",
  },
  fidelityIds: ["NEP-3"],
};

export const neptuneAdvice: TypeAdvice = {
  type: "neptune",
  limits: {
    queryThreads: {
      fixes: [LARGER_INSTANCE, READ_REPLICA, SHORTER_QUERIES],
      learnMore: undefined,
    },
  },
  reasons: {},
  kinds: {},
  wording: {
    reasons: {
      throttled: { long: "throttled", short: "throttled" },
    },
    limits: {
      queryThreads: { long: "queryThreads", short: "queryThreads" },
    },
  },
};
