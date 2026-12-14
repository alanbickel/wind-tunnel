import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../components/aws";
import type { MissCause } from "../engine/call-cache";
import type { GuardedCallPlan } from "../engine/guarded-calls";
import type { SimulationEvent } from "../engine/simulation-events";
import { IMPLICIT_ACCOUNT_ID, type Edge, type Project } from "../model/project";
import { limitExhausted } from "./limit-exhausted";
import {
  MetricsCollector,
  simulateWithMetrics,
  type MetricsSnapshot,
} from "./metrics-collector";
import type { CacheMetrics, RateLimitUse } from "./metrics-snapshot";
import {
  accountLimitIn,
  cacheIn,
  componentIn,
  limitIn,
  workflowIn,
} from "./testing/snapshot-lookups";

// api -> fn -> db with constant timings, 1 ms edges, light load: every
// request takes api 10 + (1 + fn 20 + (1 + db 15 + 1) + 1) = 49 ms.

const constant = (valueMs: number) => ({ kind: "constant", valueMs });

const edge = (from: string, to: string, timeoutMs = 1_000): Edge => ({
  id: `${from}->${to}`,
  from,
  to,
  latencyMs: 1,
  timeoutMs,
  retry: { maxAttempts: 2, backoff: "none", baseDelayMs: 0 },
});

/** An API Gateway account's quotas, which the "edge" group holds. */
interface ApiQuotas {
  readonly ratePerSec: number;
  readonly burst: number;
}

/** The account the API is in: "edge" when it's given quotas, else the implicit one. */
const EDGE = "edge";

function project({
  queryMs = 15,
  dbTimeoutMs = 1_000,
  apiQuotas = undefined as ApiQuotas | undefined,
} = {}): Project {
  return {
    id: "p",
    name: "Test",
    architecture: {
      components: [
        {
          id: "api",
          type: "api-gateway",
          name: "API",
          config: { overhead: constant(10) },
        },
        {
          id: "fn",
          type: "lambda",
          name: "Function",
          config: {
            concurrency: 100,
            coldStart: constant(0),
            idleTimeoutSec: 600,
            computeTime: constant(20),
          },
        },
        {
          id: "db",
          type: "rds",
          name: "Database",
          config: {
            maxConnections: 90,
            queryWorkers: 16,
            queryTime: constant(queryMs),
          },
        },
      ],
      edges: [edge("api", "fn"), edge("fn", "db", dbTimeoutMs)],
      accountGroups:
        apiQuotas === undefined
          ? []
          : [
              {
                id: EDGE,
                name: "Edge",
                componentIds: ["api"],
                quotas: { "api-gateway": { ...apiQuotas } },
              },
            ],
    },
    workflows: [
      {
        id: "get",
        name: "Get",
        root: {
          id: "api-invoke",
          componentId: "api",
          action: "invoke",
          calls: [
            {
              id: "fn-invoke",
              componentId: "fn",
              action: "invoke",
              calls: [{ id: "db-read", componentId: "db", action: "read" }],
            },
          ],
        },
      },
    ],
    workloads: [
      {
        id: "light",
        name: "Light",
        durationMs: 3_000,
        seed: 1,
        mix: [{ workflowId: "get", weight: 1 }],
        profile: [{ atMs: 0, requestsPerSec: 5 }],
      },
    ],
  };
}

/** API Gateway's request rate, which the API's account reports, not the API. */
function apiRateIn(
  snapshot: MetricsSnapshot,
  accountId: string = IMPLICIT_ACCOUNT_ID,
): RateLimitUse {
  const limit = snapshot.accounts[accountId]?.limits.find(
    (l) => l.type === "api-gateway" && l.name === "requestRate",
  );
  if (limit?.kind !== "rate") {
    throw new Error(`No API Gateway request rate in ${accountId}`);
  }
  return limit;
}

/** Throttles: a one-token bucket refills in 50 ms. */
const SMALL_API = { ratePerSec: 20, burst: 1 };

