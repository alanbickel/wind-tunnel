import type { ComponentRegistry } from "../../domain/components/component-registry";
import { IMPLICIT_ACCOUNT_ID, type Project } from "../../domain/model/project";
import type {
  AccountIssue,
  StepIssue,
  UncalledStep,
  WorkloadIssue,
} from "../../domain/model/run-issue";
import type { IssuePath } from "../../domain/model/validation-issue";
import {
  handleKind,
  type KindHandlers,
} from "../../domain/shared/kind-handlers";
import {
  componentNames,
  type ComponentNames,
} from "../run-analysis/component-names";
import { listOf } from "../shared/list-of";

/** How the phrases name what an issue is about: by name, never by ID (UX §5). */
export interface RunIssueNames {
  readonly component: ComponentNames;
  /** A workflow's name, by ID; an ID the project doesn't have reads as itself. */
  readonly workflow: (workflowId: string) => string;
  /** An account's name: its group's, or "the default account" for the implicit one. */
  readonly account: (accountId: string) => string;
  /** A component type's display name; a type the registry lacks reads as itself. */
  readonly typeName: (type: string) => string;
}

/** How a project's components and workflows are named in messages. */
export function runIssueNames(
  project: Project,
  registry: ComponentRegistry,
): RunIssueNames {
  const byId = new Map(project.workflows.map((w) => [w.id, w.name]));
  const groups = new Map(
    project.architecture.accountGroups.map((g) => [g.id, g.name]),
  );
  return {
    component: componentNames(project, registry),
    workflow: (workflowId) => byId.get(workflowId) ?? workflowId,
    account: (accountId) =>
      accountId === IMPLICIT_ACCOUNT_ID
        ? "the default account"
        : (groups.get(accountId) ?? accountId),
    typeName: (type) => registry.get(type)?.displayName ?? type,
  };
}

/**
 * One step issue, and the workflows that have it. The same issue in two
 * workflows (both call a removed component) is said once, naming both.
 */
export interface StepIssueGroup {
  readonly issue: StepIssue;
  /** At least one; in the order the workload's mix names them. */
  readonly workflowIds: readonly string[];
}

/**
 * A step issue as a sentence, e.g. "Get order and Create order call
 * orders-db from fn-orders, which has no edge to it."
 */
export function stepIssueText(
  group: StepIssueGroup,
  names: RunIssueNames,
): string {
  const { issue, workflowIds } = group;
  const subject = {
    who: listOf(workflowIds.map(names.workflow)),
    plural: workflowIds.length > 1,
  };
  return handleKind(stepPhrases(subject, names), issue);
}

/**
 * A step issue as the step's outline says it, under the step: "This step
 * calls a component that isn't in the architecture any more." (UX design
 * §2.4 step 5).
 */
export function stepIssueOnStep(
  issue: StepIssue,
  names: RunIssueNames,
): string {
  const subject = { who: "This step", plural: false };
  return handleKind(stepPhrases(subject, names), issue);
}

/**
 * A step issue's sentence without its subject, starting with the verb's
 * space: " calls a component that isn't in the architecture any more." A
 * screen puts the step's name, drawn as a link, in front of it.
 */
export function stepIssueTail(issue: StepIssue, names: RunIssueNames): string {
  return handleKind(stepPhrases({ who: "", plural: false }, names), issue);
}

/**
 * What a step issue's sentence says about anything but its workflows. Issues
 * with the same key read the same, so they're said once, naming every
 * workflow that has one. It's the sentence itself, so the two can't drift.
 */
export function stepIssueKey(issue: StepIssue, names: RunIssueNames): string {
  return stepIssueText({ issue, workflowIds: [""] }, names);
}

/** A workload's own issue as a sentence, e.g. "The mix has no workflows." */
export function workloadIssueText(
  issue: WorkloadIssue,
  names: RunIssueNames,
): string {
  return handleKind(workloadPhrases(names), issue);
}

/**
 * An account's issue as a sentence, e.g. "In the default account, the
 * Lambda functions reserve 950 in all, but at most 900 can be reserved: AWS
 * keeps 100 unreserved."
 */
