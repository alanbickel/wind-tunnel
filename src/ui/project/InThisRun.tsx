import { useId, useMemo } from "react";
import {
  componentInRun,
  type ComponentInRun,
  type ComponentRan,
} from "../../application/run-analysis/component-in-run";
import type { Finding } from "../../application/run-analysis/findings/finding";
import type { FindingsWording } from "../../application/run-analysis/findings/findings-wording";
import { SEVERITY_LABELS } from "../../application/run-analysis/findings/message-format";
import {
  accountInRun,
  sharedLimitsOf,
  type AccountWords,
  type SharedLimits,
} from "../../application/run-analysis/account-in-run";
import { ownerCacheLines } from "../../application/run-analysis/cache-rows";
import { StatusBadge } from "../diagram/StatusBadge";
import type { AccountLinks } from "../run/account-links";
import {
  ComponentLinksContext,
  type ComponentLinks,
} from "../run/component-links";
import type { ThroughAuthorizer } from "../../application/run-analysis/findings/finding-began-at";
import { AccountGauges } from "./AccountGauges";
import { useDisplayNames } from "./useDisplayNames";
import { MessageText } from "../run/MessageText";
import { RunColumn } from "../run/RunLines";
import type { RunMeaning } from "../run/useRunFindings";
import { Button } from "../shared/Button";
import styles from "./InThisRun.module.css";

/** The run on screen, as a component's details read it. */
export interface ThisRun {
  /** What the run means so far. */
  readonly meaning: RunMeaning;
  /** Whether the run is of an earlier version of the project. */
  readonly outOfDate: boolean;
  /** Whether the run is still going. */
  readonly going: boolean;
  /** Selects the run, as the verdict does (UX design §5, rule 4). */
  readonly onSelectRun: () => void;
  /** Selects an account the run names, if the project still has it. */
  readonly accounts: AccountLinks;
  /** Selects a component the run names, if the project still has it. */
  readonly components: ComponentLinks;
  /** Selects a finding of the run, which marks its boxes. */
  readonly onSelectFinding: (finding: Finding) => void;
  /** Selects a step, such as one a cache guards. */
  readonly onSelectStep: (step: StepAddress) => void;
}

/** A step, and the workflow it's in. */
export interface StepAddress {
  readonly workflowId: string;
  readonly stepId: string;
}

export interface InThisRunProps {
  readonly componentId: string;
  /** The component's name now, for one the run didn't have. */
  readonly name: string;
  readonly thisRun: ThisRun;
}

/**
 * A component's part of the run on screen, at the end of its details (UX
 * design §9): the out-of-date line, as the run's explanation opens with
 * it; its status, as its badge draws it, with what it refused; the
 * findings that name it, worded as the explanation words them, as plain
 * text; and "See the run", which selects the run. A component added since
 * the run says it wasn't in it.
 */
export function InThisRun({ componentId, name, thisRun }: InThisRunProps) {
  const headingId = useId();
  const { outOfDate, onSelectRun } = thisRun;
  const part = useComponentInRun(componentId, thisRun);
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h5 id={headingId} className={styles.heading}>
        In this run
      </h5>
      <RunColumn outOfDate={outOfDate}>
        <div className={styles.body}>
          <Part part={part} name={name} {...thisRun} />
          <SharedInAccount componentId={componentId} thisRun={thisRun} />
          <OwnerCaches ownerId={componentId} thisRun={thisRun} />
          <SeeTheRun onSelectRun={onSelectRun} />
        </div>
      </RunColumn>
    </section>
  );
}

interface AccountInThisRunProps {
  /** The account's ID in the run: the group's, or the implicit account's. */
  readonly accountId: string;
  readonly thisRun: ThisRun;
}

/**
 * An account's part of the run on screen, at the end of its inspector: the
 * limits that refused, each shared limit's gauge, and "See the run". The
 * default account's has the same.
 */
export function AccountInThisRun({
  accountId,
  thisRun,
}: AccountInThisRunProps) {
  const headingId = useId();
  const { meaning, outOfDate, onSelectRun } = thisRun;
  const words = useAccountWords(meaning);
  const part = useMemo(
    () => accountInRun({ run: meaning.run, accountId }, words),
    [meaning, accountId, words],
  );
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h5 id={headingId} className={styles.heading}>
        In this run
      </h5>
      <RunColumn outOfDate={outOfDate}>
        <div className={styles.body}>
          <RefusalLines lines={part.refusals} />
          <AccountGauges limits={part.limits} />
          <SeeTheRun onSelectRun={onSelectRun} />
        </div>
      </RunColumn>
    </section>
  );
}

/** How the run's accounts are worded: the types' display names and the run's names. */
function useAccountWords(meaning: RunMeaning): AccountWords {
  const typeNameOf = useDisplayNames();
  const { nameOf } = meaning.wording;
  return useMemo(() => ({ typeNameOf, nameOf }), [typeNameOf, nameOf]);
}

interface RefusalLinesProps {
  readonly lines: readonly string[];
}

/** "■ Refused 4,210 requests at its Lambda concurrency", one line a limit. */
function RefusalLines({ lines }: RefusalLinesProps) {
  return lines.map((line) => (
    <p key={line} className={styles.line}>
      <span aria-hidden="true">■ </span>
      {line}
    </p>
  ));
}

interface SeeTheRunProps {
  readonly onSelectRun: () => void;
}

/** "See the run", which selects the run. */
export function SeeTheRun({ onSelectRun }: SeeTheRunProps) {
  return (
    <p className={styles.line}>
      <Button variant="link" onClick={onSelectRun}>
        See the run
      </Button>
    </p>
  );
}

