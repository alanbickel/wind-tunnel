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
  it("lists a cache with no hit ratio set as that, with no keys", () => {
    const caches = cachesSection(
      cachedReport({ cache: { ttlSeconds: 1, hitRatio: 0 } }),
    );

    expect(caches).toMatch(
      /^Pool +Store +main +no hit ratio +1 +0\.0% +- +0 /m,
    );
    expect(caches).toContain("Pool's cache of Store (main): No hit ratio set");
  });
});

describeCacheReconciles();
describeAuthorizerFailuresReconcile();
describeDeniesReconcile();
