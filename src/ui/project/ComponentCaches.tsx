import { useId } from "react";
import type {
  ComponentDetails,
  GuardedStep,
} from "../../application/details/details";
import { Button } from "../shared/Button";
import styles from "./GroupSections.module.css";
import type { ProjectSelection } from "./useSelection";

export interface ComponentCachesProps {
  readonly details: ComponentDetails;
  /** Selects a guarded step, from its link. */
  readonly onSelect: ProjectSelection["selectWithin"];
}

/**
 * The steps a component's cache guards (UX design §7, "An authorizer's
 * cache"): one line each, with its workflow and its state, and a link that
 * selects the step, where its cache is edited. Nothing for a component whose
 * cache guards none.
 */
export function ComponentCaches({ details, onSelect }: ComponentCachesProps) {
  const headingId = useId();
  const { caches } = details;
  if (caches.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h5 id={headingId} className={styles.heading}>
        Caches
      </h5>
      <ul className={styles.members}>
        {caches.map((guarded) => (
          <li key={guarded.stepId} className={styles.member}>
            <GuardedLine guarded={guarded} onSelect={onSelect} />
          </li>
        ))}
      </ul>
    </section>
  );
}

interface GuardedLineProps extends Pick<ComponentCachesProps, "onSelect"> {
  readonly guarded: GuardedStep;
}

/** "W · auth-fn · invoke: off", the step as a link. */
function GuardedLine({ guarded, onSelect }: GuardedLineProps) {
  const { workflowId, stepId } = guarded;
  return (
    <>
      <Button
        variant="link"
        onClick={() => {
          onSelect({ kind: "step", workflowId, stepId }, "heading");
        }}
      >
        {`${guarded.workflowName} · ${guarded.label}`}
      </Button>
      <span>: {guarded.stateWord}</span>
    </>
  );
}
