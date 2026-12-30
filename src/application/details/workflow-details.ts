import type { ComponentRegistry } from "../../domain/components/component-registry";
import type { Project, Step, Workflow } from "../../domain/model/project";
import { AuthorizerEdits } from "../use-cases/authorizer-edits";
import { authorizerWords, NO_AUTHORIZER_WORDS } from "./authorizer-words";
import type { WorkflowRunCheck } from "../run-checks/workflow-run-checks";
import { outlineIssues } from "./step-issue-fixes";
import { stepsBelow } from "../../domain/model/step-tree";
import type {
  AsyncSlot,
  OutlineStep,
  StepEditing,
  WorkflowDetails,
  WorkflowUse,
} from "./details";
import { mixShares, shareText } from "./mix-shares";
import { stepRemovalText, workflowRemovalText } from "./removal-text";

/** A workflow, in its project, and its run issues. */
export interface WorkflowDetailsInput {
  readonly project: Project;
  readonly workflow: Workflow;
  /** Each step's issues, by step ID. */
  readonly onSteps: WorkflowRunCheck["onSteps"];
  /**
   * What each type declares as an authorizer, which gives the authorizer
   * steps' tags and the offers to add one. Without it the outline has
   * neither: a caller that only needs the shape of the steps leaves it out.
   */
  readonly registry?: ComponentRegistry;
}

/**
 * A workflow's details: its name, the workloads that use it with its share
 * of each, and its steps as a numbered outline, each named by its
 * component and its action, with its run issues.
 */
export function workflowDetails({
  project,
  workflow,
  onSteps,
  registry,
}: WorkflowDetailsInput): WorkflowDetails {
  const context = { project, onSteps, registry, workflowId: workflow.id };
  const usedBy = workloadsUsing(project, workflow.id);
  return {
    kind: "workflow",
    workflowId: workflow.id,
    name: workflow.name,
    usedBy,
    removal: workflowRemovalText({
      workflow,
      usedBy: usedBy.map((use) => use.workloadName),
    }),
    outline: outlineOf(
      {
        step: workflow.root,
        number: "1",
        place: undefined,
        caller: undefined,
      },
      context,
    ),
  };
}

/**
 * What Details says about a workflow's workloads: "Used by: Lunch rush
 * (80.0%), Steady day (100.0%)", or "Used by: no workload yet". Each share
 * is the workflow's of that workload's mix. The workloads are joined with
 * semicolons if a name has a comma of its own, as the templates' "Lunch
 * rush, 20 s at 2,000 requests/s" does, so each still reads as one name.
 */
export function usedByLine(usedBy: readonly WorkflowUse[]): string {
  if (usedBy.length === 0) return "Used by: no workload yet";
  const names = usedBy.map((use) => use.workloadName);
  const separator = names.some((name) => name.includes(",")) ? "; " : ", ";
  return `Used by: ${usedBy.map(useText).join(separator)}`;
}

/** "Lunch rush (80.0%)", or the name alone when there's no share to give. */
function useText({ workloadName, shareText }: WorkflowUse): string {
  return shareText === undefined
    ? workloadName
    : `${workloadName} (${shareText})`;
}

/** The step and every step under it, in outline order: calls, then async work. */
export function outlineSteps(step: OutlineStep): OutlineStep[] {
  const under = [...step.calls, ...(step.async ? [step.async] : [])];
  return [step, ...under.flatMap(outlineSteps)];
}

/** What Details says above an `enqueue` step's async work. */
export const ASYNC_WORK_HEADING =
  "Async work, done when a consumer takes the message";

/** What Details says in an `enqueue` step's empty async slot. */
export const NO_ASYNC_WORK_TEXT =
  "No async work yet. A message is taken off the queue and nothing runs.";

/** The words of the button that opens a draft of async work. */
export const ADD_ASYNC_WORK_LABEL =
  "Add async work, done when a consumer takes the message";

/**
 * The workloads whose mix has the workflow, in project order, each with
 * the workflow's share, from the same rounding as the mix's rows
 * (`mixShares`), so the two always agree.
 */
