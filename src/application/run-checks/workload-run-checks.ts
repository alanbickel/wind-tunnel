import type { ComponentRegistry } from "../../domain/components/component-registry";
import {
  findRunIssues,
  type RunIssues,
} from "../../domain/components/find-run-issues";
import type { Project, Workload } from "../../domain/model/project";
import type {
  AccountIssue,
  StepIssue,
  WorkloadIssue,
} from "../../domain/model/run-issue";
import type { ValidationIssue } from "../../domain/model/validation-issue";
import { accountIssueView, type AccountIssueView } from "./account-issue-views";
import { problemCount } from "./problem-count";
import { stepAt } from "../../domain/model/step-tree";
import type { StepSelection } from "../details/selection";
import { stepPathOf } from "./workflow-run-checks";
import {
  accountIssueText,
  runIssueNames,
  stepIssueKey,
  stepIssueTail,
  stepIssueText,
  workloadIssueText,
  type RunIssueNames,
  type StepIssueGroup,
} from "./run-issue-phrases";

/** Whether one workload can run, and if not, why. */
export interface WorkloadRunCheck {
  readonly workloadId: string;
  /** True when nothing stops a run of it. */
  readonly canRun: boolean;
  /**
   * The workload's own issues, with their paths and as sentences: its mix
   * and its profile, not the workflows' steps. They show where they are.
   */
  readonly ownIssues: readonly ValidationIssue[];
  /** "1 problem", "2 problems": one per own issue; undefined for none. */
  readonly problems: string | undefined;
  /**
   * Each issue that stops it, worded by name, with its path into the
   * project: the workload's own, then those of the workflows in its mix.
   */
  readonly issues: readonly ValidationIssue[];
  /**
   * The issues as sentences, an issue that several workflows share said
   * once, naming them all. Empty when it can run.
   */
  readonly reasons: readonly string[];
  /**
   * One message for the run group, beside Run: "Lunch rush can't run yet: Get order
   * and Create order call a component that isn't in the architecture any more."
   * Empty when it can run.
   */
  readonly summary: string;
  /**
   * The summary with only the workload's own reasons, its workflows' too,
   * and none of the accounts': the overview lists each account issue once,
   * on its own. Empty when it has no reason of its own.
   */
  readonly ownSummary: string;
  /**
   * "Lunch rush can't run yet:", which comes before `ownReasons` beside Run.
   * Empty when it has no reason of its own.
   */
  readonly cantRunLead: string;
  /**
   * The workload's own reasons as the run group shows them: each step issue
   * on its own step, the step's name a link. Said once per step.
   */
  readonly ownReasons: readonly OwnReason[];
  /** The account issues that stop it, as screens show them; they stop every workload. */
  readonly accountIssues: readonly AccountIssueView[];
}

/** Each workload's check, by workload ID. */
export type WorkloadRunChecks = ReadonlyMap<string, WorkloadRunCheck>;

export interface WorkloadRunChecksInput {
  /** A project whose architecture is valid, as every opened project's is. */
  readonly project: Project;
  readonly registry: ComponentRegistry;
}

/**
 * Which of a project's workloads can run (ADR-0019, decision 2). A
 * workload's run issues are its own and those of the workflows in its mix,
 * so a broken workflow stops only the workloads that use it.
 */
export function workloadRunChecks({
  project,
  registry,
}: WorkloadRunChecksInput): WorkloadRunChecks {
  const runIssues = findRunIssues(project, registry);
  const names = runIssueNames(project, registry);
  return new Map(
    project.workloads.map((workload) => [
      workload.id,
      checkOf({ project, workload, runIssues }, names),
    ]),
  );
}

/** One workload of the project, to check on its own. */
export interface WorkloadRunCheckInput extends WorkloadRunChecksInput {
  /** One of the project's workloads. */
  readonly workload: Workload;
}

