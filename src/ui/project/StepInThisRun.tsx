import { useId, useMemo } from "react";
import {
  cacheInRun,
  type CacheInRun,
} from "../../application/run-analysis/cache-in-run";
import { shareDown } from "../../application/run-analysis/number-format";
import { RunColumn } from "../run/RunLines";
import { SeeTheRun, type ThisRun } from "./InThisRun";
import styles from "./InThisRun.module.css";

export interface StepInThisRunProps {
  readonly stepId: string;
  readonly thisRun: ThisRun;
}

/**
 * A guarded step's part of the run on screen, after its Cache section (UX
 * design §9, "A cache's results are on its step"): the state, its lookups,
 * hits, and misses, the share expected and the share got, why they differ,
 * and "See the run". Nothing for a step the run didn't guard with a cache.
 */
export function StepInThisRun({ stepId, thisRun }: StepInThisRunProps) {
  const headingId = useId();
  const { meaning, outOfDate, onSelectRun } = thisRun;
  const part = useMemo(
    () => cacheInRun({ run: meaning.run, stepId }),
    [meaning, stepId],
  );
  if (part === undefined) return null;
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h5 id={headingId} className={styles.heading}>
        In this run
      </h5>
      <RunColumn outOfDate={outOfDate}>
        <div className={styles.body}>
          <CacheResults part={part} />
          <SeeTheRun onSelectRun={onSelectRun} />
        </div>
      </RunColumn>
    </section>
  );
}

interface LookupCountsProps {
  readonly cache: CacheInRun["cache"];
}

/** Lookups, hits, and misses, which add up: hits + misses = lookups. */
function LookupCounts({ cache }: LookupCountsProps) {
  return (
    <table className={styles.counts} aria-label="Cache lookups">
      <thead>
        <tr>
          <th scope="col">Lookups</th>
          <th scope="col">Hits</th>
          <th scope="col">Misses</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>{cache.lookups.toLocaleString("en-US")}</td>
          <td>{cache.hits.toLocaleString("en-US")}</td>
          <td>{cache.misses.toLocaleString("en-US")}</td>
        </tr>
      </tbody>
    </table>
  );
}

interface CacheResultsProps {
  readonly part: CacheInRun;
}

/** The state, the counts, the shares expected and got, and why they differ. */
function CacheResults({ part }: CacheResultsProps) {
  const { cache, hitShare } = part;
  return (
    <>
      <p className={styles.line}>{part.state}</p>
      <LookupCounts cache={cache} />
      <p className={styles.line}>
        Expected: {shareDown(cache.hitRatio)}. Got:{" "}
        {hitShare === undefined ? "–" : shareDown(hitShare)}.
      </p>
      {[...part.why, ...part.context].map((line) => (
        <p key={line} className={styles.line}>
          {line}
        </p>
      ))}
    </>
  );
}
