import { describe, expect, it } from "vitest";
import type {
  AccountLimitUse,
  MetricsSnapshot,
  RateLimitUse,
} from "../../../domain/metrics/metrics-collector";
import {
  componentIn,
  rateLimitIn,
} from "../../../domain/metrics/testing/snapshot-lookups";
import type { RunGetter } from "../testing/use-run";
import { expectEveryRequestServed } from "../testing/scenario-runs";

// Template C's lesson: an authorizer that asks Verified Permissions on every
// request caps the API at the policy store's 200 calls a second, and the
// authorizer's result cache lifts the cap. With the cache off, the lunch
// rush's spike fails most requests at the policy store, while the
// authorizer's function has concurrency to spare; with the cache on, no
// request fails. The steady day, 200 requests a second, sits at the quota.
// Each run is in its file in `../runs/`.

/** The cause every failure has with the cache off. */
const AUTHORIZER_THROTTLED = "api: authorizer-failed (policy-store: throttled)";

/** policy-store's IsAuthorizedWithToken quota, a token bucket. */
function quota(snapshot: MetricsSnapshot): RateLimitUse {
  return rateLimitIn(
    componentIn(snapshot, "policy-store"),
    "isAuthorizedWithTokenRate",
  );
}

/** The account's Lambda concurrency, which both functions share. */
function lambdaConcurrency(snapshot: MetricsSnapshot): AccountLimitUse {
  const limit = Object.values(snapshot.accounts)
    .flatMap((a) => a.limits)
    .find((l) => l.type === "lambda" && l.name === "concurrency");
  if (limit === undefined) throw new Error("No Lambda concurrency");
  return limit;
}

/** Requests answered over every workflow, and how many of them failed. */
interface Answered {
  readonly failed: number;
  readonly answered: number;
}

function answered(totals: MetricsSnapshot): Answered {
  const workflows = Object.values(totals.workflows);
  const failed = workflows.reduce((n, w) => n + w.failed, 0);
  const succeeded = workflows.reduce((n, w) => n + w.succeeded, 0);
  return { failed, answered: failed + succeeded };
}

/** Template C's lunch rush with the authorizer's cache off, as shipped. */
export function describeLunchRushC(getRun: RunGetter): void {
  describe("the lunch rush, Template C, cache off", () => {
    // Fails if policy-store's isAuthorizedWithTokenPerSec rises to 2,000:
    // the spike's calls fit the quota, and no request fails.
    it("fails more than half the answered requests", () => {
      const { failed, answered: n } = answered(getRun().totals);
      expect(failed / n).toBeGreaterThan(0.5);
    });

    // Fails if a request fails for another cause than the policy store's
    // throttle reached through the authorizer: with orders-table's
    // readUnitsPerSec cut to 20 and its burstSec to 1, Get order's reads
    // are throttled too. Fails too if the policy store's refusals stop
    // being counted as the failures' cause.
    it("fails every request at the policy store, through the authorizer", () => {
      const run = getRun();
      for (const w of Object.values(run.totals.workflows)) {
        expect(Object.keys(w.failures)).toEqual([AUTHORIZER_THROTTLED]);
      }
      expect(componentIn(run.totals, "policy-store").rejected).toBe(
        answered(run.totals).failed,
      );
    });

    // Fails if fn-authorizer's computeTime rises to a 500 ms median: each
    // invocation holds its slot far longer, and the account's concurrency
    // passes a quarter of its limit, so the authorizer's function is no
    // longer clear of failing.
    it("keeps the account's Lambda concurrency below a quarter of its limit", () => {
      const concurrency = lambdaConcurrency(getRun().totals);
      expect(concurrency.peak).toBeLessThan(0.25 * concurrency.limit);
    });
  });
}

/** Template C's lunch rush with the authorizer's cache on. */
export function describeLunchRushCCached(getRun: RunGetter): void {
  describe("the lunch rush, Template C, cache on", () => {
    // Fails if the variant's TTL is 0 (the cache stays off): the spike's
    // calls empty the policy store's bucket again.
    it("serves every request without a failure", () => {
      expectEveryRequestServed(getRun().totals);
    });

    // Fails if the caches' hit ratio drops to 0.5: half the requests call
    // the policy store, and the spike draws more than half its bucket.
    it("never draws more than half of the policy store's bucket", () => {
      const bucket = quota(getRun().totals);
      expect(bucket.peak).toBeLessThanOrEqual(bucket.limit / 2);
    });

    // Fails if the caches' hit ratio drops to 0.9, or the variant's caches
    // guard another call than the authorizer's.
    it("answers at least 95% of the authorizer's lookups from the cache", () => {
      const caches = getRun().totals.caches;
      const hits = caches.reduce((n, c) => n + c.hits, 0);
      const lookups = caches.reduce((n, c) => n + c.lookups, 0);
      expect(caches.map((c) => c.componentId)).toEqual([
        "fn-authorizer",
        "fn-authorizer",
      ]);
      expect(hits / lookups).toBeGreaterThanOrEqual(0.95);
    });
  });
}

/** Template C's steady day with the cache off, at the policy store's quota. */
export function describeSteadyDayC(getRun: RunGetter): void {
  describe("the steady day, Template C, cache off", () => {
    // Fails if policy-store's isAuthorizedWithTokenPerSec drops to 180:
    // calm traffic outruns the quota for the whole run.
    it("fails at most 0.1% of requests", () => {
      const { failed, answered: n } = answered(getRun().totals);
      expect(failed / n).toBeLessThanOrEqual(0.001);
    });
  });
}
