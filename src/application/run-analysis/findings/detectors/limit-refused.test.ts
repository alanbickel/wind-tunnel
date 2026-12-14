import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../../../domain/components/aws";
import type { LambdaConfig } from "../../../../domain/components/aws/lambda";
import { simulateWithMetrics } from "../../../../domain/metrics/metrics-collector";
import type { Project } from "../../../../domain/model/project";
import { sampleRecord } from "../../../testing/sample-record";
import type { RunSoFar } from "../../run-so-far";
import { createDetectors } from "../create-detectors";
import { findRun } from "../find-run";
import type { FindingNode } from "../order-findings";
import type { Statement } from "../phrase";
import type { AccountLimitHeldAllStatement } from "./limit-refused-phrases";

/** A function that holds a slot for a second per request. */
const slow: LambdaConfig = {
  coldStart: { kind: "constant", valueMs: 1 },
  idleTimeoutSec: 600,
  computeTime: { kind: "constant", valueMs: 1_000 },
};

/**
 * Two functions behind the API, in one account group whose concurrency is
 * 10: at 20 requests a second each needs about 20 slots, so the account's
 * concurrency refuses while its request rate (100 a second) has room.
 */
function projectOf(
  accountGroups: Project["architecture"]["accountGroups"],
  requestsPerSec = 20,
) {
  const { architecture, workflows, workloads } = sampleRecord.project;
  const fnTwo = {
    id: "fn-batch",
    type: "lambda",
    name: "Batch function",
    config: slow,
  };
  const project: Project = {
    ...sampleRecord.project,
    architecture: {
      ...architecture,
      components: [
        ...architecture.components.map((c) =>
          c.id === "fn" ? { ...c, config: slow } : c,
        ),
        fnTwo,
      ],
      edges: [
        ...architecture.edges,
        {
          id: "api-fn-batch",
          from: "api",
          to: "fn-batch",
          latencyMs: 1,
          timeoutMs: 29_000,
          retry: { maxAttempts: 1, backoff: "none", baseDelayMs: 0 },
        },
      ],
      accountGroups,
    },
    workflows: workflows.map((w) => ({
      ...w,
      root: {
        ...w.root,
        calls: [
          { id: "fn-invoke", componentId: "fn", action: "invoke" as const },
          {
            id: "fn-batch-invoke",
            componentId: "fn-batch",
            action: "invoke" as const,
          },
        ],
      },
    })),
    workloads: workloads.map((w) => ({
      ...w,
      profile: [{ atMs: 0, requestsPerSec }],
    })),
  };
  return project;
}

function runOf(project: Project): RunSoFar {
  const { snapshots } = simulateWithMetrics({
    project,
    workloadId: "steady",
    registry: createAwsComponentRegistry(),
  });
  return { project, workloadId: "steady", snapshots };
}

function flatten(nodes: readonly FindingNode[]): FindingNode["finding"][] {
  return nodes.flatMap((n) => [n.finding, ...flatten(n.causes)]);
}

/** The statements, of the kinds named, that the run's findings give. */
function statementsOf(run: RunSoFar, kinds: readonly string[]) {
  return flatten(findRun(run, createDetectors()).findings)
    .flatMap((f) => f.reasons)
    .filter((r) => kinds.includes(r.kind));
}

const ACCOUNT_KINDS = ["account-limit-held-all", "account-bucket-ran-out"];

function isAccountStatement(
  statement: Statement,
): statement is AccountLimitHeldAllStatement {
  return statement.kind === "account-limit-held-all";
}

describe("limit-refused at an account's limit", () => {
  // Fails if a refusal by the account's concurrency isn't worded as the
  // account's, doesn't name the group, or leaves out either function's share.
  it("names the group and each function's share when its concurrency refuses", () => {
    const run = runOf(
      projectOf([
        {
          id: "prod",
          name: "Prod",
          componentIds: ["fn", "fn-batch"],
          quotas: { lambda: { concurrency: 10 } },
        },
      ]),
    );
    const statements = statementsOf(run, ACCOUNT_KINDS);
    expect(statements.length).toBeGreaterThan(0);
    for (const statement of statements) {
      expect(statement).toMatchObject({
        kind: "account-limit-held-all",
        account: {
          accountId: "prod",
          accountName: "Prod",
          type: "lambda",
          name: "concurrency",
        },
        limit: 10,
      });
    }
    const members = statements.flatMap((s) =>
      isAccountStatement(s) ? s.members : [],
    );
    expect(members.length).toBeGreaterThan(0);
    expect(members.map((m) => m.componentId)).toEqual(
      members.map((_, i) => (i % 2 === 0 ? "fn" : "fn-batch")),
    );
    for (const m of members) {
      expect(m.started).toBeGreaterThan(0);
      expect(m.peakInProgress).toBeGreaterThan(0);
    }
  });

  // Fails if the implicit account isn't called "the default account".
  it("calls the implicit account the default account", () => {
    // The default quota is 1,000 slots: two functions at 600 a second each
    // for a second need about 1,200.
    const run = runOf(projectOf([], 600));
    const statements = statementsOf(run, ACCOUNT_KINDS);
    expect(statements.length).toBeGreaterThan(0);
    const first = statements.find(isAccountStatement);
    expect(first?.account).toMatchObject({
      accountId: "implicit-account",
      accountName: "the default account",
    });
  });
});
