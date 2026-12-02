import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../../../domain/components/aws";
import type { LambdaConfig } from "../../../../domain/components/aws/lambda";
import { simulateWithMetrics } from "../../../../domain/metrics/metrics-collector";
import {
  accountLimitIn,
  componentIn,
} from "../../../../domain/metrics/testing/snapshot-lookups";
import type { Project } from "../../../../domain/model/project";
import { sampleRecord } from "../../../testing/sample-record";
import { createDetectors } from "../create-detectors";
import { findRun } from "../find-run";
import type { FindingNode } from "../order-findings";
import type { RunSoFar } from "../../run-so-far";

/**
 * A 2 ms function that calls nothing, in an account with concurrency 10,
 * so a request rate of 100 a second, sent 300 requests a second: it needs
 * about 1 of its 10 slots, but only a third of the requests get a token. A
 * 1 ms cold start keeps the first invocations from filling the slots.
 */
const fn: LambdaConfig = {
  coldStart: { kind: "constant", valueMs: 1 },
  idleTimeoutSec: 600,
  computeTime: { kind: "constant", valueMs: 2 },
};

const project: Project = {
  ...sampleRecord.project,
  architecture: {
    ...sampleRecord.project.architecture,
    components: sampleRecord.project.architecture.components.map((c) =>
      c.id === "fn" ? { ...c, config: fn } : c,
    ),
    accountGroups: [
      {
        id: "account",
        name: "Account",
        componentIds: ["fn"],
        quotas: { lambda: { concurrency: 10 } },
      },
    ],
  },
  workflows: sampleRecord.project.workflows.map((w) => ({
    ...w,
    root: {
      ...w.root,
      calls: [{ id: "fn-invoke", componentId: "fn", action: "invoke" }],
    },
  })),
  workloads: sampleRecord.project.workloads.map((w) => ({
    ...w,
    profile: [{ atMs: 0, requestsPerSec: 300 }],
  })),
};

function runOf(): RunSoFar {
  const { snapshots } = simulateWithMetrics({
    project,
    workloadId: "steady",
    registry: createAwsComponentRegistry(),
  });
  return { project, workloadId: "steady", snapshots };
}

/** Every finding, with the causes beneath each, in order. */
function flatten(nodes: readonly FindingNode[]): FindingNode["finding"][] {
  return nodes.flatMap((n) => [n.finding, ...flatten(n.causes)]);
}

describe("Lambda's request rate in a run's findings", () => {
  // Fails if Lambda stops limiting its request rate (nothing fails), or the
  // account's bucket stops counting the refusals while its concurrency has
  // room, so the run can't say which limit refused.
  it("refuses at the account's request rate while its concurrency has room", () => {
    const { snapshots } = runOf();
    const peakSlots = Math.max(
      ...snapshots.map(
        (s) =>
          accountLimitIn(s, { accountId: "account", name: "concurrency" }).peak,
      ),
    );
    expect(peakSlots).toBeLessThan(10);
    const rejected = snapshots.reduce(
      (sum, s) => sum + componentIn(s, "fn").rejected,
      0,
    );
    const refused = (name: string) =>
      snapshots.reduce(
        (sum, s) =>
          sum + accountLimitIn(s, { accountId: "account", name }).refused,
        0,
      );
    expect(rejected).toBeGreaterThan(0);
    expect(refused("requestRate")).toBe(rejected);
    expect(refused("concurrency")).toBe(0);
  });

  // Findings read component limits only until they name an account's
  // (#365 part 3), so a throttle at fn has no limit to cite here.
  // Fails if a finding at fn names a limit, which a component no longer has.
  it("cites no limit for a throttle by the account, until findings name accounts", () => {
    const atFn = flatten(findRun(runOf(), createDetectors()).findings).filter(
      (f) => f.key.componentId === "fn",
    );
    expect(atFn.length).toBeGreaterThan(0);
    for (const finding of atFn) {
      expect(finding.limitNames).toEqual([]);
    }
  });

  // #365 part 3 restores what this test checked: the findings name
  // requestRate, with its fix and Learn more
  // ("fast-lambda-functions-hit-a-request-rate-limit-before-concurrency",
  // fidelity LMB-1 and LMB-10), not concurrency.
  it.todo("names requestRate, with a fix, while concurrency has room");
});
