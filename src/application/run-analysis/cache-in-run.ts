import type { CacheState } from "../../domain/engine/guarded-calls";
import type {
  CacheMetrics,
  CacheMissCounts,
  MetricsSnapshot,
} from "../../domain/metrics/metrics-snapshot";
import { count, shareDown } from "./number-format";
import type { RunSoFar } from "./run-so-far";

/**
 * What a run did with one guarded call's cache (ADR-0028 decisions 2.4, 2.5,
 * and 4.2): its counts over the run, the hit share it got next to the ratio
 * expected, and, in words, its state, why the two differ, and the rates beside them.
 */
export interface CacheInRun {
  /** The cache as the run planned it, with its counts summed over the run. */
  readonly cache: CacheMetrics;
  /** Hits / lookups; undefined with no lookups. */
  readonly hitShare: number | undefined;
  /** Lookups over the run's duration so far. */
  readonly lookupsPerSec: number;
  /**
   * The most a single key can hit at the planned rate and TTL, when it's
   * below the expected ratio; undefined when it can be reached.
   */
  readonly cappedShare: number | undefined;
  /** "Caching: 87.5% of 4,000 lookups hit, against 90.0% expected, over 333 keys." */
  readonly state: string;
  /** The miss causes, when the share got differs from the expected ratio; else empty. */
  readonly why: readonly string[];
  /** The planned rate against the run's, and the cap, for a caching cache. */
  readonly context: readonly string[];
}

/** Each cache the run reported, in the project's workflow and step order. */
export function cachesInRun(run: RunSoFar): CacheInRun[] {
  const listed = run.snapshots.at(-1)?.caches ?? [];
  return listed.map((cache) => inRun(run.snapshots, cache.stepId));
}

/** The run, and the guarded step whose cache to describe. */
export interface CacheInRunInput {
  readonly run: RunSoFar;
  readonly stepId: string;
}

/** The cache that guards a step in the run; undefined if the run has none. */
export function cacheInRun({
  run,
  stepId,
}: CacheInRunInput): CacheInRun | undefined {
  const listed = run.snapshots.at(-1)?.caches ?? [];
  if (!listed.some((c) => c.stepId === stepId)) return undefined;
  return inRun(run.snapshots, stepId);
}

function inRun(
  snapshots: readonly MetricsSnapshot[],
  stepId: string,
): CacheInRun {
  const cache = summed(snapshots, stepId);
  const { lookups, hits } = cache;
  const hitShare = lookups > 0 ? hits / lookups : undefined;
  const lookupsPerSec = lookups / durationSec(snapshots);
  const described = { cache, hitShare, lookupsPerSec, snapshots };
  return {
    cache,
    hitShare,
    lookupsPerSec,
    cappedShare: capOf(cache),
    state: STATE_WORDS[cache.state](described),
    why: whyOf(described),
    context: contextOf(described),
  };
}

/** The step's cache from the last snapshot, with its counts summed over all of them. */
function summed(
  snapshots: readonly MetricsSnapshot[],
  stepId: string,
): CacheMetrics {
  const windows = snapshots.flatMap((s) =>
    s.caches.filter((c) => c.stepId === stepId),
  );
  const last = windows.at(-1);
  if (last === undefined) throw new Error(`No cache for ${stepId}`);
  const add = (field: keyof CacheMissCounts) =>
    windows.reduce((n, c) => n + c.missesBy[field], 0);
  return {
    ...last,
    lookups: windows.reduce((n, c) => n + c.lookups, 0),
    hits: windows.reduce((n, c) => n + c.hits, 0),
    misses: windows.reduce((n, c) => n + c.misses, 0),
    missesBy: {
      cold: add("cold"),
      expired: add("expired"),
      inFlight: add("inFlight"),
    },
  };
}

function durationSec(snapshots: readonly MetricsSnapshot[]): number {
  const startMs = snapshots[0]?.startMs ?? 0;
  const endMs = snapshots.at(-1)?.endMs ?? 0;
  return Math.max(endMs - startMs, 1) / 1000;
}

/**
 * With one key, a cycle is one miss then a TTL of hits at the planned rate,
 * so the share can't pass r / (1 + r), r = rate × TTL (decision 2.4).
 */
function capOf(cache: CacheMetrics): number | undefined {
  if (cache.state !== "caching" || cache.keyCount !== 1) return undefined;
  const perTtl = cache.plannedRequestsPerSec * cache.ttlSeconds;
  const cap = perTtl / (1 + perTtl);
  return cap < cache.hitRatio ? cap : undefined;
}

/** A cache and what the run made of it, for wording. */
interface DescribedCache {
  readonly cache: CacheMetrics;
  readonly hitShare: number | undefined;
  readonly lookupsPerSec: number;
  readonly snapshots: readonly MetricsSnapshot[];
}