const run = (p: Project) =>
  simulateWithMetrics({
    project: p,
    workloadId: "light",
    registry: createAwsComponentRegistry(),
  });

describe("simulateWithMetrics", () => {
  it("snapshots every second, and the snapshots add up to the totals", () => {
    const events: SimulationEvent[] = [];
    const result = simulateWithMetrics({
      project: project(),
      workloadId: "light",
      registry: createAwsComponentRegistry(),
      observer: (e) => events.push(e),
    });
    expect(result.snapshots.map((s) => [s.startMs, s.endMs])).toEqual([
      [0, 1_000],
      [1_000, 2_000],
      [2_000, 3_000],
    ]);
    const sum = (pick: (s: (typeof result.snapshots)[number]) => number) =>
      result.snapshots.reduce((total, s) => total + pick(s), 0);
    const { totals } = result;
    expect(totals.workflows["get"]?.started).toBe(
      events.filter((e) => e.kind === "workflow-started").length,
    );
    expect(sum((s) => s.workflows["get"]?.started ?? 0)).toBe(
      totals.workflows["get"]?.started,
    );
    expect(sum((s) => s.components["db"]?.arrivals ?? 0)).toBe(
      totals.components["db"]?.arrivals,
    );
    expect(sum((s) => s.components["fn"]?.counters["coldStarts"] ?? 0)).toBe(
      totals.components["fn"]?.counters["coldStarts"],
    );
    expect(totals.components["fn"]?.counters["coldStarts"]).toBeGreaterThan(0);
  });

  it("reports latency per component and end to end", () => {
    const { totals } = run(project());
    const get = workflowIn(totals, "get");
    const db = componentIn(totals, "db");
    expect(get.failed).toBe(0);
    expect(get.latency?.p50Ms).toBeCloseTo(49, 6);
    expect(get.latency?.p99Ms).toBeCloseTo(49, 6);
    // fn: 20 ms of its own, plus 1 + 15 + 1 waiting on db.
    expect(componentIn(totals, "fn").latency?.p99Ms).toBeCloseTo(37, 6);
    expect(db.latency?.p99Ms).toBeCloseTo(15, 6);
  });

  // Fails if a window's rate flow stops counting the tokens taken in it
  // (API Gateway takes one per request it admits, from its account's
  // bucket), or if the totals stop taking each limit's highest peak, latest
  // use, and busiest flow.
  it("reports each limit's use per window, and the run's peak in the totals", () => {
    const { snapshots, totals } = run(project());
    const apiRates = snapshots.map((s) => apiRateIn(s));
    for (const [index, snapshot] of snapshots.entries()) {
      const api = componentIn(snapshot, "api");
      expect(apiRates[index]?.takenPerSec).toBe(api.arrivals - api.rejected);
    }
    const apiTotal = apiRateIn(totals);
    expect(apiTotal).toMatchObject({ limit: 5_000, ratePerSec: 10_000 });
    expect(apiTotal.peak).toBe(Math.max(...apiRates.map((r) => r.peak)));
    expect(apiTotal.current).toBe(apiRates.at(-1)?.current);
    expect(apiTotal.takenPerSec).toBe(
      Math.max(...apiRates.map((r) => r.takenPerSec)),
    );

    const connections = snapshots.map((s) =>
      limitIn(componentIn(s, "db"), "connections"),
    );
    const dbTotal = limitIn(componentIn(totals, "db"), "connections");
    expect(dbTotal).toMatchObject({
      kind: "concurrency",
      limit: 90,
      current: 0,
    });
    expect(dbTotal.peak).toBe(Math.max(...connections.map((c) => c.peak)));
    expect(dbTotal.peak).toBeGreaterThan(0);
  });

  // Fails if a rate's flow is the count in the window rather than per second.
  it("reports the flow per second, also for a short last window", () => {
    const { snapshots } = simulateWithMetrics({
      project: project(),
      workloadId: "light",
      registry: createAwsComponentRegistry(),
      untilMs: 2_500,
    });
    const last = snapshots.at(-1);
    if (last === undefined) throw new Error("no snapshots");
    expect([last.startMs, last.endMs]).toEqual([2_000, 2_500]);
    const api = componentIn(last, "api");
    expect(api.arrivals).toBeGreaterThan(0);
    expect(apiRateIn(last).takenPerSec).toBe((api.arrivals - api.rejected) * 2);
  });

  // Fails if a rate limit's peak is read only at ticks, not after every
  // request (e.g. with `trackLimitPeaks` emptied). Some throttled second must
  // have a full bucket at both its ticks, where a peak read at ticks is 0.
  // A request costs one token here, so it's refused only once the bucket
  // holds less than one: a throttled second's peak use is above limit − 1.
  it("shows a bucket drawn below one request's cost in every second that throttled", () => {
    // A one-token bucket refills in 50 ms, so it's usually full by a tick.
    const { snapshots } = run(project({ apiQuotas: SMALL_API }));
    const buckets = snapshots.map((s) => apiRateIn(s, EDGE));
    const throttled = snapshots.flatMap((s, index) =>
      componentIn(s, "api").rejected > 0 ? [index] : [],
    );
    const fullAtBothTicks = throttled.filter(
      (index) =>
        (buckets[index - 1]?.current ?? 0) === 0 &&
        buckets[index]?.current === 0,
    );
    expect(fullAtBothTicks.length).toBeGreaterThan(0);
    for (const index of throttled) {
      const bucket = buckets[index];
      expect(bucket?.peak).toBeGreaterThan((bucket?.limit ?? 0) - 1);
    }
    for (const bucket of buckets) {
      expect(bucket.current).toBeGreaterThanOrEqual(0);
      expect(bucket.current).toBeLessThanOrEqual(bucket.peak);
      expect(bucket.peak).toBeLessThanOrEqual(bucket.limit);
    }
  });

  // Fails if a window's `refused` is the running total rather than its
  // own, or the totals' isn't the sum of the windows'. API Gateway rejects
  // only for its bucket, so its refusals are its rejections.
  it("counts a bucket's refusals in the second they happen, and sums them in the totals", () => {
    const { snapshots, totals } = run(project({ apiQuotas: SMALL_API }));
    const refused = snapshots.map((s) => apiRateIn(s, EDGE).refused);
    const rejected = snapshots.map((s) => componentIn(s, "api").rejected);
    expect(refused).toEqual(rejected);
    expect(rejected.filter((count) => count > 0).length).toBeGreaterThan(1);
    const total = apiRateIn(totals, EDGE);
    expect(total.refused).toBe(componentIn(totals, "api").rejected);
    expect(limitExhausted(total)).toBe(true);
  });

  it("counts a timeout once, where it happened, and groups failures by cause", () => {
    const { totals } = run(project({ queryMs: 50, dbTimeoutMs: 10 }));
    const get = totals.workflows["get"];
    const requests = get?.started ?? 0;
    expect(requests).toBeGreaterThan(5);
    // Both edges allow 2 attempts: each request invokes fn twice, and each
    // invocation tries db twice. All of db's attempts time out; fn answers
    // well within its own timeout, so it has none. The workflow ends at about
    // 90 ms, so even the last request is answered before the run ends.
    expect(totals.components["db"]?.timeouts).toBe(4 * requests);
    expect(totals.components["fn"]?.timeouts).toBe(0);
    expect(totals.components["fn"]?.failed).toBe(2 * requests);
    expect(get?.failures).toEqual({ "db: timeout": requests });
    expect(get?.latency).toBeUndefined();
  });
});

