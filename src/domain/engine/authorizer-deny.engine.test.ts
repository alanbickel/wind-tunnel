import { describe, expect, it } from "vitest";
import {
  cachedProject,
  cachedRegistry as registry,
  type CachedProjectInput,
} from "../components/testing/cached-project";
import type { EdgeRetry, Project } from "../model/project";
import { simulate } from "./create-simulation";
import type { Failure, SimulationEvent } from "./simulation-events";

// An authorizer step that denies (ADR-0029 decision 2): `pool` calls the
// test denier as its authorizer step, through its own cache, then `after`.
// Nothing real denies yet, so the denier is the only producer of a deny.

const THREE_ATTEMPTS: EdgeRetry = {
  maxAttempts: 3,
  backoff: "none",
  baseDelayMs: 1,
};

/** What a run did, counted from its events. */
interface DenyRun {
  readonly events: readonly SimulationEvent[];
  readonly arrivalsAt: (componentId: string) => number;
  /** Visits to the component that completed, and didn't fail. */
  readonly completedAt: (componentId: string) => number;
  /** Each request's failure, or undefined for a success. */
  readonly outcomes: readonly (Failure | undefined)[];
  readonly hits: number;
  readonly misses: number;
}

function run(project: Project): DenyRun {
  const events: SimulationEvent[] = [];
  simulate({
    project,
    workloadId: "load",
    registry,
    observer: (event) => events.push(event),
  });
  const at = (kind: string, componentId: string) =>
    events.filter(
      (e) =>
        e.kind === kind && "componentId" in e && e.componentId === componentId,
    );
  const lookups = events.filter((e) => e.kind === "cache-lookup");
  return {
    events,
    arrivalsAt: (id) => at("component-arrived", id).length,
    completedAt: (id) =>
      at("component-finished", id).filter(
        (e) => e.kind === "component-finished" && e.failure === undefined,
      ).length,
    outcomes: events
      .filter((e) => e.kind === "workflow-finished")
      .map((e) => e.failure),
    hits: lookups.filter((e) => e.hit).length,
    misses: lookups.filter((e) => !e.hit).length,
  };
}

const denied = (input: Partial<CachedProjectInput> = {}): Project =>
  cachedProject({ cache: {}, target: "denier", ...input });

/**
 * `denied(input)` behind `front`, a worker pool that calls `pool` along
 * an edge that retries, so a test can see whether `pool`'s deny is retried.
 */
function behindFront(input: Partial<CachedProjectInput> = {}): Project {
  const project = denied(input);
  const [pool] = project.architecture.components;
  const [workflow] = project.workflows;
  if (pool === undefined || workflow === undefined) throw new Error("Empty");
  return {
    ...project,
    architecture: {
      ...project.architecture,
      components: [
        ...project.architecture.components,
        { ...pool, id: "front", name: "Front" },
      ],
      edges: [
        ...project.architecture.edges,
        {
          id: "front->pool",
          from: "front",
          to: "pool",
          latencyMs: 1,
          timeoutMs: 1_000,
          retry: THREE_ATTEMPTS,
        },
      ],
    },
    workflows: [
      {
        ...workflow,
        root: {
          id: "front-invoke",
          componentId: "front",
          action: "invoke",
          calls: [workflow.root],
        },
      },
    ],
  };
}

const DENIED_AT_POOL: Failure = { componentId: "pool", reason: "denied" };

describe("an authorizer step that denies", () => {
  // Fails if a deny lets `pool` carry on to `after`, or fails the request
  // anywhere but at `pool`, or as anything but `denied`.
  it("fails every request at the calling component as denied, which never reaches its next call", () => {
    const counts = run(denied());

    expect(counts.outcomes.length).toBeGreaterThan(0);
    expect(counts.outcomes.every((f) => f !== undefined)).toBe(true);
    expect(new Set(counts.outcomes.map((f) => JSON.stringify(f)))).toEqual(
      new Set([JSON.stringify(DENIED_AT_POOL)]),
    );
    expect(counts.arrivalsAt("after")).toBe(0);
  });

  // Fails if a deny is answered as a failure at the denier, so its visit
  // counts as failed, or its edge retries it: with three attempts allowed,
  // each request would then reach the denier three times.
  it("counts the deny as completed at the authorizer, and its edge doesn't retry it", () => {
    const counts = run(denied({ targetRetry: THREE_ATTEMPTS }));

    expect(counts.arrivalsAt("denier")).toBe(counts.arrivalsAt("pool"));
    expect(counts.completedAt("denier")).toBe(counts.arrivalsAt("denier"));
    expect(
      counts.events.some(
        (e) => e.kind === "edge-attempt-failed" && e.edgeId === "pool->denier",
      ),
    ).toBe(false);
  });

  // Fails if `denied` is given a retryable kind (transient, say, like the
  // engine's other failures): `front`'s edge would then try `pool` again,
  // so `pool` would see up to three arrivals per request.
  it("is non-retryable, so the calling component's own caller doesn't retry it", () => {
    const counts = run(behindFront());
    const failedAtPool = counts.events.filter(
      (e) => e.kind === "edge-attempt-failed" && e.edgeId === "front->pool",
    );

    expect(counts.arrivalsAt("pool")).toBe(counts.arrivalsAt("front"));
    expect(failedAtPool.length).toBe(counts.arrivalsAt("front"));
    expect(failedAtPool.every((e) => !("retryAtMs" in e))).toBe(true);
  });

  // Fails if a cache entry doesn't keep the deny, so a hit allows the
  // request and `pool` goes on to `after`, or if a deny isn't stored at
  // all, so nothing hits.
  it("denies again on a cache hit, without reaching the authorizer", () => {
    const counts = run(denied({ cache: { ttlSeconds: 5, hitRatio: 0.8 } }));

    expect(counts.hits).toBeGreaterThan(0);
    expect(counts.arrivalsAt("denier")).toBe(counts.misses);
    expect(counts.arrivalsAt("after")).toBe(0);
    expect(counts.outcomes.every((f) => f?.reason === "denied")).toBe(true);
  });

  // Fails if the engine takes a deny from a step that isn't an authorizer
  // step, rather than throwing on the broken invariant.
  it("makes the engine throw when it comes from a step that isn't an authorizer step", () => {
    expect(() => run(denied({ targetRole: null }))).toThrow(
      /denied step "guarded", which isn't an authorizer step/,
    );
  });
});
