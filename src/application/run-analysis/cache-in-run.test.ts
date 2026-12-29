import { describe, expect, it } from "vitest";
import type {
  CacheMetrics,
  CacheMissCounts,
  MetricsSnapshot,
} from "../../domain/metrics/metrics-snapshot";
import { sampleRecord } from "../testing/sample-record";
import { sampleSnapshot } from "../testing/sample-snapshots";
import { cacheInRun, cachesInRun, type CacheInRun } from "./cache-in-run";
import type { RunSoFar } from "./run-so-far";

// Each case is a run of whole seconds, each with the guarded step `guarded`'s
// cache: 10/s planned, a 300 s TTL, a ratio of 0.9, over 100 keys, unless
// the case says otherwise.

/** One second's cache window; the counts default to none. */
interface CacheSecond extends Partial<Omit<CacheMetrics, "missesBy">> {
  readonly missesBy?: Partial<CacheMissCounts>;
}

function cacheWindow(second: CacheSecond): CacheMetrics {
  const missesBy = { cold: 0, expired: 0, inFlight: 0, ...second.missesBy };
  return {
    stepId: "guarded",
    ownerId: "api",
    workflowId: "read",
    componentId: "fn",
    ttlSeconds: 300,
    hitRatio: 0.9,
    plannedRequestsPerSec: 10,
    keyCount: 100,
    state: "caching",
    lookups: 0,
    hits: 0,
    ...second,
    misses: missesBy.cold + missesBy.expired + missesBy.inFlight,
    missesBy,
  };
}

/** A run whose second n (from 1) has the nth cache window. */
function cacheRun(seconds: readonly CacheSecond[]): RunSoFar {
  const snapshots = seconds.map((cache, i): MetricsSnapshot => ({
    ...sampleSnapshot({ second: i + 1 }),
    caches: [cacheWindow(cache)],
  }));
  const { project } = sampleRecord;
  return { project, workloadId: project.workloads[0]?.id ?? "", snapshots };
}

function guarded(run: RunSoFar): CacheInRun {
  const inRun = cacheInRun({ run, stepId: "guarded" });
  if (inRun === undefined) throw new Error("No cache for guarded");
  return inRun;
}

