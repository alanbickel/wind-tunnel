import { describe, expect, it } from "vitest";
import { ComponentRegistryMap } from "../components/component-registry-map";
import {
  itemStoreDefinition,
  refuserDefinition,
  workerPoolDefinition,
} from "../components/testing/fake-definitions";
import type {
  Component,
  Edge,
  EdgeRetry,
  Project,
  StepCache,
} from "../model/project";
import { simulate } from "./create-simulation";
import { buildTopology } from "./project-topology";
import type { CacheLookupEvent, SimulationEvent } from "./simulation-events";

// A guarded call is looked up in its owner's cache before its first attempt
// (ADR-0028). The worker pool `pool` owns the cache and makes two calls: the
// guarded one to `target`, then an unguarded one to `after`.

const registry = new ComponentRegistryMap()
  .register(workerPoolDefinition)
  .register(itemStoreDefinition)
  .register(refuserDefinition);

const NO_RETRIES: EdgeRetry = {
  maxAttempts: 1,
  backoff: "none",
  baseDelayMs: 0,
};

const components: readonly Component[] = [
  {
    id: "pool",
    type: "test-worker-pool",
    name: "Pool",
    config: { workers: 10_000, serviceTime: { kind: "constant", valueMs: 1 } },
  },
  {
    id: "store",
    type: "test-item-store",
    name: "Store",
    config: { writeMs: 2 },
  },
  {
    id: "after",
    type: "test-item-store",
    name: "After",
    config: { writeMs: 2 },
  },
  {
    id: "refuser",
    type: "test-refuser",
    name: "Refuser",
    config: { reason: "busy" },
  },
];

interface ProjectInput {
  readonly cache: Omit<StepCache, "ownerId">;
  /** The guarded call's component: `store` succeeds, `refuser` always fails. */
  readonly target?: "store" | "refuser";
  readonly targetRetry?: EdgeRetry;
  readonly requestsPerSec?: number;
  readonly durationMs?: number;
  readonly seed?: number;
}

const edge = (to: string, retry: EdgeRetry = NO_RETRIES): Edge => ({
  id: `pool->${to}`,
  from: "pool",
  to,
  latencyMs: 1,
  timeoutMs: 1_000,
  retry,
});

function project(input: ProjectInput): Project {
  const target = input.target ?? "store";
  return {
    id: "p",
    name: "Cached",
    architecture: {
      components: [...components],
      edges: [edge(target, input.targetRetry), edge("after")],
      accountGroups: [],
    },
    workflows: [
      {
        id: "main",
        name: "Main",
        root: {
          id: "root",
          componentId: "pool",
          action: "invoke",
          calls: [
            {
              id: "guarded",
              componentId: target,
              action: "read",
              cache: { ownerId: "pool", ...input.cache },
            },
            { id: "after-call", componentId: "after", action: "write" },
          ],
        },
      },
    ],
    workloads: [
      {
        id: "load",
        name: "Load",
        durationMs: input.durationMs ?? 20_000,
        seed: input.seed ?? 1,
        mix: [{ workflowId: "main", weight: 1 }],
        profile: [{ atMs: 0, requestsPerSec: input.requestsPerSec ?? 20 }],
      },
    ],
  };
}

/** What a run did: its lookups, and the arrivals and requests to count them against. */
interface RunCounts {
  readonly lookups: CacheLookupEvent[];
  readonly hits: number;
  readonly misses: number;
  readonly arrivalsAt: (componentId: string) => number;
  readonly workflowsFinished: number;
  readonly failedWorkflows: number;
}

function run(input: ProjectInput): RunCounts {
  const events: SimulationEvent[] = [];
  simulate({
    project: project(input),
    workloadId: "load",
    registry,
    observer: (event) => events.push(event),
  });
  const lookups = events.filter((e) => e.kind === "cache-lookup");
  const finished = events.filter((e) => e.kind === "workflow-finished");
  return {
    lookups,
    hits: lookups.filter((e) => e.hit).length,
    misses: lookups.filter((e) => !e.hit).length,
    arrivalsAt: (componentId) =>
      events.filter(
        (e) => e.kind === "component-arrived" && e.componentId === componentId,
      ).length,
    workflowsFinished: finished.length,
    failedWorkflows: finished.filter((e) => e.failure !== undefined).length,
  };
}

