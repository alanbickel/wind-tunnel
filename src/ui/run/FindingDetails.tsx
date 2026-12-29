import { Fragment, type ReactNode } from "react";
import type { FixStep } from "../../application/run-analysis/findings/fix-steps";
import { Button } from "../shared/Button";
import type {
  Claim,
  Finding,
  Fix,
} from "../../application/run-analysis/findings/finding";
import { at, say } from "../../application/run-analysis/findings/message";
import {
  CLAIM_LABELS,
  SCOPE_LABELS,
} from "../../application/run-analysis/findings/message-format";
import type { Statement } from "../../application/run-analysis/findings/phrase";
import type { FindingText } from "./finding-text";
import type { FixStepLinks } from "./finding-selecting";
import type { KindHandlers } from "../../domain/shared/kind-handlers";
import { dispatchKind } from "../shared/kind-dispatch";
import { repositoryFileUrl } from "../shared/repository-links";
import styles from "./FindingDetails.module.css";

/** Where a finding's Learn more anchors point. */
const LEARN_MORE_DOC = "docs/learning/aws-did-you-know.md";

export interface FindingDetailsProps {
  readonly finding: Finding;
  readonly text: FindingText;
  /** Where the finding's fixes about a setting link to. */
  readonly fixSteps?: FixStepLinks;
}

/**
 * What a finding's explain-this control opens: why, in causal order; when
 * its cause began; what would fix it, with the evidence for each fix; and
 * where to learn more. The CLI lists the same, in the same order.
 */
export function FindingDetails({
  finding,
  text,
  fixSteps,
}: FindingDetailsProps) {
  const links: FixLinks | undefined = fixSteps && {
    stepsOf: (fix) => fixSteps.of(fix, [finding]),
    select: fixSteps.select,
  };
  return (
    <>
      <Reasons reasons={finding.reasons} text={text} />
      <CauseBegan finding={finding} text={text} />
      <Fixes fixes={finding.fixes} text={text} links={links} />
      <LearnMore anchor={finding.learnMore} />
    </>
  );
}

interface ReasonsProps {
  readonly reasons: readonly Statement[];
  readonly text: FindingText;
}

function Reasons({ reasons, text }: ReasonsProps) {
  if (reasons.length === 0) return null;
  return (
    <ul className={styles.list}>
      {reasons.map((reason, i) => (
        <li key={i}>{text.statement(reason)}</li>
      ))}
    </ul>
  );
}

interface CauseBeganProps {
  readonly finding: Finding;
  readonly text: FindingText;
}

function CauseBegan({ finding: { causeWindow }, text }: CauseBeganProps) {
  if (causeWindow === undefined) return null;
  return <p>{text.message(say`Cause began at ${at(causeWindow.fromMs)}.`)}</p>;
}

/** How a fix finds the steps it's about, and selects one. */
export interface FixLinks {
  readonly stepsOf: (fix: Fix) => readonly FixStep[];
  readonly select: (step: FixStep) => void;
}

export interface FixesProps {
  readonly fixes: readonly Fix[];
  readonly text: FindingText;
  /** Without it, no fix shows links to steps. */
  readonly links?: FixLinks;
}

function Fixes({ fixes, text, links }: FixesProps) {
  if (fixes.length === 0) return null;
  return (
    <>
      <p className={styles.listHeading}>Fixes:</p>
      <FixList fixes={fixes} text={text} links={links} />
    </>
  );
}

/**
 * Each fix: its scope label, its message, then, for a fix about a setting,
 * "In this project:" and links to the steps where it's set, and its
 * evidence, with the fidelity entries where a difference from AWS could
 * matter. A finding's explanation lists its fixes so, and the run's
 * explanation its Try.
 */
export function FixList({ fixes, text, links }: FixesProps) {
  return (
    <ul className={styles.list}>
      {fixes.map((fix, i) => (
        <li key={i}>
          <strong>{SCOPE_LABELS[fix.scope]}:</strong>{" "}
          {text.message(fix.message)}
          <StepLinks
            steps={links?.stepsOf(fix) ?? []}
            select={links?.select}
          />{" "}
          (
          <ClaimText claim={fix.claim} />
          {fidelityText(fix)})
        </li>
      ))}
    </ul>
  );
}

interface StepLinksProps {
  readonly steps: readonly FixStep[];
  readonly select: FixLinks["select"] | undefined;
}

/** " In this project: Get order's, Create order's", each a button that selects its step. */
function StepLinks({ steps, select }: StepLinksProps) {
  if (steps.length === 0 || select === undefined) return null;
  return (
    <>
      {" "}
      <strong>In this project:</strong>{" "}
      {steps.map((step, i) => (
        <Fragment key={step.stepId}>
          {i > 0 && ", "}
          <Button
            variant="link"
            onClick={() => {
              select(step);
            }}
          >
            {step.label}
          </Button>
        </Fragment>
      ))}
    </>
  );
}

interface ClaimTextProps {
  readonly claim: Claim;
}

/** The fix's evidence: a page's link, a test's name, or a labeled guess. */
function ClaimText({ claim }: ClaimTextProps) {
  return dispatchKind(CLAIM_VIEWS, claim);
}

const CLAIM_VIEWS: KindHandlers<Claim, ReactNode> = {
  documented: ({ title, url }) => (
    <>
      {CLAIM_LABELS.documented}: <a href={url}>{title}</a>
    </>
  ),
  observed: ({ test }) => (
    <>
      {CLAIM_LABELS.observed}: &ldquo;{test}&rdquo;
    </>
  ),
  assumption: () => CLAIM_LABELS.assumption,
};

/** "; fidelity SQS-3, SQS-4", where a difference from AWS could matter. */
function fidelityText({ fidelityIds }: Fix): string {
  if (fidelityIds.length === 0) return "";
  return `; fidelity ${fidelityIds.join(", ")}`;
}

interface LearnMoreProps {
  readonly anchor: string | undefined;
}

function LearnMore({ anchor }: LearnMoreProps) {
  if (anchor === undefined) return null;
  return (
    <p>
      <a href={repositoryFileUrl(LEARN_MORE_DOC, anchor)}>
        Learn more: AWS did you know
      </a>
    </p>
  );
}