/** Whether one of a project's workloads can run, as `workloadRunChecks` says. */
export function workloadRunCheck(
  input: WorkloadRunCheckInput,
): WorkloadRunCheck {
  const { project, registry, workload } = input;
  const runIssues = findRunIssues(project, registry);
  const names = runIssueNames(project, registry);
  return checkOf({ project, workload, runIssues }, names);
}

interface CheckInput {
  readonly project: Project;
  readonly workload: Workload;
  readonly runIssues: RunIssues;
}

/** The step a reason is about, as a screen draws it: a name that is a link. */
export interface StepReasonLink {
  /** "Write item's orders-db step": the workflow, and the component the step calls. */
  readonly name: string;
  /** What selecting the step selects: its workflow opens with it selected. */
  readonly selection: StepSelection;
}

/**
 * One reason the workload can't run, in three parts so a screen can draw the
 * step's name as a link that selects it. A reason that isn't about a step
 * (the workload's own) is all `lead`.
 */
export interface OwnReason {
  /** What comes before the step's name; the whole reason when there is no step. */
  readonly lead: string;
  readonly step: StepReasonLink | undefined;
  /** What comes after the step's name. */
  readonly tail: string;
}

/** A step issue, and the workflow it's in. */
interface OwnedStepIssue {
  readonly issue: StepIssue;
  readonly workflowId: string;
}

function checkOf(at: CheckInput, names: RunIssueNames): WorkloadRunCheck {
  const { workload, runIssues } = at;
  const own = runIssues.workloads.get(workload.id) ?? [];
  const steps = mixStepIssues(at);
  const ownIssues = own.map((issue) => ownIssue(issue, names));
  const accounts = accountIssues(runIssues);
  const issues = [
    ...ownIssues,
    ...steps.map((owned) => stepIssue(owned, names)),
    ...accounts.map((issue) => accountIssue(issue, names)),
  ];
  const ownReasons = ownReasonsOf({ own, steps }, names);
  const reasons = [
    ...ownReasons,
    ...accounts.map((i) => accountIssueText(i, names)),
  ];
  const canRun = issues.length === 0;
  return {
    workloadId: workload.id,
    canRun,
    ownIssues,
    problems: problemCount(ownIssues.length),
    issues,
    reasons,
    summary: canRun ? "" : summaryOf(workload, reasons),
    ownSummary: summaryOf(workload, ownReasons),
    ...runGroupReasons({ at, own, steps }, names),
    accountIssues: accounts.map((issue) => accountIssueView(issue, names)),
  };
}

/** A workload's own issues, and the step issues of the workflows in its mix. */
interface OwnReasonsInput {
  readonly own: readonly WorkloadIssue[];
  readonly steps: readonly OwnedStepIssue[];
}

/** The reasons that are the workload's or its workflows', not an account's. */
function ownReasonsOf(
  { own, steps }: OwnReasonsInput,
  names: RunIssueNames,
): string[] {
  return [
    ...own.map((issue) => workloadIssueText(issue, names)),
    ...groupByIssue(steps, names).map((group) => stepIssueText(group, names)),
  ];
}

/** What the own reasons as the run group shows them are drawn from. */
interface OwnReasonViewsInput extends OwnReasonsInput {
  readonly at: CheckInput;
}

/** What comes before the own reasons beside Run, and the reasons themselves. */
function runGroupReasons(
  input: OwnReasonViewsInput,
  names: RunIssueNames,
): Pick<WorkloadRunCheck, "cantRunLead" | "ownReasons"> {
  const ownReasons = ownReasonViews(input, names);
  const cantRunLead =
    ownReasons.length === 0 ? "" : cantRunLeadOf(input.at.workload);
  return { cantRunLead, ownReasons };
}

/**
 * The own reasons for the run group: the workload's own as sentences, then
 * each step issue on its step, with the step's name apart to draw as a link.
 * A step issue whose step can't be found reads as the grouped sentence.
 */
