import type { ComponentRegistry } from "../../domain/components/component-registry";
import type { StepIssue } from "../../domain/model/run-issue";
import type { Project, Step } from "../../domain/model/project";
import type { StepIssueSaid } from "../run-checks/workflow-run-checks";
import { isCacheEditable } from "./cache-details";
import type { IssueFix, OutlineIssue } from "./details";

/** The step issue kinds about authorizers and caches, which UX §7's table gives a fix. */
export type FixableKind = Extract<
  StepIssue["kind"],
  | "authorizer-not-first"
  | "authorizer-not-a-call"
  | "not-an-authorizer"
  | "cache-on-checked-authorizer"
  | "cache-owner-without-caches"
  | "cache-on-uncalled-step"
  | "invalid-cache-settings"
>;

/** A step, and what its fix is chosen from. */
export interface FixInput {
  readonly project: Project;
  readonly registry: ComponentRegistry | undefined;
  readonly step: Step;
  /** The step's component's name, for what Undo and the polite region say. */
  readonly name: string;
}

type FixKind = IssueFix["kind"];
type FixRule = (input: FixInput) => FixKind | undefined;

const MAKE_AUTHORIZER: FixRule = () => "make-authorizer";
const MAKE_ORDINARY: FixRule = () => "make-ordinary";
const REMOVE_CACHE: FixRule = () => "remove-cache";

/**
 * Each fixable kind's fix. A bad cache setting on an authorizer step is fixed
 * in the Cache section's field; where that section is read-only, there is
 * no field, so the fix is to remove the cache.
 */
export const STEP_ISSUE_FIXES: Record<FixableKind, FixRule> = {
  "authorizer-not-first": MAKE_AUTHORIZER,
  "authorizer-not-a-call": MAKE_ORDINARY,
  "not-an-authorizer": MAKE_ORDINARY,
  "cache-on-checked-authorizer": REMOVE_CACHE,
  "cache-owner-without-caches": REMOVE_CACHE,
  "cache-on-uncalled-step": REMOVE_CACHE,
  "invalid-cache-settings": ({ project, registry, step }) =>
    registry && isCacheEditable({ project, registry, step, caller: undefined })
      ? undefined
      : "remove-cache",
};

/** What each fix says to Undo and the polite region, by the step's component name. */
const FIX_WORDS: Record<FixKind, (name: string) => IssueFix> = {
  "make-authorizer": (name) => ({
    kind: "make-authorizer",
    label: "Make it the first call",
    undoName: `Make ${name} the first call`,
    announcement: `${name} is the first call now.`,
  }),
  "make-ordinary": (name) => ({
    kind: "make-ordinary",
    label: "Make it an ordinary call",
    undoName: `Make ${name} an ordinary call`,
    announcement: `${name} is an ordinary call now.`,
  }),
  "remove-cache": (name) => ({
    kind: "remove-cache",
    label: "Remove the cache",
    undoName: `Remove ${name}'s cache`,
    announcement: `${name}'s cache is removed.`,
  }),
};

/** The fix for one issue on a step; undefined for a kind that has none. */
export function fixOf(
  issue: StepIssueSaid,
  input: FixInput,
): IssueFix | undefined {
  const rules: Partial<Record<StepIssue["kind"], FixRule>> = STEP_ISSUE_FIXES;
  const kind = rules[issue.kind]?.(input);
  if (kind === undefined) return undefined;
  return FIX_WORDS[kind](input.name);
}

/** A step's issues, each beside its fix. */
export function outlineIssues(
  issues: readonly StepIssueSaid[],
  input: FixInput,
): readonly OutlineIssue[] {
  return issues.map((issue) => ({
    sentence: issue.sentence,
    fix: fixOf(issue, input),
  }));
}