function workloadsUsing(project: Project, workflowId: string): WorkflowUse[] {
  return project.workloads.flatMap((workload) => {
    const index = workload.mix.findIndex(
      (entry) => entry.workflowId === workflowId,
    );
    if (index < 0) return [];
    const shares = mixShares(workload.mix.map((entry) => entry.weight));
    const share = shares?.[index];
    return [
      {
        workloadName: workload.name,
        shareText: share === undefined ? undefined : shareText(share),
      },
    ];
  });
}

/** A step, and its number in the outline. */
interface NumberedStep {
  readonly step: Step;
  readonly number: string;
  /** Where it is among its caller's calls; undefined for the root and for async work. */
  readonly place: StepPlace | undefined;
  /** The step that calls it, or holds it as async work; undefined for the root. */
  readonly caller: Step | undefined;
}

/** A step's place among its caller's calls. */
interface StepPlace {
  readonly callerStepId: string;
  readonly index: number;
  readonly siblings: number;
}

/** What every line of the outline is drawn from. */
interface OutlineContext {
  readonly project: Project;
  readonly onSteps: WorkflowRunCheck["onSteps"];
  readonly registry: ComponentRegistry | undefined;
  readonly workflowId: string;
}

/** A step under another: its place in the outline, and among its caller's calls, if it's one. */
interface UnderInput {
  readonly child: Step;
  readonly index: number;
  readonly from: StepPlace | undefined;
}

/** How to outline a step under `step`, numbered after `number`. */
function underOf(
  { step, number }: Pick<NumberedStep, "step" | "number">,
  context: OutlineContext,
): (input: UnderInput) => OutlineStep {
  return ({ child, index, from }) =>
    outlineOf(
      {
        step: child,
        number: `${number}.${String(index + 1)}`,
        place: from,
        caller: step,
      },
      context,
    );
}

/**
 * The step's line in the outline, with the steps under it: its calls
 * numbered in order under its own number, then its async work after them.
 */
function outlineOf(
  { step, number, place, caller }: NumberedStep,
  context: OutlineContext,
): OutlineStep {
  const { project, onSteps } = context;
  const calls = step.calls ?? [];
  const under = underOf({ step, number }, context);
  const label = `${componentName(project, step.componentId)} · ${step.action}`;
  return {
    stepId: step.id,
    number,
    label,
    issues: outlineIssues(onSteps.get(step.id) ?? [], {
      project,
      registry: context.registry,
      step,
      name: componentName(project, step.componentId),
    }),
    calls: calls.map((child, index) =>
      under({ child, index, from: placeAmongCalls({ step, index }) }),
    ),
    async: step.async && asyncOutline(step.async, { step, under, context }),
    asyncSlot: asyncSlot(step, context),
    description: undefined,
    editing: place && stepEditing({ step, label, place }),
    ...authorizerOutline({ step, caller, context }),
  };
}

/** A step, the step that calls it, and what the outline is drawn from. */
interface AuthorizerOutlineInput {
  readonly step: Step;
  readonly caller: Step | undefined;
  readonly context: OutlineContext;
}

/**
 * The step's offers to add a call or an authorizer, and the outline fields
 * that come from the types' authorizer declarations.
 */
function authorizerOutline({
  step,
  caller,
  context,
}: AuthorizerOutlineInput): Pick<
  OutlineStep,
  "addCallLabel" | "tags" | "spokenName" | "addAuthorizerLabel"
> {
  const { project, registry } = context;
  const addCall = addCallLabel(step, context);
  if (registry === undefined) {
    return {
      ...NO_AUTHORIZER_WORDS,
      addCallLabel: addCall,
      addAuthorizerLabel: undefined,
    };
  }
  const callerName = caller && componentName(project, caller.componentId);
  return {
    ...authorizerWords({ project, registry, step, callerName }),
    addCallLabel: addCall,
    addAuthorizerLabel:
      addCall && addAuthorizerLabel(step, { ...context, registry }),
  };
}

