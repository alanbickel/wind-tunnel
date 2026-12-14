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
  memberIds: ["fn", "fn-batch"],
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
  memberIds: ["fn", "fn-batch"],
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

const limits = [workers, slots, bucket, consumers];
const flow = { peakQueueDepth: 5, queueDepth: 5 };

/** A run whose every second leaves the account's limits all used. */
const accountsRun = accountRun([1, 2, 3].map(() => ({ fn: flow, limits })));

/** The same limits, and the same flow, as limits of fn itself. */
const componentRun = accountRun(
  [1, 2, 3].map(() => ({ fn: { ...flow, limits }, limits: [] })),
);

// These three detectors say what happened at one component: a held limit
// of its own, its drained bucket, the messages waiting for it. An account's
// limits are shared, so what they cause is told at the account's refusals
// (limit-refused), and these leave them alone.
describe.each<[string, Detector]>([
  ["waiting-holds-limit", waitingHoldsLimitDetector(catalog)],
  ["bucket-drained", bucketDrainedDetector(catalog)],
  ["backlog", backlogDetector(catalog)],
])("%s with an account's limits", (_name, detector) => {
  // Fails if the run can't make the detector fire: a finding on the same
  // limits as fn's own proves the account case below isn't empty for want
  // of another condition.
  it("finds something at the same limits when fn has them", () => {
    expect(detector.detect(componentRun)).not.toEqual([]);
  });

  // Fails if the detector reads `reportedLimits`, not `componentLimits`:
  // it would put a finding on a component, with a limit it doesn't have.
  it("finds nothing at limits no component has", () => {
    expect(detector.detect(accountsRun)).toEqual([]);
  });
});
