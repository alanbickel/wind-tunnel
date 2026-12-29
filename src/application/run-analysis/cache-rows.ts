import type { CacheState } from "../../domain/engine/guarded-calls";
import type { CacheMetrics } from "../../domain/metrics/metrics-snapshot";
import { stepsOfWorkflow } from "../../domain/model/step-tree";
import { cachesInRun, type CacheInRun } from "./cache-in-run";
import { count, shareDown } from "./number-format";
import type { RunSoFar } from "./run-so-far";

/** The word for each cache state, in the CLI report and on screen. */
export const CACHE_STATE_WORDS: Record<CacheState, string> = {
  caching: "caching",
  disabled: "off",
  "no-hit-ratio": "no expected ratio",
};

/** One guarded step's cache in the run, as a table row: hits + misses = lookups. */
export interface CacheRow {
  /** The guarded step's ID. */
  readonly id: string;
  /** "API Gateway's, for authorizer fn-authorizer (get-order)". */
  readonly label: string;
  readonly ownerId: string;
  readonly state: string;
  /** Whether the cache is off, so the step made every call. */
  readonly off: boolean;
  readonly lookups: number;
  readonly hits: number;
  readonly misses: number;
  /** The hit ratio expected, as a share. */
  readonly expected: string;
  /** The share got, "–" with no lookups. */
  readonly got: string;
  readonly inRun: CacheInRun;
}

/** What the run did with each cache, one row per guarded step, in project order. */
export function cacheRows(run: RunSoFar): CacheRow[] {
  return cachesInRun(run).map((inRun) => rowOf(run, inRun));
}

function rowOf(run: RunSoFar, inRun: CacheInRun): CacheRow {
  const { cache, hitShare } = inRun;
  return {
    id: cache.stepId,
    label: `${nameOf(run, cache.ownerId)}'s, for ${guardedName(run, cache)} (${workflowName(run, cache)})`,
    ownerId: cache.ownerId,
    state: CACHE_STATE_WORDS[cache.state],
    off: cache.state === "disabled",
    lookups: cache.lookups,
    hits: cache.hits,
    misses: cache.misses,
    expected: shareDown(cache.hitRatio),
    got: hitShare === undefined ? "–" : shareDown(hitShare),
    inRun,
  };
}

function nameOf(run: RunSoFar, componentId: string): string {
  const found = run.project.architecture.components.find(
    (c) => c.id === componentId,
  );
  return found?.name ?? componentId;
}

function workflowName(run: RunSoFar, cache: CacheMetrics): string {
  const found = run.project.workflows.find((w) => w.id === cache.workflowId);
  return found?.name ?? cache.workflowId;
}

/** The guarded component, with "authorizer" before it for an authorizer step. */
function guardedName(run: RunSoFar, cache: CacheMetrics): string {
  const workflow = run.project.workflows.find((w) => w.id === cache.workflowId);
  const steps = workflow === undefined ? [] : stepsOfWorkflow(workflow);
  const step = steps.find((s) => s.id === cache.stepId);
  const name = nameOf(run, cache.componentId);
  return step?.role === "authorizer" ? `authorizer ${name}` : name;
}

/** The sentence for a cache: its state, then what it got against what was expected. */
const SENTENCES: Record<CacheState, (row: CacheRow, call: string) => string> = {
  caching: (row) =>
    row.lookups === 0
      ? `made no lookups, against ${row.expected} expected`
      : `got ${row.got} of ${count(row.lookups)} lookups, against ${row.expected} expected`,
  disabled: (_row, call) => `was off, so every request called ${call}`,
  "no-hit-ratio": (_row, call) =>
    `had no expected hit ratio, so every request called ${call}`,
};

/** One line on an owner's cache of a call, "Its cache of fn-authorizer (get-order) got …". */
export interface OwnerCacheLine {
  readonly stepId: string;
  readonly workflowId: string;
  readonly text: string;
  /** What names the call among the owner's caches, "fn-authorizer (get-order)". */
  readonly where: string;
}

/** A line for each cache the component owns, in project order; empty for an owner without one. */
export function ownerCacheLines({
  run,
  ownerId,
}: OwnerCacheInput): OwnerCacheLine[] {
  return cacheRows(run)
    .filter((row) => row.ownerId === ownerId)
    .map((row) => {
      const { cache } = row.inRun;
      const call = nameOf(run, cache.componentId);
      const where = `${call} (${workflowName(run, cache)})`;
      const sentence = SENTENCES[cache.state](row, call);
      return {
        stepId: row.id,
        workflowId: cache.workflowId,
        text: `Its cache of ${where} ${sentence}.`,
        where,
      };
    });
}

/** The run, and the component that owns caches. */
export interface OwnerCacheInput {
  readonly run: RunSoFar;
  readonly ownerId: string;
}
