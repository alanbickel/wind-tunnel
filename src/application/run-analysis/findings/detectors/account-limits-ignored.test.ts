import { describe, expect, it } from "vitest";
import type { AccountLimitUse } from "../../../../domain/metrics/metrics-snapshot";
import { createFindingsCatalog } from "../catalog/create-findings-catalog";
import type { Detector } from "../detector";
import { accountRun } from "../testing/account-run";
import { backlogDetector } from "./backlog";
import { bucketDrainedDetector } from "./bucket-drained";
import { waitingHoldsLimitDetector } from "./waiting-holds-limit";

const catalog = createFindingsCatalog();

/** An account's `workers` that make work wait and hold its `slots`, all held. */
const workers: AccountLimitUse = {
  type: "lambda",
  kind: "concurrency",
  name: "workers",
  whenFull: { kind: "wait", holds: "slots" },
  limit: 2,
  current: 2,
  peak: 2,
  refused: 0,
};

/** The `slots` they hold, all held. */
const slots: AccountLimitUse = {
  ...workers,
  name: "slots",
  whenFull: { kind: "refuse", reason: "full" },
};

/** An account's bucket that drained at once, and refused. */
const bucket: AccountLimitUse = {
  type: "lambda",
  kind: "rate",
  name: "requestRate",
  whenFull: { kind: "refuse", reason: "throttled" },
  limit: 100,
  current: 100,
  peak: 100,
  ratePerSec: 10,
  takenPerSec: 500,
  refused: 4,
};

/** An account's limit that makes work wait and holds nothing, all held. */
const consumers: AccountLimitUse = {
  ...workers,
  name: "consumers",
  whenFull: { kind: "wait", holds: undefined },
};

/** A run whose every second leaves the account's limits all used. */
const run = accountRun(
  [1, 2, 3].map(() => ({
    fn: { peakQueueDepth: 5, queueDepth: 5 },
    limits: [workers, slots, bucket, consumers],
  })),
);

// These three detectors say what happened at one component: a held limit
// of its own, its drained bucket, the messages waiting for it. An account's
// limits are shared, so what they cause is told at the account's refusals
// (limit-refused), and these leave them alone. Each fails if a detector
// reads an account's limit as a component's, which would put a finding on a
// component, with a limit it doesn't have.
describe.each<[string, Detector]>([
  ["waiting-holds-limit", waitingHoldsLimitDetector(catalog)],
  ["bucket-drained", bucketDrainedDetector(catalog)],
  ["backlog", backlogDetector(catalog)],
])("%s with an account's limits", (_name, detector) => {
  it("finds nothing at limits no component has", () => {
    expect(detector.detect(run)).toEqual([]);
  });
});
