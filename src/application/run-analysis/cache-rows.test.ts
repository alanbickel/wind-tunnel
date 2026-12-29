import { describe, expect, it } from "vitest";
import type { MetricsSnapshot } from "../../domain/metrics/metrics-snapshot";
import { sampleRecord } from "../testing/sample-record";
import { sampleSnapshot } from "../testing/sample-snapshots";
import { cacheRows, ownerCacheLines } from "./cache-rows";
import type { RunSoFar } from "./run-so-far";

const { project } = sampleRecord;

function cachedRun(
  window: Partial<MetricsSnapshot["caches"][number]>,
): RunSoFar {
  const snapshot: MetricsSnapshot = {
    ...sampleSnapshot({ second: 1 }),
    caches: [
      {
        stepId: "s",
        ownerId: "table",
        workflowId: project.workflows[0]?.id ?? "",
        componentId: "table",
        ttlSeconds: 60,
        hitRatio: 0.9,
        plannedRequestsPerSec: 10,
        keyCount: 100,
        state: "caching",
        lookups: 10,
        hits: 9,
        misses: 1,
        missesBy: { cold: 0, expired: 1, inFlight: 0 },
        ...window,
      },
    ],
  };
  return {
    project,
    workloadId: project.workloads[0]?.id ?? "",
    snapshots: [snapshot],
  };
}

describe("cacheRows", () => {
  // Fails if a row's hits + misses stop adding up to its lookups.
  it("gives rows whose hits and misses add up to their lookups", () => {
    const [row] = cacheRows(cachedRun({}));

    expect(row?.hits).toBe(9);
    expect((row?.hits ?? 0) + (row?.misses ?? 0)).toBe(row?.lookups);
  });

  // Fails if an off cache is worded "disabled", or its got share isn't a dash.
  it("words an off cache as off, with no share got", () => {
    const [row] = cacheRows(
      cachedRun({ state: "disabled", lookups: 0, hits: 0, misses: 0 }),
    );

    expect(row?.state).toBe("off");
    expect(row?.got).toBe("–");
    expect(row?.off).toBe(true);
  });
});

describe("ownerCacheLines", () => {
  // Fails if a component that owns no cache gets a line.
  it("has no line for a component that owns no cache", () => {
    expect(ownerCacheLines({ run: cachedRun({}), ownerId: "other" })).toEqual(
      [],
    );
  });

  // Fails if two caches an owner has, at different calls, get the same name
  // for their "See the step" button.
  it("names each of an owner's caches apart", () => {
    const run = cachedRun({});
    const first = run.snapshots[0]?.caches[0];
    if (first === undefined) throw new Error("No cache");
    const snapshot = {
      ...sampleSnapshot({ second: 1 }),
      caches: [first, { ...first, stepId: "s2", componentId: "other-call" }],
    };

    const lines = ownerCacheLines({
      run: { ...run, snapshots: [snapshot] },
      ownerId: "table",
    });

    expect(lines).toHaveLength(2);
    expect(new Set(lines.map((line) => line.where)).size).toBe(2);
  });
});