function ownReasonViews(
  { at, own, steps }: OwnReasonViewsInput,
  names: RunIssueNames,
): OwnReason[] {
  const views = new Map<string, OwnReason>();
  for (const owned of steps) {
    const view = stepReason({ at, owned }, names);
    const stepId = view.step?.selection.stepId ?? "";
    const key = `${owned.workflowId}\u0000${stepId}\u0000${view.lead}${view.tail}`;
    views.set(key, view);
  }
  return [
    ...own.map((issue) => ({
      lead: workloadIssueText(issue, names),
      step: undefined,
      tail: "",
    })),
    ...views.values(),
  ];
}

/** A step issue, and where to find its step. */
interface StepReasonInput {
  readonly at: CheckInput;
  readonly owned: OwnedStepIssue;
}

function stepReason(
  { at, owned }: StepReasonInput,
  names: RunIssueNames,
): OwnReason {
  const { issue, workflowId } = owned;
  const step = stepAt(at.project, stepPathOf(issue));
  if (step === undefined) {
    const text = stepIssueText({ issue, workflowIds: [workflowId] }, names);
    return { lead: text, step: undefined, tail: "" };
  }
  const exists = at.project.architecture.components.some(
    (c) => c.id === step.componentId,
  );
  const what = exists ? `${names.component(step.componentId)} step` : "step";
  return {
    lead: "",
    step: {
      name: `${names.workflow(workflowId)}'s ${what}`,
      selection: { kind: "step", workflowId, stepId: step.id },
    },
    tail: stepIssueTail(issue, names),
  };
}

/** "Lunch rush can't run yet:". */
function cantRunLeadOf(workload: Workload): string {
  return `${workload.name} can't run yet:`;
}

/** "Lunch rush can't run yet: ...", or nothing when there are no reasons. */
function summaryOf(workload: Workload, reasons: readonly string[]): string {
  if (reasons.length === 0) return "";
  return `${cantRunLeadOf(workload)} ${reasons.join(" ")}`;
}

/** The step issues of each workflow in the mix, once each, in mix order. */
function mixStepIssues({ workload, runIssues }: CheckInput): OwnedStepIssue[] {
  const workflowIds = new Set(workload.mix.map((entry) => entry.workflowId));
  return [...workflowIds].flatMap((workflowId) =>
    (runIssues.workflows.get(workflowId) ?? []).map((issue) => ({
      issue,
      workflowId,
    })),
  );
}

function ownIssue(issue: WorkloadIssue, names: RunIssueNames): ValidationIssue {
  return { path: issue.path, message: workloadIssueText(issue, names) };
}

/** Every account's issues: they stop every workload. */
function accountIssues({ accounts }: RunIssues): AccountIssue[] {
  return [...accounts.values()].flat();
}

/** An account's issue, which stops every workload: its limits are shared. */
function accountIssue(
  issue: AccountIssue,
  names: RunIssueNames,
): ValidationIssue {
  return { path: issue.path, message: accountIssueText(issue, names) };
}

function stepIssue(
  { issue, workflowId }: OwnedStepIssue,
  names: RunIssueNames,
): ValidationIssue {
  const message = stepIssueText({ issue, workflowIds: [workflowId] }, names);
  return { path: issue.path, message };
}

/**
 * The step issues with their workflows, issues that read the same (a call to
 * any removed component) in several steps or workflows grouped as one, in
 * the order first found.
 */
function groupByIssue(
  steps: readonly OwnedStepIssue[],
  names: RunIssueNames,
): StepIssueGroup[] {
  const groups = new Map<string, StepIssueGroup>();
  for (const { issue, workflowId } of steps) {
    const key = stepIssueKey(issue, names);
    const group = groups.get(key) ?? { issue, workflowIds: [] };
    const workflowIds = group.workflowIds.includes(workflowId)
      ? group.workflowIds
      : [...group.workflowIds, workflowId];
    groups.set(key, { ...group, workflowIds });
  }
  return [...groups.values()];
}
