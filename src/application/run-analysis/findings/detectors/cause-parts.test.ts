import { describe, expect, it } from "vitest";
import { accountConcurrency, accountRun } from "../testing/account-run";
import { refusalOf, refusalReasons } from "./cause-parts";
import type { FailureCause } from "./failure-causes";

/** fn's throttled requests, in both seconds of the run. */
const throttled: FailureCause = {
  cause: "fn: throttled",
  componentId: "fn",
  reason: "throttled",
  failed: 6,
  bySource: new Map([["checkout", 6]]),
  seconds: [0, 1],
  worst: { index: 0, failed: 3 },
};

/** Two seconds in which the group's concurrency is full and refuses. */
const run = accountRun(
  [0, 1].map(() => ({
    fn: { arrivals: 9, peakInProgress: 7 },
    fnBatch: { arrivals: 4, peakInProgress: 3 },
    limits: [accountConcurrency(10, 3)],
  })),
);
const causes = {
  requests: [throttled],
  refusedRequests: [throttled],
  deliveries: [],
};

describe("cause-parts at an account's limit", () => {
  // Fails if a component's rejections aren't explained by the concurrency
  // it shares with its account, or the reason loses the account or a
  // member's share.
  it("gives the account's limit, and each member's share, as the reason", () => {
    const refusal = refusalOf(throttled, { run, causes });
    expect(refusal?.limits.map((l) => l.ref)).toEqual([
      { accountId: "prod", type: "lambda", name: "concurrency" },
    ]);
    expect(refusalReasons(throttled, refusal)[0]).toEqual({
      kind: "account-limit-held-all",
      componentId: "fn",
      account: {
        accountId: "prod",
        accountName: "Prod",
        type: "lambda",
        name: "concurrency",
      },
      limit: 10,
      coverage: { secondsOut: 2, secondsFailing: 2 },
      members: [
        { componentId: "fn", started: 18, peakInProgress: 7 },
        { componentId: "fn-batch", started: 8, peakInProgress: 3 },
      ],
    });
  });
});