export function accountIssueText(
  issue: AccountIssue,
  names: RunIssueNames,
): string {
  return sentenceText(accountIssueParts(issue, names));
}

/**
 * A sentence with an account's name in it, in three parts so a screen can
 * draw the name as a link that selects the account.
 */
export interface AccountSentence {
  /** What comes before the name. */
  readonly lead: string;
  /** The account's name, or "the default account". */
  readonly accountName: string;
  /** What comes after it. */
  readonly tail: string;
}

/** The sentence as one string. */
export function sentenceText({
  lead,
  accountName,
  tail,
}: AccountSentence): string {
  return `${lead}${accountName}${tail}`;
}

/** An account's issue as `accountIssueText` says it, with the account's name apart. */
export function accountIssueParts(
  issue: AccountIssue,
  names: RunIssueNames,
): AccountSentence {
  const { accountId, componentType, reserved, allowed, minUnreserved } = issue;
  const what = names.typeName(componentType);
  return {
    lead: "In ",
    accountName: names.account(accountId),
    tail: `, the ${what} functions reserve ${String(reserved)} in all, but at most ${String(allowed)} can be reserved: AWS keeps ${String(minUnreserved)} unreserved.`,
  };
}

/** What a step issue's sentence starts with: its workflows, or the step. */
interface Subject {
  /** E.g. "Get order and Create order", or "This step". */
  readonly who: string;
  /** Whether the verb is plural: "call" rather than "calls". */
  readonly plural: boolean;
}

/** Each step issue's sentence, with `subject` doing what the step does. */
function stepPhrases(
  { who, plural }: Subject,
  names: RunIssueNames,
): KindHandlers<StepIssue, string> {
  // "Get order calls", "Get order and Create order call".
  const verb = (singular: string) =>
    plural ? singular.slice(0, -1) : singular;
  const name = names.component;
  return {
    // Once removed, a component has no name to give: the step keeps only
    // its id, which is never shown (UX design §2.4 step 5).
    "unknown-component": () =>
      `${who} ${verb("calls")} a component that isn't in the architecture any more.`,
    "missing-edge": ({ fromId, toId }) =>
      `${who} ${verb("calls")} ${name(toId)} from ${name(fromId)}, which has no edge to it.`,
    "action-not-accepted": ({ componentId, action, accepted }) =>
      `${who} ${verb("asks")} ${name(componentId)} to "${action}", but it accepts only ${listOf(accepted.map((a) => `"${a}"`))}.`,
    "async-not-on-enqueue": ({ action }) =>
      `${who} ${verb("gives")} async work to a "${action}" step; only "enqueue" steps can have it.`,
    "async-not-delivered": ({ componentId }) =>
      `${who} ${verb("gives")} ${name(componentId)} async work to deliver, but only queue-like components can deliver it.`,
    "invalid-request-settings": ({
      componentId,
      action,
      settingPath,
      message,
    }) =>
      `${who} ${verb("gives")} ${name(componentId)} ${invalidSetting(settingPath, "request settings")} for "${action}" (${message}).`,
    ...cachePhrases({ who, plural }, names),
    ...authorizerPhrases({ who, plural }, names),
  };
}

/** The step issues about an authorizer step's place and type (ADR-0029). */
type AuthorizerStepIssue = Extract<
  StepIssue,
  { kind: `authorizer-${string}` | "not-an-authorizer" }
>;