/** The test project with `fn` in a group whose Lambda quota is `concurrency`. */
function groupedProject(concurrency: number): Project {
  const base = project();
  return {
    ...base,
    architecture: {
      ...base.architecture,
      accountGroups: [
        {
          id: "prod",
          name: "Prod",
          componentIds: ["fn"],
          quotas: { lambda: { concurrency } },
        },
      ],
    },
  };
}

describe("account limits in a snapshot", () => {
  // Fails if ungrouped functions aren't under the implicit account's fixed
  // ID, a group's aren't under the group's, or a limit isn't tagged with its
  // component type.
  it("keys each account's limits by its ID, tagged with the type", () => {
    const implicit = run(project()).totals;
    expect(Object.keys(implicit.accounts)).toEqual([IMPLICIT_ACCOUNT_ID]);
    const grouped = run(groupedProject(50)).totals;
    // The API stays in the implicit account.
    expect(Object.keys(grouped.accounts)).toEqual([
      "prod",
      IMPLICIT_ACCOUNT_ID,
    ]);

    const limits = grouped.accounts["prod"]?.limits ?? [];
    expect(limits.map((l) => [l.type, l.name, l.kind])).toEqual([
      ["lambda", "concurrency", "concurrency"],
      ["lambda", "requestRate", "rate"],
    ]);
    expect(limits[0]).toMatchObject({ limit: 50 });
  });

  // Fails if the function or the API reports its own copy of a limit it
  // takes from the account, or the account's limits are missing before a
  // tick.
  it("reports a shared limit on the account only, not on its members", () => {
    const { totals } = run(project());
    expect(componentIn(totals, "fn").limits).toEqual([]);
    expect(componentIn(totals, "api").limits).toEqual([]);
    expect(
      totals.accounts[IMPLICIT_ACCOUNT_ID]?.limits.map((l) => [l.type, l.name]),
    ).toEqual([
      ["api-gateway", "requestRate"],
      ["lambda", "concurrency"],
      ["lambda", "requestRate"],
    ]);
  });

  // Fails if a refusal by the account's concurrency isn't counted, or isn't
  // summed over the windows in the totals: with no concurrency every
  // invocation is refused there, so the limit's refusals are the function's
  // `throttled` rejections.
  it("counts the account's concurrency refusals, which add up to the members'", () => {
    const { snapshots, totals } = run(groupedProject(0));
    const limit = (s: MetricsSnapshot, name: string) =>
      accountLimitIn(s, { accountId: "prod", name });
    const fn = componentIn(totals, "fn");
    expect(fn.rejected).toBeGreaterThan(0);
    expect(limit(totals, "concurrency").refused).toBe(fn.rejected);
    expect(
      snapshots.reduce((sum, s) => sum + limit(s, "concurrency").refused, 0),
    ).toBe(fn.rejected);
    // Concurrency refuses before the bucket is touched, so the bucket refuses none.
    expect(limit(totals, "requestRate").refused).toBe(0);
  });
});

