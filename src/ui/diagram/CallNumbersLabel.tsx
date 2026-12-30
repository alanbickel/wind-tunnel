import { Fragment } from "react";
import type { CallMark } from "./diagram-model";
import styles from "./Diagram.module.css";

export interface CallNumbersLabelProps {
  readonly calls: readonly CallMark[];
}

/**
 * An arrow's label when some call along it has marks: each number, then its
 * marks (a shield for an authorizer, a chip with its cache's word), the calls
 * separated by commas. It is drawn inside React Flow's SVG text, so it is made
 * of `tspan`s.
 */
export function CallNumbersLabel({ calls }: CallNumbersLabelProps) {
  return (
    <>
      {calls.map((call, index) => (
        <Fragment key={call.number}>
          {index > 0 && ", "}
          {call.number}
          {call.authorizer && <ShieldMark />}
          {call.cache !== undefined && <CacheChip word={call.cache} />}
          {call.problem === true && <ProblemMark />}
        </Fragment>
      ))}
    </>
  );
}

/** A shield, named "authorizer" for a screen reader and a hover. */
function ShieldMark() {
  return (
    <tspan dx={4} className={styles.shield}>
      ⛨<title>authorizer</title>
    </tspan>
  );
}

/** A ▲, named "has a problem" for a screen reader and a hover. */
function ProblemMark() {
  return (
    <tspan dx={4} className={styles.problem}>
      ▲<title>has a problem</title>
    </tspan>
  );
}

/** The cache's state, after the shield. */
function CacheChip({ word }: { readonly word: string }) {
  return (
    <tspan dx={4} className={styles.cacheChip}>
      {word}
    </tspan>
  );
}
