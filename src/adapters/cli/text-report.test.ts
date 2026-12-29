import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../domain/components/aws";
import type { ComponentMetrics } from "../../domain/metrics/metrics-collector";
import { sampleRecord } from "../../application/testing/sample-record";
import { sampleSnapshot } from "../../application/testing/sample-snapshots";
import { formatReport } from "./text-report";
import {
  describeAuthorizerFailuresReconcile,
  describeDeniesReconcile,
  describeCacheReconciles,
} from "./report-reconciles.suite";
import {
  cachedProject,
  cachedRegistry,
  type CachedProjectInput,
} from "../../domain/components/testing/cached-project";
import { simulateWithMetrics } from "../../domain/metrics/metrics-collector";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../domain/components/testing/authorizer-project";

const { project } = sampleRecord;
const registry = createAwsComponentRegistry();

/** The report of a one-second run of `sampleRecord` with `fn`'s numbers. */
function reportWithFn(fn: Partial<ComponentMetrics>): string {
  const [workload] = project.workloads;
  if (workload === undefined) throw new Error("sampleRecord has no workload");
  const snapshot = sampleSnapshot({ second: 1, fn });
  const run = { eventsProcessed: 0, snapshots: [snapshot], totals: snapshot };
  return formatReport({ project, workload, run, registry });
}

describe("formatReport's Components table", () => {
  // Fails if the causes are listed in the order they were recorded instead
  // of most first, joined with anything but "; ", or name their component
  // by ID ("fn") rather than by name ("Function").
  it("lists a component's failed deliveries by cause, most first", () => {
    // 10 messages, all delivered, 5 of them after a failed try.
    const report = reportWithFn({
      arrivals: 10,
      completed: 10,
      asyncSucceeded: 10,
      asyncFailed: 5,
      asyncFailures: { "table: throttled": 2, "fn: timeout": 3 },
    });
    expect(report).toContain(
      "async failed=5 (Function: timeout 3; Table: throttled 2)",
    );
  });
});

/** The report of a run of the fake cached project (ADR-0028). */
function cachedReport(input: CachedProjectInput): string {
  const cached = cachedProject(input);
  const [workload] = cached.workloads;
  if (workload === undefined) throw new Error("No workload");
  const run = simulateWithMetrics({
    project: cached,
    workloadId: workload.id,
    registry: cachedRegistry,
  });
  return formatReport({
    project: cached,
    workload,
    run,
    registry: cachedRegistry,
  });
}

/** The report's Caches section, up to the next one. */
function cachesSection(report: string): string {
  const start = report.indexOf("Caches\n");
  return report.slice(start, report.indexOf("Workflows per second", start));
}

describe("formatReport's Caches table", () => {
  // Fails if the section is printed for a run with no caches, which would
  // change every template's report.
  it("leaves the section out when the run has no caches", () => {
    expect(reportWithFn({})).not.toContain("Caches\n");
  });

  // Fails if the section is left out, comes anywhere but after Limits, names
  // the owner or the guarded component by ID, or drops the sums or the
  // cache's reading.
  it("prints a row per cache after Limits, with its sums and why its share differs", () => {
    const report = cachedReport({ cache: { ttlSeconds: 1, hitRatio: 0.5 } });
    const caches = cachesSection(report);

    expect(report.indexOf("Limits\n")).toBeLessThan(report.indexOf("Caches\n"));
    expect(caches).toMatch(/^Pool +Store +main +caching +1 +50\.0% +20 /m);
    expect(caches).toContain(
      "hits + misses = lookups, and cold + expired + in flight = misses",
    );
    expect(caches).toContain("Pool's cache of Store (main): Caching: ");
    expect(caches).toContain("  - Planned rate 20/s;");
    expect(caches).toMatch(/ {2}- \d+ cold misses \(/);
  });

  // Fails if a cache that's off isn't listed, or its state is worded as
  // the other kind of off (decision 2.5).
  it("lists a cache with no expected hit ratio as that, with no keys", () => {
    const caches = cachesSection(
      cachedReport({ cache: { ttlSeconds: 1, hitRatio: 0 } }),
    );

    expect(caches).toMatch(
      /^Pool +Store +main +no expected ratio +1 +0\.0% +- +0 /m,
    );
    expect(caches).toContain(
      "Pool's cache of Store (main): No expected hit ratio",
    );
  });

  // Fails if an authorizer step's cache names only the guarded component,
  // so a reader can't tell it's the authorizer's result cache. The test
  // above checks that an ordinary guarded call isn't marked.
  it("marks the cache of an authorizer step as the authorizer's", () => {
    const caches = cachesSection(
      cachedReport({
        cache: { ttlSeconds: 1, hitRatio: 0.5 },
        target: "denier",
      }),
    );

    expect(caches).toMatch(/^Pool +authorizer Denier +main /m);
    expect(caches).toContain("Pool's cache of authorizer Denier (main)");
  });
});

/**
 * The report of a run where the API's authorizer Lambda and its handler
 * share four slots, sent 40 requests a second: both are throttled.
 */
function authorizerReport(): string {
  const project = authorizerProject(apiCalling(LAMBDA_AUTHORIZER, HANDLER), {
    requestsPerSec: 40,
    accountGroups: [
      {
        id: "one",
        name: "One",
        componentIds: ["auth-fn", "handler"],
        quotas: { lambda: { concurrency: 4 } },
      },
    ],
  });
  const [workload] = project.workloads;
  if (workload === undefined) throw new Error("No workload");
  const registry = authorizerRegistry();
  const run = simulateWithMetrics({ project, workloadId: "load", registry });
  return formatReport({ project, workload, run, registry });
}

/** The report's Failures section, up to the next one. */
function failuresSection(report: string): string {
  const start = report.indexOf("Failures\n");
  return report.slice(start, report.indexOf("Components\n", start));
}

describe("formatReport's Failures table", () => {
  // Fails if a failed authorizer is printed as the raw cause key
  // ("authorizer-failed (auth-fn: throttled)"), or drops the authorizer's
  // failure, or the handler's own throttles change.
  it("names a failed authorizer and its cause in words", () => {
    const failures = failuresSection(authorizerReport());

    expect(failures).toContain("api: authorizer failed: auth-fn: throttled");
    expect(failures).toContain("handler: throttled");
    expect(failures).not.toContain("authorizer-failed");
  });
});

describeCacheReconciles();
describeAuthorizerFailuresReconcile();
describeDeniesReconcile();