/**
 * "Add an authorizer to API Gateway…", where `AuthorizerEdits.choices` has a
 * component to offer; the caller asks only for a step that can take a call.
 */
function addAuthorizerLabel(
  step: Step,
  context: OutlineContext & { readonly registry: ComponentRegistry },
): string | undefined {
  const { project, registry, workflowId } = context;
  const choices = new AuthorizerEdits({ registry }).choices({
    project,
    workflowId,
    stepId: step.id,
  });
  if (choices.length === 0) return undefined;
  return `Add an authorizer to ${componentName(project, step.componentId)}…`;
}

/** What `asyncOutline` needs: the queue step, how to outline a step under it, and the context. */
interface AsyncOutlineInput {
  readonly step: Step;
  readonly under: (input: UnderInput) => OutlineStep;
  readonly context: OutlineContext;
}

/**
 * The outline of a queue step's async root, numbered after the queue's
 * calls. The root is its slot's only step, so it has no siblings to move
 * among; its caller is the queue, and its description says when it runs.
 */
function asyncOutline(
  root: Step,
  { step: queue, under, context }: AsyncOutlineInput,
): OutlineStep {
  const place: StepPlace = { callerStepId: queue.id, index: 0, siblings: 1 };
  const outline = under({
    child: root,
    index: queue.calls?.length ?? 0,
    from: place,
  });
  const queueName = componentName(context.project, queue.componentId);
  return {
    ...outline,
    description: `Runs when a consumer takes the message from ${queueName}.`,
    editing: outline.editing && {
      ...outline.editing,
      emptiesSlotOf: `${queueName} · ${queue.action}`,
    },
  };
}

/** Whether the project has a component with this id. */
function hasComponent(project: Project, componentId: string): boolean {
  return project.architecture.components.some((c) => c.id === componentId);
}

/**
 * "Add a call from api", or undefined where a step can't take a call: a
 * step whose component is gone, and an `enqueue`, whose follow-up work is
 * its async work (ADR-0021 decision 3).
 */
function addCallLabel(step: Step, context: OutlineContext): string | undefined {
  const { project } = context;
  if (!hasComponent(project, step.componentId)) return undefined;
  if (step.action === "enqueue") return undefined;
  return `Add a call from ${componentName(project, step.componentId)}`;
}

/**
 * The empty async slot of an `enqueue` step: undefined for any other step,
 * for one that has async work, and for one whose component is gone, which
 * has no edges to offer.
 */
function asyncSlot(step: Step, context: OutlineContext): AsyncSlot | undefined {
  if (step.action !== "enqueue" || step.async !== undefined) return undefined;
  if (!hasComponent(context.project, step.componentId)) return undefined;
  return { text: NO_ASYNC_WORK_TEXT, addLabel: ADD_ASYNC_WORK_LABEL };
}

/** A call of a step, by its position among them. */
interface CallInput {
  readonly step: Step;
  readonly index: number;
}

/** The place of a step's call among its calls. */
function placeAmongCalls({ step, index }: CallInput): StepPlace {
  return {
    callerStepId: step.id,
    index,
    siblings: step.calls?.length ?? 0,
  };
}

/** A step that's one of a step's calls, its label, and its place among them. */
interface StepEditingInput {
  readonly step: Step;
  readonly label: string;
  readonly place: StepPlace;
}

/** What Move up, Move down, and Remove need for a step. */
function stepEditing({ step, label, place }: StepEditingInput): StepEditing {
  const { callerStepId, index, siblings } = place;
  return {
    callerStepId,
    moves:
      siblings < 2
        ? undefined
        : { canMoveUp: index > 0, canMoveDown: index < siblings - 1 },
    removal: stepRemovalText({ label, stepsBelow: stepsBelow(step).length }),
    emptiesSlotOf: undefined,
  };
}

/**
 * The component's name, or "a removed component" if the project has none
 * by that id: a component's id is never shown (UX design §5).
 */
export function componentName(project: Project, componentId: string): string {
  return (
    project.architecture.components.find((c) => c.id === componentId)?.name ??
    "a removed component"
  );
}
