import { describe, expect, it } from "vitest";
import {
  cachedProject,
  cachedRegistry,
  type CachedProjectInput,
} from "../components/testing/cached-project";
import { simulateWithMetrics } from "../metrics/metrics-collector";
import type { CacheMetrics, MetricsRun } from "../metrics/metrics-collector";
import { cacheIn, componentIn } from "../metrics/testing/snapshot-lookups";

// A guarded call's cache in the run's metrics (ADR-0028 decision 4). The
// worker pool `pool` owns the cache of its call to `target`, the step
// `guarded`; only that step calls `target`.

function run(input: CachedProjectInput): MetricsRun {
  return simulateWithMetrics({
    project: cachedProject(input),
    workloadId: "load",
    registry: cachedRegistry,
  });
}

/** A cache's counts, without what describes it. */
const countsOf = ({ lookups, hits, misses, missesBy }: CacheMetrics) => ({
  lookups,
  hits,
  misses,
  ...missesBy,
});

// A 1 s TTL over a 20 s run expires entries, so all three sums have
// something in them.
const CACHING = { cache: { ttlSeconds: 1, hitRatio: 0.5 } };

describe("a guarded call's cache in the run's metrics", () => {
  // Fails if a snapshot drops what the plan says about the cache, or reads
  // it from the wrong place: 20/s, a 1 s TTL, and 0.5 give 20 keys.
  it("describes the cache as the run planned it", () => {
    const { totals } = run(CACHING);
    const { stepId, ownerId, workflowId, componentId } = cacheIn(
      totals,
      "guarded",
    );
    const { ttlSeconds, hitRatio, plannedRequestsPerSec, keyCount, state } =
      cacheIn(totals, "guarded");

    expect(totals.caches).toHaveLength(1);
    expect({ stepId, ownerId, workflowId, componentId }).toEqual({
      stepId: "guarded",
      ownerId: "pool",
      workflowId: "main",
      componentId: "store",
    });
    expect({ ttlSeconds, hitRatio, plannedRequestsPerSec, keyCount }).toEqual({
      ttlSeconds: 1,
      hitRatio: 0.5,
      plannedRequestsPerSec: 20,
      keyCount: 20,
    });
    expect(state).toBe("caching");
  });

  // Fails if the collector drops a lookup, counts a hit as a miss, or loses
  // a miss's cause, in any tick or in the totals.
  it("adds hits and misses up to lookups, and misses by cause up to misses", () => {
    const { snapshots, totals } = run(CACHING);
    const caches = [...snapshots, totals].map((s) => cacheIn(s, "guarded"));

    expect(cacheIn(totals, "guarded").hits).toBeGreaterThan(0);
    expect(cacheIn(totals, "guarded").missesBy.expired).toBeGreaterThan(0);
    for (const cache of caches) {
      const { cold, expired, inFlight } = cache.missesBy;
      expect(cache.hits + cache.misses).toBe(cache.lookups);
      expect(cold + expired + inFlight).toBe(cache.misses);
    }
  });

  // Fails if a tick's counts are lost or counted twice on their way into
  // the run's totals.
  it("adds the ticks' counts up to the run's totals", () => {
    const { snapshots, totals } = run(CACHING);
    const sum = snapshots
      .map((s) => countsOf(cacheIn(s, "guarded")))
      .reduce((a, b) => ({
        lookups: a.lookups + b.lookups,
        hits: a.hits + b.hits,
        misses: a.misses + b.misses,
        cold: a.cold + b.cold,
        expired: a.expired + b.expired,
        inFlight: a.inFlight + b.inFlight,
      }));

    expect(snapshots.length).toBe(20);
    expect(sum).toEqual(countsOf(cacheIn(totals, "guarded")));
  });

  // Fails if a hit is counted as an arrival at the guarded component, if a
  // retry looks the cache up again, or if the component's own totals stop
  // reconciling: its arrivals are the misses and their retries alone.
  it.each([
    ["a call that succeeds", { target: "store" }, 1],
    [
      "a refused call, tried 3 times",
      {
        target: "refuser",
        targetRetry: { maxAttempts: 3, backoff: "none", baseDelayMs: 1 },
      },
      3,
    ],
  ] as const)(
    "counts only misses and their retries as the component's arrivals, for %s",
    (_name, change, attemptsPerCall) => {
      const { totals } = run({ ...CACHING, ...change });
      const cache = cacheIn(totals, "guarded");
      const target = componentIn(totals, change.target);

      expect(cache.lookups).toBeGreaterThan(0);
      expect(target.arrivals).toBe(attemptsPerCall * cache.misses);
      expect(target.arrivals).toBe(
        target.completed + target.failed + target.rejected + target.inProgress,
      );
    },
  );

  // Fails if a cache that's off is left out of a tick, isn't told apart by
  // its state, looks up, or answers a call: every call reaches the store.
  it.each([
    ["a TTL of 0", { ttlSeconds: 0, hitRatio: 0.9 }, "disabled"],
    ["a hit ratio of 0", { ttlSeconds: 300, hitRatio: 0 }, "no-hit-ratio"],
  ] as const)(
    "lists a cache with %s, with no lookups, and makes every call",
    (_name, cache, state) => {
      const { snapshots, totals } = run({ cache });

      for (const snapshot of [...snapshots, totals]) {
        const metrics = cacheIn(snapshot, "guarded");
        expect(metrics.state).toBe(state);
        expect(metrics.keyCount).toBeUndefined();
        expect(countsOf(metrics)).toEqual({
          lookups: 0,
          hits: 0,
          misses: 0,
          cold: 0,
          expired: 0,
          inFlight: 0,
        });
      }
      expect(componentIn(totals, "store").arrivals).toBe(
        componentIn(totals, "pool").arrivals,
      );
      expect(componentIn(totals, "store").arrivals).toBeGreaterThan(0);
    },
  );
});