interface OwnerCachesProps {
  readonly ownerId: string;
  readonly thisRun: ThisRun;
}

/**
 * A line on each cache the component owns, "Its cache of fn-authorizer
 * (Get order) was off, so every request called fn-authorizer", each with a
 * link to its step; nothing for a component with no cache in the run.
 */
function OwnerCaches({ ownerId, thisRun }: OwnerCachesProps) {
  const { meaning, onSelectStep } = thisRun;
  const lines = useMemo(
    () => ownerCacheLines({ run: meaning.run, ownerId }),
    [meaning, ownerId],
  );
  return lines.map(({ stepId, workflowId, text, where }) => (
    <p key={stepId} className={styles.line}>
      {text}{" "}
      <Button
        variant="link"
        label={`See the step for ${where}`}
        onClick={() => {
          onSelectStep({ workflowId, stepId });
        }}
      >
        See the step
      </Button>
    </p>
  ));
}

interface SharedInAccountProps {
  readonly componentId: string;
  readonly thisRun: ThisRun;
}

/**
 * The gauges of the account limits a member takes from, headed "Shared in",
 * with the account as a link; nothing for a component that takes from none,
 * or that the run didn't have.
 */
function SharedInAccount({ componentId, thisRun }: SharedInAccountProps) {
  const headingId = useId();
  const { meaning, accounts } = thisRun;
  const words = useAccountWords(meaning);
  const shared = useMemo(
    () => sharedLimitsOf({ run: meaning.run, componentId }, words),
    [meaning, componentId, words],
  );
  if (shared === undefined) return null;
  return (
    <section aria-labelledby={headingId} className={styles.shared}>
      <h6 id={headingId} className={styles.line}>
        Shared in <AccountLink shared={shared} accounts={accounts} />
      </h6>
      <AccountGauges limits={shared.limits} />
    </section>
  );
}

interface AccountLinkProps {
  readonly shared: SharedLimits;
  readonly accounts: AccountLinks;
}

/** The account's name, a link that selects it, or plain text if it's gone. */
function AccountLink({ shared, accounts }: AccountLinkProps) {
  const { accountId, accountName } = shared;
  if (!accounts.has(accountId)) return accountName;
  return (
    <Button
      variant="link"
      onClick={() => {
        accounts.select(accountId);
      }}
    >
      {accountName}
    </Button>
  );
}

/** The component's part of the run, found again only when the run or the component changes. */
function useComponentInRun(
  componentId: string,
  { meaning, going }: ThisRun,
): ComponentInRun {
  return useMemo(
    () =>
      componentInRun({
        run: meaning.run,
        findings: meaning.findings,
        componentId,
        going,
      }),
    [meaning, componentId, going],
  );
}

interface PartProps extends ThisRun {
  readonly part: ComponentInRun;
  readonly name: string;
}

/** The status and findings, or that it wasn't in the run. */
function Part({ part, name, ...thisRun }: PartProps) {
  if (part.kind === "not-in-run") {
    return (
      <p className={styles.line}>
        {name} wasn&apos;t in this run: it was added since.
      </p>
    );
  }
  return <Ran part={part} {...thisRun} />;
}

interface RanProps extends ThisRun {
  readonly part: ComponentRan;
}

/** Its status, as a badge, then the findings that name it. */
function Ran({ part, outOfDate, going, meaning, ...links }: RanProps) {
  const { status, statusText, findings, throughAuthorizer } = part;
  return (
    <>
      <p className={styles.line}>
        <StatusBadge status={{ kind: status, word: statusText, outOfDate }} />
      </p>
      <ThroughAuthorizerLines
        items={throughAuthorizer}
        wording={meaning.wording}
        links={links}
      />
      <Findings findings={findings} going={going} wording={meaning.wording} />
    </>
  );
}

interface ThroughAuthorizerLinesProps {
  readonly items: readonly ThroughAuthorizer[];
  readonly wording: FindingsWording;
  readonly links: Pick<ThisRun, "components" | "onSelectFinding">;
}

/**
 * "53,898 of its requests failed because its authorizer failed: policy-store:
 * throttled", the component that refused as a link to its box, and a link to
 * the finding that counted them.
 */
function ThroughAuthorizerLines({
  items,
  wording,
  links,
}: ThroughAuthorizerLinesProps) {
  return items.map(({ finding, statement }, i) => (
    <p key={i} className={styles.line}>
      <ComponentLinksContext value={links.components}>
        <MessageText
          message={wording.phrasebook.word(statement, "long")}
          nameOf={wording.nameOf}
        />
      </ComponentLinksContext>{" "}
      <Button
        variant="link"
        onClick={() => {
          links.onSelectFinding(finding);
        }}
      >
        See the finding
      </Button>
    </p>
  ));
}

interface FindingsProps {
  readonly findings: readonly Finding[];
  readonly going: boolean;
  readonly wording: FindingsWording;
}

/**
 * Each finding's severity and summary, in the long form, as plain text:
 * selecting one would put the run's explanation in place of these
 * details. While the run goes there are none yet.
 */
function Findings({ findings, going, wording }: FindingsProps) {
  if (going) {
    return <p className={styles.line}>Its findings show when the run ends.</p>;
  }
  if (findings.length === 0) {
    return <p className={styles.line}>No finding names it.</p>;
  }
  return (
    <ul aria-label="Findings that name it" className={styles.findings}>
      {findings.map((finding, i) => (
        <li key={i}>
          {SEVERITY_LABELS[finding.severity]}:{" "}
          <MessageText
            message={wording.phrasebook.word(finding.summary, "long")}
            nameOf={wording.nameOf}
          />
        </li>
      ))}
    </ul>
  );
}