describe("MetricsCollector", () => {
  // Treats db as the queue: the collector counts whatever component an
  // event names.
  const finishedDelivery = (
    timeMs: number,
    failed: boolean,
  ): SimulationEvent => ({
    kind: "component-async-finished",
    timeMs,
    requestId: 0,
    componentId: "db",
    latencyMs: timeMs,
    ...(failed ? { failure: { componentId: "fn", reason: "throttled" } } : {}),
  });
  const tick = (
    timeMs: number,
    caches: readonly GuardedCallPlan[] = [],
  ): SimulationEvent => ({
    kind: "metrics-tick",
    timeMs,
    components: [],
    accounts: [],
    caches,
  });

  // Fails if a failed delivery isn't counted by its cause, if its cause is
  // counted again when the redelivery succeeds, or if the totals don't add
  // the windows' causes.
  it("counts a delivery that succeeds after failing once in each", () => {
    const collector = new MetricsCollector(project());
    for (const event of [
      finishedDelivery(500, true),
      tick(1_000),
      finishedDelivery(1_500, false),
      tick(2_000),
    ]) {
      collector.observe(event);
    }
    const deliveries = (snapshot: MetricsSnapshot | undefined) => {
      if (snapshot === undefined) throw new Error("missing snapshot");
      const { asyncFailed, asyncFailures, asyncSucceeded } = componentIn(
        snapshot,
        "db",
      );
      return { asyncFailed, asyncFailures, asyncSucceeded };
    };
    const [first, second] = collector.snapshots;
    expect(deliveries(first)).toEqual({
      asyncFailed: 1,
      asyncFailures: { "fn: throttled": 1 },
      asyncSucceeded: 0,
    });
    expect(deliveries(second)).toEqual({
      asyncFailed: 0,
      asyncFailures: {},
      asyncSucceeded: 1,
    });
    expect(deliveries(collector.totals())).toEqual({
      asyncFailed: 1,
      asyncFailures: { "fn: throttled": 1 },
      asyncSucceeded: 1,
    });
  });

  describe("a guarded call's cache", () => {
    const plan = (
      stepId: string,
      state: GuardedCallPlan["state"],
    ): GuardedCallPlan => ({
      stepId,
      ownerId: "api",
      workflowId: "read",
      componentId: "fn",
      settings: { ttlSeconds: 300, hitRatio: state === "caching" ? 0.9 : 0 },
      plannedRequestsPerSec: 10,
      keyCount: state === "caching" ? 333 : undefined,
      state,
    });
    // One that's off, which no lookup names, then the cached call.
    const plans = [plan("off", "no-hit-ratio"), plan("guarded", "caching")];
    const lookup = (timeMs: number, miss?: MissCause): SimulationEvent => ({
      kind: "cache-lookup",
      timeMs,
      requestId: 0,
      stepId: "guarded",
      ownerId: "api",
      workflowId: "read",
      ...(miss === undefined
        ? { hit: true as const }
        : { hit: false as const, miss }),
    });
    const run = () => {
      const collector = new MetricsCollector(project());
      for (const event of [
        lookup(100, "cold"),
        lookup(200, "in-flight"),
        lookup(300),
        tick(1_000, plans),
        lookup(1_100),
        lookup(1_200, "expired"),
        lookup(1_300),
        tick(2_000, plans),
      ]) {
        collector.observe(event);
      }
      return collector;
    };
    const counts = ({ lookups, hits, misses, missesBy }: CacheMetrics) => ({
      lookups,
      hits,
      misses,
      missesBy,
    });

    // Fails if a lookup, a hit, or a miss goes uncounted, if a miss isn't
    // counted by its cause, or if a window's counts leak into the next.
    it("counts each window's hits and misses, which add up to its lookups", () => {
      const [first, second] = run().snapshots.map((s) => cacheIn(s, "guarded"));
      if (first === undefined || second === undefined) {
        throw new Error("missing snapshot");
      }
      expect(counts(first)).toEqual({
        lookups: 3,
        hits: 1,
        misses: 2,
        missesBy: { cold: 1, expired: 0, inFlight: 1 },
      });
      expect(counts(second)).toEqual({
        lookups: 3,
        hits: 2,
        misses: 1,
        missesBy: { cold: 0, expired: 1, inFlight: 0 },
      });
      for (const cache of [first, second]) {
        const { cold, expired, inFlight } = cache.missesBy;
        expect(cache.hits + cache.misses).toBe(cache.lookups);
        expect(cold + expired + inFlight).toBe(cache.misses);
      }
    });

    // Fails if the totals don't add the windows' counts, or if a cache that's
    // off is left out or listed out of the plans' order.
    it("adds the windows into the run's totals, off caches listed", () => {
      const totals = run().totals();

      expect(totals.caches.map((c) => [c.stepId, c.state])).toEqual([
        ["off", "no-hit-ratio"],
        ["guarded", "caching"],
      ]);
      expect(counts(cacheIn(totals, "guarded"))).toEqual({
        lookups: 6,
        hits: 3,
        misses: 3,
        missesBy: { cold: 1, expired: 1, inFlight: 1 },
      });
      expect(cacheIn(totals, "off").lookups).toBe(0);
    });
  });
});