const STATE_WORDS: Record<CacheState, (d: DescribedCache) => string> = {
  caching: cachingWords,
  disabled: () =>
    "Off: a TTL of 0 turns the cache off, as in AWS, so every call was made.",
  "no-hit-ratio": () =>
    "No expected hit ratio: every call was made, because the model doesn't know how often this cache hits. Set its expected hit ratio to model its hits.",
};

function cachingWords({ cache, hitShare }: DescribedCache): string {
  const ratio = shareDown(cache.hitRatio);
  const keys = plural(cache.keyCount ?? 0, "key");
  if (hitShare === undefined)
    return `Caching, with ${ratio} expected over ${keys}, but the run made no lookups.`;
  return `Caching: ${shareDown(hitShare)} of ${count(cache.lookups)} lookups hit, against ${ratio} expected, over ${keys}.`;
}

/** What each miss cause means, in the order the explanation lists them. */
const CAUSE_WORDS: readonly CauseWords[] = [
  {
    field: "cold",
    name: "cold",
    meaning: "the cache warming up, each key's first lookup",
  },
  {
    field: "inFlight",
    name: "in-flight",
    meaning:
      "lookups made while their key's call hadn't finished, so nothing was stored yet",
  },
  {
    field: "expired",
    name: "expired",
    meaning:
      "a key's entry past its TTL, the steady state the ratio is calibrated for",
  },
];

/** A miss cause's count, its name, and what it means. */
interface CauseWords {
  readonly field: keyof CacheMissCounts;
  readonly name: string;
  readonly meaning: string;
}

/** The miss causes, and a burst when the share is above the expected ratio; empty when they match. */
function whyOf(described: DescribedCache): string[] {
  const { cache, hitShare } = described;
  if (hitShare === undefined) return [];
  if (shareDown(hitShare) === shareDown(cache.hitRatio)) return [];
  const causes = CAUSE_WORDS.filter((c) => cache.missesBy[c.field] > 0).map(
    ({ field, name, meaning }) => {
      const misses = cache.missesBy[field];
      const share = shareDown(misses / cache.lookups);
      return `${plural(misses, `${name} miss`)} (${share} of lookups): ${meaning}.`;
    },
  );
  const above = hitShare > cache.hitRatio ? [aboveWords(described)] : [];
  return [...above, ...causes];
}

/** Why a share can be above the expected ratio: lookups faster than planned for a while. */
function aboveWords({ cache, snapshots }: DescribedCache): string {
  const expected = shareDown(cache.hitRatio);
  const planned = perSec(cache.plannedRequestsPerSec);
  const busiest = busiestLookupsPerSec(snapshots, cache.stepId);
  if (busiest > cache.plannedRequestsPerSec)
    return `The share is above the ${expected} expected because lookups came faster than planned for a while: ${perSec(busiest)} in the busiest second, against ${planned}, so keys came back within their TTL more often.`;
  return `The share is above the ${expected} expected, though no second's lookups came faster than the planned ${planned}: each lookup's key is drawn at random.`;
}

function busiestLookupsPerSec(
  snapshots: readonly MetricsSnapshot[],
  stepId: string,
): number {
  const rates = snapshots.map((s) => {
    const lookups = s.caches.find((c) => c.stepId === stepId)?.lookups ?? 0;
    return lookups / durationSec([s]);
  });
  return Math.max(0, ...rates);
}

/** The planned rate against the run's, and the cap, for a caching cache. */
function contextOf({
  cache,
  lookupsPerSec,
  snapshots,
}: DescribedCache): string[] {
  if (cache.state !== "caching") return [];
  const runSec = durationSec(snapshots);
  const rates = `Planned rate ${perSec(cache.plannedRequestsPerSec)}; the run's lookups came at ${perSec(lookupsPerSec)} (${count(cache.lookups)} over ${count(runSec)} s).`;
  const cap = capOf(cache);
  if (cap === undefined) return [rates];
  return [
    rates,
    `The expected ratio can't be reached: with one key, ${perSec(cache.plannedRequestsPerSec)} and a TTL of ${count(cache.ttlSeconds)} s cap the share at ${shareDown(cap)}.`,
  ];
}

/** "20/s", "1,250/s", "2.5/s", or "0.0025/s": two significant digits below 10. */
function perSec(rate: number): string {
  if (rate >= 10) return `${count(Math.round(rate))}/s`;
  return `${String(Number(rate.toPrecision(2)))}/s`;
}

/** "1 key", "20 keys", "2 misses". */
function plural(n: number, one: string): string {
  const many = one.endsWith("s") ? `${one}es` : `${one}s`;
  return `${count(n)} ${n === 1 ? one : many}`;
}