/** Each authorizer issue's sentence, with `subject` doing what the step does. */
function authorizerPhrases(
  { who, plural }: Subject,
  names: RunIssueNames,
): KindHandlers<AuthorizerStepIssue, string> {
  const verb = (singular: string) =>
    plural ? singular.slice(0, -1) : singular;
  const name = names.component;
  return {
    "authorizer-not-a-call": ({ componentId, step }) =>
      `${who} ${verb("makes")} ${UNCALLED_STEPS[step]} on ${name(componentId)} an authorizer, but only a call can authorize its caller: make it the first call of the component it authorizes.`,
    "authorizer-not-first": ({ componentId, callerId }) =>
      `${who} ${verb("calls")} ${name(componentId)} as an authorizer after ${name(callerId)}'s other calls: make it ${name(callerId)}'s first call, so nothing runs before the request is authorized.`,
    "not-an-authorizer": ({ componentId, action, authorizerAction }) =>
      authorizerAction === undefined
        ? `${who} ${verb("makes")} ${name(componentId)} an authorizer, but it can't be one: call a component that can, such as a Lambda function or a Cognito user pool.`
        : `${who} ${verb("asks")} ${name(componentId)} to authorize with "${action}", but it authorizes with "${authorizerAction}": change the step's action.`,
  };
}

/** The step issues about a cache that guards a call (ADR-0028). */
type CacheStepIssue = Extract<
  StepIssue,
  { kind: `cache-${string}` | "invalid-cache-settings" }
>;

/** Each cache issue's sentence, with `subject` doing what the step does. */
function cachePhrases(
  { who, plural }: Subject,
  names: RunIssueNames,
): KindHandlers<CacheStepIssue, string> {
  const verb = (singular: string) =>
    plural ? singular.slice(0, -1) : singular;
  const name = names.component;
  return {
    "cache-owner-without-caches": ({ ownerId, ownerExists }) =>
      `${who} ${verb("guards")} a call with a cache in ${ownerExists ? `${name(ownerId)}, which holds no caches` : "a component that isn't in the architecture any more"}.`,
    "cache-on-uncalled-step": ({ componentId, step }) =>
      `${who} ${verb("guards")} ${UNCALLED_STEPS[step]} on ${name(componentId)} with a cache, but only a call can be cached.`,
    "invalid-cache-settings": ({ ownerId, settingPath, message }) =>
      `${who} ${verb("gives")} the cache in ${name(ownerId)} ${invalidSetting(settingPath, "cache settings")} (${message}).`,
    "cache-on-checked-authorizer": ({ componentId }) =>
      `${who} ${verb("guards")} the authorizer ${name(componentId)} with a cache, but the caller checks requests against it without calling it, so there's nothing to cache: remove the cache.`,
  };
}

/** How a step that isn't a call is named: the workflow's first step, or async work. */
const UNCALLED_STEPS: Record<UncalledStep, string> = {
  root: "the first step",
  async: "async work",
};

/**
 * What's wrong in a step's request or cache settings: "an invalid
 * itemSizeKb", or "invalid request settings" when the problem is with the
 * settings as a whole, such as a key they don't take.
 */
function invalidSetting(settingPath: IssuePath, settings: string): string {
  if (settingPath.length === 0) return `invalid ${settings}`;
  return `an invalid ${settingPath.join(".")}`;
}

/** Each workload issue's sentence. */
function workloadPhrases(
  names: RunIssueNames,
): KindHandlers<WorkloadIssue, string> {
  return {
    "empty-mix": () => "The mix has no workflows.",
    "unknown-workflow": ({ workflowId }) =>
      `The mix names a workflow that isn't in the project: "${workflowId}".`,
    "repeated-workflow": ({ workflowId }) =>
      `The mix names ${names.workflow(workflowId)} more than once.`,
    "weight-not-positive": ({ workflowId, weight }) =>
      `The mix gives ${names.workflow(workflowId)} a weight of ${String(weight)}; weights must be positive.`,
    "empty-profile": () => "The profile has no points.",
    "profile-time-not-increasing": ({ atMs, previousAtMs }) =>
      `The profile's times must increase; ${seconds(atMs)} comes after ${seconds(previousAtMs)}.`,
    "negative-rate": ({ atMs, requestsPerSec }) =>
      `The profile's rate at ${seconds(atMs)} is ${String(requestsPerSec)} requests per second; rates can't be negative.`,
  };
}

/** A time in the seconds users enter, e.g. "10 s". */
function seconds(timeMs: number): string {
  return `${String(timeMs / 1000)} s`;
}
