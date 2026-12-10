import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../components/aws";
import { simulateWithMetrics } from "../metrics/metrics-collector";
import {
  accountLimitIn,
  componentIn,
} from "../metrics/testing/snapshot-lookups";
import type { Component, Project, Workflow } from "../model/project";

// Two Cognito user pools in one account group, one signing users in and the
// other refreshing their tokens, each the root of its own workflow. Both draw
// on the account's one UserAuthentication bucket, and its refusals are
// counted once, at the pool that refused (ADR-0027 decision 6.1).

const constant = (valueMs: number) => ({ kind: "constant", valueMs });

const pool = (id: string): Component => ({
  id,
  type: "cognito",
  name: id,
  config: { signInLatency: constant(100), refreshLatency: constant(50) },
});

const workflow = (
  id: string,
  step: { componentId: string; action: "sign-in" | "refresh" },
): Workflow => ({ id, name: id, root: { id: `${id}-step`, ...step } });

/** Pools `a` (sign-in) and `b` (refresh) in the group `shared`. */
const project: Project = {
  id: "p",
  name: "P",
  architecture: {
    components: [pool("a"), pool("b")],
    edges: [],
    accountGroups: [
      {
        id: "shared",
        name: "Shared",
        componentIds: ["a", "b"],
        quotas: { cognito: { userAuthenticationPerSec: 20 } },
      },
    ],
  },
  workflows: [
    workflow("wa", { componentId: "a", action: "sign-in" }),
    workflow("wb", { componentId: "b", action: "refresh" }),
  ],
  workloads: [
    {
      id: "load",
      name: "Load",
      durationMs: 5_000,
      seed: 1,
      mix: [
        { workflowId: "wa", weight: 1 },
        { workflowId: "wb", weight: 1 },
      ],
      profile: [{ atMs: 0, requestsPerSec: 100 }],
    },
  ],
};

describe("a Cognito account's limit in a run", () => {
  // Fails if a pool's refusals are also counted by its own limit, or the
  // pools' rejections and the account limit's refusals stop adding up, or a
  // pool's arrivals stop adding up to its outcomes.
  it("counts each refusal once, at the pool that refused, and the totals add up", () => {
    const { totals } = simulateWithMetrics({
      project,
      workloadId: "load",
      registry: createAwsComponentRegistry(),
    });
    const a = componentIn(totals, "a");
    const b = componentIn(totals, "b");
    const limit = accountLimitIn(totals, {
      accountId: "shared",
      name: "userAuthentication",
    });

    // 50 a second to each pool against 20 a second for the account.
    expect(a.rejected).toBeGreaterThan(0);
    expect(b.rejected).toBeGreaterThan(0);
    expect(limit.refused).toBe(a.rejected + b.rejected);
    for (const member of [a, b]) {
      expect(member.arrivals).toBe(
        member.completed + member.failed + member.rejected + member.inProgress,
      );
    }
  });
});
