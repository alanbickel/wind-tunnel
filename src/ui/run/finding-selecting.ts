import type {
  Finding,
  FindingKey,
  Fix,
} from "../../application/run-analysis/findings/finding";
import type { FixStep } from "../../application/run-analysis/findings/fix-steps";
import type { AccountLinks } from "./account-links";
import type { ComponentLinks } from "./component-links";

/**
 * Selecting a finding in the run's results (UX design §5). The screen
 * holds the selection; the findings only show it and ask to change it.
 */
export interface FindingSelecting {
  /** The selected finding, if one is. */
  readonly selected: FindingKey | undefined;
  readonly onSelect: (finding: Finding) => void;
  /** Clears the selection, as Escape does, leaving the focus where it is. */
  readonly onClear: () => void;
  /**
   * Whether the finding's component has gone from the project since the
   * run: the finding is worded from the run's copy (ADR-0018).
   */
  readonly isGone: (key: FindingKey) => boolean;
  /**
   * Selects the accounts the findings name. Without it, an account's name
   * is plain text.
   */
  readonly accounts?: AccountLinks;
  /**
   * Selects the components a finding's sentence links, such as the one a
   * failed authorizer began at. Without it, they're plain text.
   */
  readonly components?: ComponentLinks;
  /**
   * The steps a fix is about, to follow its words with links to them. Without
   * it, a fix shows no links.
   */
  readonly fixSteps?: FixStepLinks;
}

/** The "In this project" links of the fixes that are about a setting. */
export interface FixStepLinks {
  /** The steps `fix` is about for the findings that carry it. */
  readonly of: (fix: Fix, findings: readonly Finding[]) => readonly FixStep[];
  /** Selects the step, where its setting is made. */
  readonly select: (step: FixStep) => void;
}