describe("cacheInRun", () => {
  // Fails if the counts are taken from the last second rather than summed
  // over the run, the share is hits / misses, or a share that matches the
  // ratio set still gets an explanation.
  it("sums a caching cache's counts over the run, and its share matches the expected ratio", () => {
    const run = cacheRun([
      { lookups: 10, hits: 9, missesBy: { expired: 1 } },
      { lookups: 10, hits: 9, missesBy: { expired: 1 } },
    ]);

    const inRun = guarded(run);

    expect(inRun.cache).toMatchObject({ lookups: 20, hits: 18, misses: 2 });
    expect(inRun.cache.missesBy).toEqual({ cold: 0, expired: 2, inFlight: 0 });
    expect(inRun.hitShare).toBeCloseTo(0.9);
    expect(inRun.state).toBe(
      "Caching: 90.0% of 20 lookups hit, against 90.0% expected, over 100 keys.",
    );
    expect(inRun.why).toEqual([]);
    expect(inRun.context).toEqual([
      "Planned rate 10/s; the run's lookups came at 10/s (20 over 2 s).",
    ]);
  });

  // Fails if a TTL of 0 is worded as a missing ratio, or gets the rates.
  it("says a TTL of 0 disables the cache, as in AWS", () => {
    const run = cacheRun([
      { ttlSeconds: 0, keyCount: undefined, state: "disabled" },
    ]);

    const inRun = guarded(run);

    expect(inRun.state).toBe(
      "Off: a TTL of 0 turns the cache off, as in AWS, so every call was made.",
    );
    expect(inRun.why).toEqual([]);
    expect(inRun.context).toEqual([]);
  });

  // Fails if a missing ratio is called disabled, or the setting isn't named.
  it("says every call was made because no hit ratio is set, and never that it's disabled", () => {
    const run = cacheRun([
      { hitRatio: 0, keyCount: undefined, state: "no-hit-ratio" },
    ]);

    const { state, context } = guarded(run);

    expect(state).toContain("No expected hit ratio: every call was made");
    expect(state).not.toContain("hitRatio");
    expect(state).toContain("Set its expected hit ratio");
    expect(state.toLowerCase()).not.toContain("disabled");
    expect(context).toEqual([]);
  });

  // Fails if the cold misses aren't counted and shared out of the lookups, or
  // a cause with no misses is listed.
  it("explains a share below the one set by the cold misses", () => {
    const run = cacheRun([
      { lookups: 10, hits: 2, missesBy: { cold: 8 } },
      { lookups: 10, hits: 9, missesBy: { cold: 1 } },
    ]);

    const inRun = guarded(run);

    expect(inRun.state).toContain("55.0% of 20 lookups hit");
    expect(inRun.why).toEqual([
      "9 cold misses (45.0% of lookups): the cache warming up, each key's first lookup.",
    ]);
  });

  // Fails if the in-flight misses are left out, or listed before the cold
  // ones, or the expired ones are worded as anything but the steady state.
  it("explains a share below the one set by the in-flight misses", () => {
    const run = cacheRun([
      { lookups: 20, hits: 14, missesBy: { cold: 1, inFlight: 4, expired: 1 } },
    ]);

    expect(guarded(run).why).toEqual([
      "1 cold miss (5.0% of lookups): the cache warming up, each key's first lookup.",
      "4 in-flight misses (20.0% of lookups): lookups made while their key's call hadn't finished, so nothing was stored yet.",
      "1 expired miss (5.0% of lookups): a key's entry past its TTL, the steady state the ratio is calibrated for.",
    ]);
  });

  // Fails if the cap is worked out as anything but r / (1 + r) with
  // r = 0.5/s × 1 s, or reported for a ratio one key can reach.
  it("says a ratio one key can't reach is capped there", () => {
    const capped = { plannedRequestsPerSec: 0.5, ttlSeconds: 1, keyCount: 1 };
    const run = cacheRun([
      { ...capped, lookups: 3, hits: 1, missesBy: { expired: 2 } },
    ]);
    const reachable = cacheRun([{ ...capped, hitRatio: 0.3 }]);

    const inRun = guarded(run);

    expect(inRun.cappedShare).toBeCloseTo(1 / 3);
    expect(inRun.context).toEqual([
      "Planned rate 0.5/s; the run's lookups came at 3/s (3 over 1 s).",
      "The expected ratio can't be reached: with one key, 0.5/s and a TTL of 1 s cap the share at 33.3%.",
    ]);
    expect(guarded(reachable).cappedShare).toBeUndefined();
  });

  // Fails if a share above the one set isn't explained by the busiest
  // second's lookups, or that second's rate is the run's mean (10/s).
  it("explains a share above the one set by a burst", () => {
    const run = cacheRun([
      { lookups: 0 },
      { lookups: 30, hits: 29, missesBy: { expired: 1 } },
      { lookups: 0 },
    ]);

    const inRun = guarded(run);

    expect(inRun.state).toContain("96.6% of 30 lookups hit");
    expect(inRun.why[0]).toBe(
      "The share is above the 90.0% expected because lookups came faster than planned for a while: 30/s in the busiest second, against 10/s, so keys came back within their TTL more often.",
    );
  });

  // Fails if a cache from the run is dropped, or a step with none gets one.
  it("lists each cache in the run, and none for a step that has none", () => {
    const run = cacheRun([{ lookups: 1, hits: 1 }]);

    expect(cachesInRun(run).map((c) => c.cache.stepId)).toEqual(["guarded"]);
    expect(cacheInRun({ run, stepId: "other" })).toBeUndefined();
  });
});
