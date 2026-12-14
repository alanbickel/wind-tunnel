import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../components/aws";
import { simulateWithMetrics } from "../metrics/metrics-collector";
import {
  accountLimitIn,
  componentIn,
} from "../metrics/testing/snapshot-lookups";
import type { Component, Project, Workflow } from "../model/project";
import { simulate } from "./create-simulation";
import type {
  AccountSample,
  ConcurrencyLimitSample,
} from "./simulation-events";

// Two Lambda functions in one account group, each the root of its own
// workflow, called in equal measure. The account's concurrency is what the
// run reports, once, for both (ADR-0027 decision 6.1).

const constant = (valueMs: number) => ({ kind: "constant", valueMs });

const fn = (id: string, computeMs: number): Component => ({
  id,
  type: "lambda",
  name: id,
  config: {
    coldStart: constant(0),
    idleTimeoutSec: 600,
    computeTime: constant(computeMs),
  },
});

const workflow = (id: string, componentId: string): Workflow => ({
  id,
  name: id,
  root: { id: `${id}-invoke`, componentId, action: "invoke" },
});

/** Functions `a` and `b` in the group `shared`, with this Lambda concurrency. */
function project(opts: {
  concurrency: number;
  computeMs: number;
  requestsPerSec: number;
}): Project {
  return {
    id: "p",
    name: "P",
    architecture: {
      components: [fn("a", opts.computeMs), fn("b", opts.computeMs)],
      edges: [],
      accountGroups: [
        {
          id: "shared",
          name: "Shared",
          componentIds: ["a", "b"],
          quotas: { lambda: { concurrency: opts.concurrency } },
        },
      ],
    },
    workflows: [workflow("wa", "a"), workflow("wb", "b")],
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
        profile: [{ atMs: 0, requestsPerSec: opts.requestsPerSec }],
      },
    ],
  };
}

const registry = createAwsComponentRegistry();

describe("an account's limits in a run", () => {
  // Fails if a refusal by the account's concurrency isn't counted by the
  // limit, is counted by the bucket too, or the members' rejections and the
  // limit's refusals stop adding up: every one of the two functions'
  // `throttled` rejections is one refusal by the account's concurrency.
  it("counts the account's refusals, which equal its members' rejections", () => {
    // 50 calls a second, 500 ms each, would hold 25 slots; the account has 3.
    const { totals } = simulateWithMetrics({
      project: project({ concurrency: 3, computeMs: 500, requestsPerSec: 50 }),
      workloadId: "load",
      registry,
    });
    const a = componentIn(totals, "a");
    const b = componentIn(totals, "b");
    const limit = (name: string) =>
      accountLimitIn(totals, { accountId: "shared", name });

    expect(a.rejected).toBeGreaterThan(0);
    expect(b.rejected).toBeGreaterThan(0);
    expect(limit("concurrency").refused).toBe(a.rejected + b.rejected);
    // The bucket (30 a second, 30 at the start) isn't what refused.
    expect(limit("requestRate").refused).toBe(0);
    for (const member of [a, b]) {
      expect(member.arrivals).toBe(
        member.completed + member.failed + member.rejected + member.inProgress,
      );
    }
  });

  // Fails if an account's peak is read only at ticks, not after every call
  // into a member: the slots fill and empty between the ticks, which are a
  // second apart for invocations of 100 ms.
  it("tracks an account's peak between ticks", () => {
    const events: AccountSample[] = [];
    simulate({
      project: project({
        concurrency: 100,
        computeMs: 100,
        requestsPerSec: 40,
      }),
      workloadId: "load",
      registry,
      tickMs: 1_000,
      observer: (e) => {
        if (e.kind === "metrics-tick") events.push(...e.accounts);
      },
    });
    const concurrency = events.map((account) => {
      const limit = account.limits.find((l) => l.name === "concurrency");
      if (limit?.kind !== "concurrency") throw new Error("no concurrency");
      return limit satisfies ConcurrencyLimitSample;
    });
    expect(events.map((a) => [a.accountId, a.type])).toEqual(
      events.map(() => ["shared", "lambda"]),
    );
    expect(concurrency).toHaveLength(5);
    expect(Math.max(...concurrency.map((c) => c.peakInUse))).toBeGreaterThan(
      Math.max(...concurrency.map((c) => c.inUse)),
    );
    for (const c of concurrency)
      expect(c.peakInUse).toBeGreaterThanOrEqual(c.inUse);
  });

  // Fails if a function that reserves concurrency is listed among the
  // members taking from the account's shared limits, or one that doesn't
  // is left out.
  it("lists as members only the functions that take from the account", () => {
    const base = project({
      concurrency: 1_000,
      computeMs: 100,
      requestsPerSec: 10,
    });
    const [a, b] = base.architecture.components;
    if (a === undefined || b === undefined) throw new Error("no functions");
    const { totals } = simulateWithMetrics({
      project: {
        ...base,
        architecture: {
          ...base.architecture,
          components: [
            a,
            { ...b, config: { ...b.config, reservedConcurrency: 5 } },
          ],
        },
      },
      workloadId: "load",
      registry,
    });
    const limits = totals.accounts["shared"]?.limits ?? [];
    expect(limits.length).toBeGreaterThan(0);
    for (const limit of limits) expect(limit.memberIds).toEqual(["a"]);
  });
});
