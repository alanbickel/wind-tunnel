import type { ComponentRegistry } from "../../domain/components/component-registry";
import { findRunIssues } from "../../domain/components/find-run-issues";
import { IMPLICIT_ACCOUNT_ID, type Project } from "../../domain/model/project";
import type { Selection } from "../details/selection";
import type { AccountIssue } from "../../domain/model/run-issue";
import {
  accountIssueParts,
  runIssueNames,
  sentenceText,
  type AccountSentence,
  type RunIssueNames,
} from "./run-issue-phrases";

/**
 * One account's run issue as a screen shows it (ADR-0027 decision 5.3): the
 * sentence for the fields and the overview, and the short reason beside
 * Run, each with the account's name apart, to draw as a link.
 */
export interface AccountIssueView {
  /** The account's group ID, or the implicit account's. */
  readonly accountId: string;
  /** The component type whose members over-reserve, e.g. `"lambda"`. */
  readonly componentType: string;
  /** The account's name, or "the default account". */
  readonly accountName: string;
  /** What selecting the account selects. */
  readonly selection: Selection;
  /** "In prod, the Lambda functions reserve 950 in all, but ...". */
  readonly sentence: AccountSentence;
  readonly text: string;
  /** "prod's functions reserve too much". */
  readonly reason: AccountSentence;
  readonly reasonText: string;
  /** "prod's functions now reserve too much: runs are stopped until it's fixed." */
  readonly startedText: string;
  /** "prod's reservations fit again." */
  readonly endedText: string;
}

/** Every account issue of a project, in the order the accounts are built. */
export interface AccountIssueViewsInput {
  readonly project: Project;
  readonly registry: ComponentRegistry;
}

/** The project's account issues as screens show them. */
export function accountIssueViews({
  project,
  registry,
}: AccountIssueViewsInput): AccountIssueView[] {
  const { accounts } = findRunIssues(project, registry);
  const names = runIssueNames(project, registry);
  return [...accounts.values()]
    .flat()
    .map((issue) => accountIssueView(issue, names));
}

/** One issue, as screens show it. */
export function accountIssueView(
  issue: AccountIssue,
  names: RunIssueNames,
): AccountIssueView {
  const sentence = accountIssueParts(issue, names);
  const { accountName } = sentence;
  const reason: AccountSentence = {
    lead: "",
    accountName,
    tail: "'s functions reserve too much",
  };
  return {
    accountId: issue.accountId,
    componentType: issue.componentType,
    accountName,
    selection:
      issue.accountId === IMPLICIT_ACCOUNT_ID
        ? { kind: "default-account" }
        : { kind: "group", groupId: issue.accountId },
    sentence,
    text: sentenceText(sentence),
    reason,
    reasonText: sentenceText(reason),
    startedText: `${accountName}'s functions now reserve too much: runs are stopped until it's fixed.`,
    endedText: `${accountName}'s reservations fit again.`,
  };
}

/** The key that says two views are the same issue: one account, one type. */
function viewKey(view: AccountIssueView): string {
  return `${view.accountId}\u0000${view.componentType}`;
}

/**
 * What to announce after an edit: each issue that started ("prod's functions
 * now reserve too much: ..."), then each that ended ("prod's reservations
 * fit again."). Nothing for an issue that went on.
 */
export function accountIssueChanges(
  before: readonly AccountIssueView[],
  after: readonly AccountIssueView[],
): string[] {
  const had = new Set(before.map(viewKey));
  const has = new Set(after.map(viewKey));
  return [
    ...after
      .filter((view) => !had.has(viewKey(view)))
      .map((v) => v.startedText),
    ...before.filter((view) => !has.has(viewKey(view))).map((v) => v.endedText),
  ];
}
