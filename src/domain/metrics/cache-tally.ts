import type { MissCause } from "../engine/call-cache";
import type { GuardedCallPlan } from "../engine/guarded-calls";
import type { CacheLookupEvent } from "../engine/simulation-events";
import type { CacheMetrics, CacheMissCounts } from "./metrics-snapshot";

/** The snapshot's name for each miss cause. */
const MISS_FIELDS: Record<MissCause, keyof CacheMissCounts> = {
  cold: "cold",
  expired: "expired",
  "in-flight": "inFlight",
};

const noMisses = (): Record<keyof CacheMissCounts, number> => ({
  cold: 0,
  expired: 0,
  inFlight: 0,
});

/**
 * One guarded call's cache: its plan, set by the ticks, and its lookups.
 * Lookups, hits, and misses are each counted, not derived from the others,
 * so the tests that add them up can fail.
 */
export class CacheTally {
  plan: GuardedCallPlan | undefined = undefined;
  lookups = 0;
  hits = 0;
  misses = 0;
  missesBy = noMisses();

  /** Records the cache's plan, which every tick carries; returns this tally. */
  describe(plan: GuardedCallPlan): this {
    this.plan = plan;
    return this;
  }

  /** Counts one lookup, and its hit or the miss's cause. */
  look(event: CacheLookupEvent): void {
    this.lookups++;
    if (event.hit) {
      this.hits++;
      return;
    }
    this.misses++;
    this.missesBy[MISS_FIELDS[event.miss]]++;
  }

  /** Adds a finished window into these run totals. */
  add(window: CacheTally): void {
    this.plan = window.plan;
    this.lookups += window.lookups;
    this.hits += window.hits;
    this.misses += window.misses;
    this.missesBy.cold += window.missesBy.cold;
    this.missesBy.expired += window.missesBy.expired;
    this.missesBy.inFlight += window.missesBy.inFlight;
  }

  reset(): void {
    this.lookups = 0;
    this.hits = 0;
    this.misses = 0;
    this.missesBy = noMisses();
  }

  /** The cache as its plan describes it, with this window's counts. */
  metrics(): CacheMetrics {
    const { plan } = this;
    if (plan === undefined) throw new Error("A cache with no plan");
    return {
      stepId: plan.stepId,
      ownerId: plan.ownerId,
      workflowId: plan.workflowId,
      componentId: plan.componentId,
      ttlSeconds: plan.settings.ttlSeconds,
      hitRatio: plan.settings.hitRatio,
      plannedRequestsPerSec: plan.plannedRequestsPerSec,
      keyCount: plan.keyCount,
      state: plan.state,
      lookups: this.lookups,
      hits: this.hits,
      misses: this.misses,
      missesBy: { ...this.missesBy },
    };
  }
}