describe("a guarded call in a run", () => {
  // Fails if a hit still sends an attempt to the guarded component, or if a
  // hit doesn't settle the call, so the caller never makes its next call.
  it("answers a hit without reaching the guarded component, and the caller carries on", () => {
    const counts = run({ cache: { ttlSeconds: 5, hitRatio: 0.8 } });

    expect(counts.hits).toBeGreaterThan(0);
    expect(counts.arrivalsAt("store")).toBe(counts.misses);
    expect(counts.arrivalsAt("after")).toBe(counts.lookups.length);
    expect(counts.arrivalsAt("pool")).toBe(counts.lookups.length);
    expect(counts.failedWorkflows).toBe(0);
  });

  // Fails if a retry looks the cache up again, or if an attempt that's
  // retried stores an entry: with every attempt refused, each miss's call
  // is three attempts, and nothing is ever stored, so nothing hits.
  it("stores nothing for a failed call, and doesn't look up again on a retry", () => {
    const counts = run({
      cache: { ttlSeconds: 5, hitRatio: 0.8 },
      target: "refuser",
      targetRetry: { maxAttempts: 3, backoff: "none", baseDelayMs: 1 },
    });

    expect(counts.lookups.length).toBeGreaterThan(0);
    expect(counts.hits).toBe(0);
    expect(counts.arrivalsAt("refuser")).toBe(3 * counts.misses);
    expect(counts.lookups.some((e) => !e.hit && e.miss === "expired")).toBe(
      false,
    );
  });

  // Fails if a cache that's off still looks up, or answers any call.
  it.each([
    ["a hit ratio of 0", { ttlSeconds: 300, hitRatio: 0 }],
    ["a TTL of 0", { ttlSeconds: 0, hitRatio: 0.9 }],
    ["the defaults (a ratio of 0)", {}],
  ])("makes every call, with no lookups, for %s", (_name, cache) => {
    const counts = run({ cache });

    expect(counts.lookups).toEqual([]);
    expect(counts.arrivalsAt("store")).toBe(counts.arrivalsAt("pool"));
    expect(counts.arrivalsAt("store")).toBeGreaterThan(0);
  });

  // Fails if the key count isn't calibrated to the ratio set (ADR-0028
  // decision 2.2), so the steady share drifts from it. 40/s, a 1 s TTL, and
  // 0.8 give 10 keys, whose steady share is exactly 0.8; the 10 cold misses
  // and the in-flight ones (a 6 ms call) lower it a little. Over 200 TTLs,
  // seeds 1 to 10 gave 0.793 to 0.799, at most 0.0072 from the ratio set, so
  // a tolerance of 0.015, about twice that, holds the calibration without
  // pinning one seed's number. A key count off by one (9 or 11) moves the
  // steady share to 0.816 or 0.784, outside it.
  it.each([1, 2, 3])(
    "hits about the ratio set over a long steady run (seed %i)",
    (seed) => {
      const counts = run({
        cache: { ttlSeconds: 1, hitRatio: 0.8 },
        requestsPerSec: 40,
        durationMs: 200_000,
        seed,
      });

      const share = counts.hits / counts.lookups.length;

      expect(Math.abs(share - 0.8)).toBeLessThan(0.015);
    },
  );

  // Fails if a cache's keys come from a stream other than its own seeded
  // one, such as a shared or unseeded source.
  it("gives the same lookups for the same seed", () => {
    const input = { cache: { ttlSeconds: 2, hitRatio: 0.5 }, seed: 9 };

    expect(run(input).lookups).toEqual(run(input).lookups);
  });

  // Fails if a miss's cause isn't one of the three, so cold + expired +
  // in-flight would no longer add up to the misses.
  it("tags each miss cold, expired, or in flight", () => {
    const counts = run({ cache: { ttlSeconds: 1, hitRatio: 0.5 } });
    const misses = counts.lookups.filter((e) => !e.hit);
    const byCause = (cause: string) =>
      misses.filter((e) => e.miss === cause).length;

    expect(byCause("cold") + byCause("expired") + byCause("in-flight")).toBe(
      counts.misses,
    );
    expect(byCause("cold")).toBeGreaterThan(0);
    expect(byCause("expired")).toBeGreaterThan(0);
  });
});

describe("a guarded call's plan", () => {
  const planOf = (input: ProjectInput) => {
    const built = project(input);
    const workload = built.workloads[0];
    if (workload === undefined) throw new Error("No workload");
    return buildTopology({
      project: built,
      registry,
      random: () => ({ next: () => 0 }),
      workload,
    }).guardedCallPlans;
  };

  // Fails if the plan leaves out the owner's default TTL, the planned rate,
  // or the key count ADR-0028 decision 2.2 works out: 10/s, 300 s, and 0.9
  // give 333 keys.
  it("fills in the owner's defaults and works out the key count", () => {
    expect(planOf({ cache: { hitRatio: 0.9 }, requestsPerSec: 10 })).toEqual([
      {
        stepId: "guarded",
        ownerId: "pool",
        workflowId: "main",
        settings: { ttlSeconds: 300, hitRatio: 0.9 },
        plannedRequestsPerSec: 10,
        keyCount: 333,
        state: "caching",
      },
    ]);
  });

  // Fails if a cache that's off is dropped from the plans, or if the two
  // zeros aren't told apart (ADR-0028 decision 2.5); a TTL of 0 wins.
  it.each([
    [{ ttlSeconds: 0, hitRatio: 0.9 }, "disabled"],
    [{ ttlSeconds: 300 }, "no-hit-ratio"],
    [{ ttlSeconds: 0, hitRatio: 0 }, "disabled"],
  ] as const)("keeps an off cache %o as %s, with no keys", (cache, state) => {
    const [plan] = planOf({ cache });

    expect(plan?.state).toBe(state);
    expect(plan?.keyCount).toBeUndefined();
  });
});
