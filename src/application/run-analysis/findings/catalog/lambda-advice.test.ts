import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../../../domain/components/aws";
import type { LambdaConfig } from "../../../../domain/components/aws/lambda";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../../../domain/components/testing/authorizer-project";
import { simulateWithMetrics } from "../../../../domain/metrics/metrics-collector";
import {
  accountLimitIn,
  componentIn,
} from "../../../../domain/metrics/testing/snapshot-lookups";
import type { Project } from "../../../../domain/model/project";
import { messageText } from "../../../testing/sample-findings";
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

  // Fails if the findings at fn stop naming the account's requestRate (the
  // limit that refused), name concurrency (which has room), or lose the fix
  // and Learn more for a request rate that runs out before concurrency.
  it("names requestRate, with a fix, while concurrency has room", () => {
    const refused = flatten(
      findRun(runOf(), createDetectors()).findings,
    ).filter((f) => f.key.componentId === "fn" && f.limitNames.length > 0);
    expect(refused.length).toBeGreaterThan(0);
    for (const finding of refused) {
      expect(finding.limitNames).toEqual(["requestRate"]);
      expect(finding.fixes.length).toBeGreaterThan(0);
      expect(finding.learnMore).toBe(
        "fast-lambda-functions-hit-a-request-rate-limit-before-concurrency",
      );
    }
  });
});

describe("an authorizer Lambda's throttle in a run's findings", () => {
  /**
   * The API's authorizer Lambda and its handler share four slots, sent 40
   * requests a second, so the authorizer is throttled and the API fails
   * requests as authorizer-failed.
   */
  function authorizerRun(): RunSoFar {
    const project = authorizerProject(apiCalling(LAMBDA_AUTHORIZER, HANDLER), {
      requestsPerSec: 40,
      accountGroups: [
        {
          id: "one",
          name: "One",
          componentIds: ["auth-fn", "handler"],
          quotas: { lambda: { concurrency: 4 } },
        },
      ],
    });
    const { snapshots } = simulateWithMetrics({
      project,
      workloadId: "load",
      registry: authorizerRegistry(),
    });
    return { project, workloadId: "load", snapshots };
  }

  // Fails if the advice for a failed authorizer is looked up at the API
  // (whose type has none for Lambda's concurrency) rather than at the
  // authorizer Lambda whose limit refused.
  it("gives Lambda's advice for the account's concurrency, on the API's failed-requests finding", () => {
    const failed = flatten(
      findRun(authorizerRun(), createDetectors()).findings,
    ).find(
      (f) =>
        f.key.kind === "failed-requests" &&
        f.key.reason === "authorizer-failed (auth-fn: throttled)",
    );
    expect(failed?.key.componentId).toBe("api");
    expect(failed?.limitNames).toContain("concurrency");
    expect(failed?.fixes.length).toBeGreaterThan(0);
  });

  // Fails if the failed-requests finding for a failed authorizer leaves out
  // API Gateway's advice for `authorizer-failed`, or puts it after the
  // refusing limit's, or if a fix points at the cache's hit ratio, which is
  // a setting of the model, not of AWS.
  it("gives API Gateway's authorizer fixes first: the result cache, then reserved concurrency", () => {
    const failed = flatten(
      findRun(authorizerRun(), createDetectors()).findings,
    ).find((f) => f.key.reason === "authorizer-failed (auth-fn: throttled)");
    const texts = (failed?.fixes ?? []).map((f) => messageText(f.message));

    expect(texts[0]).toMatch(/result cache on, or lengthen its TTL/);
    expect(texts[1]).toMatch(/give it reserved concurrency/);
    expect(texts.join(" ")).not.toMatch(/hit ratio/i);
  });
});
