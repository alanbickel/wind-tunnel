import type { AuthorizerDeclaration } from "../../domain/components/authorizer-declaration";
import type {
  ComponentRegistry,
  ComponentType,
} from "../../domain/components/component-registry";
import type {
  Step,
  StepAction,
  StepCache,
  Workflow,
  Workload,
} from "../../domain/model/project";
import { mapSteps } from "../../domain/model/step-tree";
import type { ProjectRecord } from "../ports/project-record";
import { hasEdgeBetween } from "./edge-edits";
import { findStep, holderOf } from "./step-search";

// Edit commands (ADR-0019): each takes the project record and returns the
// next one, doing the whole change, so it's one undo step. They don't
// check the change: a field checks its draft first, and `SaveProject`
// checks the record it saves. A command for a workflow the project
// doesn't have returns the record unchanged.

/** A workflow, and its new name. */
export interface RenameWorkflowInput {
  readonly workflowId: string;
  readonly name: string;
}

/**
 * Renames a workflow. Workloads' mixes refer to it by id, so nothing else
 * changes. The same name returns the record as it was.
 */
export function renameWorkflow(
  record: ProjectRecord,
  { workflowId, name }: RenameWorkflowInput,
): ProjectRecord {
  const { project } = record;
  const found = project.workflows.find((w) => w.id === workflowId);
  if (found === undefined || found.name === name) return record;
  const rename = (w: Workflow): Workflow =>
    w.id === workflowId ? { ...w, name } : w;
  return {
    ...record,
    project: { ...project, workflows: project.workflows.map(rename) },
  };
}

/** A workflow to remove. */
export interface RemoveWorkflowInput {
  readonly workflowId: string;
}

/**
 * Removes a workflow, and its entries in every workload's mix, so no mix
 * names a workflow the project doesn't have. A workload left with an empty
 * mix gets the run issue for one. Undo needs nothing more: the history
 * keeps the record from before.
 */
export function removeWorkflow(
  record: ProjectRecord,
  { workflowId }: RemoveWorkflowInput,
): ProjectRecord {
  const { project } = record;
  if (!project.workflows.some((w) => w.id === workflowId)) return record;
  const leaveMix = (workload: Workload): Workload => ({
    ...workload,
    mix: workload.mix.filter((entry) => entry.workflowId !== workflowId),
  });
  return {
    ...record,
    project: {
      ...project,
      workflows: project.workflows.filter((w) => w.id !== workflowId),
      workloads: project.workloads.map(leaveMix),
    },
  };
}

/** A new workflow: its name, its ids, and its first step's component and action. */
export interface AddWorkflowInput {
  /** A new id, from the `IdGenerator` port. */
  readonly workflowId: string;
  /** A new id for the first step, from the `IdGenerator` port. */
  readonly rootStepId: string;
  readonly name: string;
  /** The component the first step calls. */
  readonly componentId: string;
  readonly action: StepAction;
}

/**
 * Adds a workflow, after the project's others, with one step: its root.
 * A workflow can't be stored without a root, so a new one is added only
 * once its first step has a component and an action, in one command and
 * so one undo step. Workloads' mixes don't change.
 */
export function addWorkflow(
  record: ProjectRecord,
  { workflowId, rootStepId, name, componentId, action }: AddWorkflowInput,
): ProjectRecord {
  const { project } = record;
  const root: Step = { id: rootStepId, componentId, action };
  const workflow: Workflow = { id: workflowId, name, root };
  return {
    ...record,
    project: { ...project, workflows: [...project.workflows, workflow] },
  };
}

/** A new call: whose it is, its id and its step. */
export interface AddCallInput extends StepInput {
  /** A new id for the call, from the `IdGenerator` port. */
  readonly callId: string;
  /** The component the call goes to. */
  readonly componentId: string;
  readonly action: StepAction;
}

/**
 * Adds a call as the last of a step's calls (`stepId` is the caller). A call
 * goes only along an edge that already exists, in its direction, and never
 * adds one (ADR-0019's addendum of 2026-11-12): if the caller's component
 * has no edge to the call's, the record is returned as it was. The caller
 * can be any step, in the main tree or in async work. A step that isn't in
 * the workflow returns the record as it was too.
 */
export function addCall(
  record: ProjectRecord,
  input: AddCallInput,
): ProjectRecord {
  const { workflowId, stepId, callId, componentId, action } = input;
  const workflow = record.project.workflows.find((w) => w.id === workflowId);
  const caller = workflow && findStep(workflow, stepId);
  if (workflow === undefined || caller === undefined) return record;
  const call: Step = { id: callId, componentId, action };
  const append = (step: Step): Step =>
    step.id === stepId
      ? { ...step, calls: [...(step.calls ?? []), call] }
      : step;
  if (!hasEdgeFrom(record, { caller, componentId })) return record;
  return withWorkflow(record, {
    ...workflow,
    root: mapSteps(workflow.root, append),
  });
}

/** A step, and the types that say what an authorizer on it is. */
export interface AuthorizerStepInput extends StepInput {
  /** Each type's authorizer declaration, and whether it holds caches. */
  readonly registry: ComponentRegistry;
}

/** A new authorizer step: its id and its component; `stepId` is the caller. */
export interface AddAuthorizerInput extends AuthorizerStepInput {
  /** A new id for the step, from the `IdGenerator` port. */
  readonly callId: string;
  /** The component that authorizes; its type gives the step's action. */
  readonly componentId: string;
}

/**
 * Adds an authorizer step as the first of a step's calls (`stepId` is the
 * caller), with the role and the action its type declares for an
 * authorizer (ADR-0029 decisions 1.1 and 1.3). It's guarded by a cache the
 * caller owns when the caller's type declares `caches` and the authorizer
 * is invoked, not `checkedByCaller` (ADR-0028). As with `addCall`, it goes
 * only along an edge that's there and never adds one. A component whose
 * type can't authorize, a caller with no edge to it, or a step that isn't in
 * the workflow returns the record as it was.
 */
export function addAuthorizer(
  record: ProjectRecord,
  input: AddAuthorizerInput,
): ProjectRecord {
  const { workflowId, stepId, componentId } = input;
  const workflow = record.project.workflows.find((w) => w.id === workflowId);
  const caller = workflow && findStep(workflow, stepId);
  if (workflow === undefined || caller === undefined) return record;
  if (!hasEdgeFrom(record, { caller, componentId })) return record;
  const call = newAuthorizer(record, { ...input, caller });
  if (call === undefined) return record;
  const calls = [call, ...(caller.calls ?? [])];
  return replaceStep(record, { workflow, step: { ...caller, calls } });
}

/** A new authorizer step, and the step that calls it. */
interface NewAuthorizerInput extends AddAuthorizerInput {
  readonly caller: Step;
}

/**
 * The new step, with the role, its type's authorizer action, and the
 * caller's cache if it may have one; undefined if its type can't authorize.
 */
function newAuthorizer(
  record: ProjectRecord,
  { callId, componentId, caller, registry }: NewAuthorizerInput,
): Step | undefined {
  const authorizer = typeOf(record, { componentId, registry })?.authorizer;
  if (authorizer === undefined) return undefined;
  const cache = guardFor(record, { caller, authorizer, registry });
  const { action } = authorizer;
  const role = "authorizer";
  return { id: callId, componentId, action, role, ...(cache && { cache }) };
}

/**
 * Makes one of a step's calls its authorizer step: moves it first among its
 * siblings, its calls with it, and gives it the role. A step with no cache
 * gets one on the same terms as `addAuthorizer`'s; one it has stays. Its
 * action, request settings, calls, and async work stay as they were. It's
 * the fix for `authorizer-not-first`. A step that's already first with the
 * role, one whose type can't authorize, one that isn't a call (the root, or
 * an async root), or one the workflow doesn't have returns the record as it
 * was.
 */
export function makeAuthorizer(
  record: ProjectRecord,
  input: AuthorizerStepInput,
): ProjectRecord {
  const { workflowId, stepId } = input;
  const workflow = record.project.workflows.find((w) => w.id === workflowId);
  const step = workflow && findStep(workflow, stepId);
  const caller = workflow && holderOf(workflow, stepId);
  if (step === undefined || caller === undefined) return record;
  const made = madeAuthorizer(record, { ...input, step, caller });
  if (made === undefined) return record;
  return changeCallsHolding(record, {
    workflowId,
    stepId,
    change: (calls) =>
      calls[0] === step && step.role === "authorizer"
        ? calls
        : [made, ...calls.filter((call) => call.id !== stepId)],
  });
}

/** A step to make an authorizer, and its caller. */
interface MadeAuthorizerInput extends AuthorizerStepInput {
  readonly step: Step;
  readonly caller: Step;
}

/**
 * The step with the authorizer role, and the caller's cache if it has none
 * and may have one; undefined if its type can't authorize.
 */
function madeAuthorizer(
  record: ProjectRecord,
  { step, caller, registry }: MadeAuthorizerInput,
): Step | undefined {
  const { componentId } = step;
  const authorizer = typeOf(record, { componentId, registry })?.authorizer;
  if (authorizer === undefined) return undefined;
  const cache =
    step.cache ?? guardFor(record, { caller, authorizer, registry });
  return { ...step, role: "authorizer", ...(cache && { cache }) };
}

/**
 * Makes a step an ordinary call: clears its `role` and its `cache`
 * together, since an ordinary call isn't offered a cache (UX §7). It keeps
 * its place, action, request settings, calls, and async work. A step with
 * neither field, or one the workflow doesn't have, returns the record as it
 * was.
 */
export function makeOrdinaryCall(
  record: ProjectRecord,
  { workflowId, stepId }: StepInput,
): ProjectRecord {
  const workflow = record.project.workflows.find((w) => w.id === workflowId);
  const step = workflow && findStep(workflow, stepId);
  if (workflow === undefined || step === undefined) return record;
  if (step.role === undefined && step.cache === undefined) return record;
  return replaceStep(record, { workflow, step: withoutRole(step) });
}

/** A component, by id, and the types to look its type up in. */
interface TypeOfInput {
  readonly componentId: string;
  readonly registry: ComponentRegistry;
}

/** The component's type; undefined if the project or registry has none. */
function typeOf(
  record: ProjectRecord,
  { componentId, registry }: TypeOfInput,
): ComponentType | undefined {
  const { components } = record.project.architecture;
  const component = components.find((c) => c.id === componentId);
  return component && registry.get(component.type);
}

/** An authorizer step's caller, what its type declares, and the types. */
interface GuardForInput {
  readonly caller: Step;
  readonly authorizer: AuthorizerDeclaration;
  readonly registry: ComponentRegistry;
}

/**
 * The cache a new authorizer step gets: one its caller owns, if the caller's
 * type declares `caches` and the authorizer is invoked. A `checkedByCaller`
 * authorizer is never called, so nothing caches it (ADR-0029 decision 1.3).
 */
function guardFor(
  record: ProjectRecord,
  { caller, authorizer, registry }: GuardForInput,
): StepCache | undefined {
  if (authorizer.checkedByCaller) return undefined;
  const { componentId } = caller;
  const owner = typeOf(record, { componentId, registry });
  return owner?.declaresCaches === true ? { ownerId: componentId } : undefined;
}

/** A caller step, and a component it would call. */
interface EdgeFromInput {
  readonly caller: Step;
  readonly componentId: string;
}

/** Whether the caller's component has an edge to the component. */
function hasEdgeFrom(
  record: ProjectRecord,
  { caller, componentId }: EdgeFromInput,
): boolean {
  return hasEdgeBetween(record, { from: caller.componentId, to: componentId });
}

/** A step, its caller if it has one, and the component the step would call. */
interface LacksEdgeInput {
  readonly step: Step;
  readonly caller: Step | undefined;
  readonly componentId: string;
}

/**
 * Whether a change would make the step call along an edge that isn't there:
 * its component changes, it has a caller, and the caller has no edge to the
 * new one. The root, and a change that keeps the component, never lack one.
 */
function lacksEdge(
  record: ProjectRecord,
  { step, caller, componentId }: LacksEdgeInput,
): boolean {
  if (caller === undefined || step.componentId === componentId) return false;
  return !hasEdgeFrom(record, { caller, componentId });
}

/** A step's new component and action. */
export interface ChangeStepInput extends StepInput {
  /** The component the step now calls. */
  readonly componentId: string;
  readonly action: StepAction;
}

/**
 * Changes a step's component and action together, so it's never left
 * without either. The step keeps its id and loses everything under it,
 * `calls` and `async` alike (ADR-0021 decision 3): what's under a step
 * belongs to what the step was. So do its request `settings`, which belong
 * to the action of the type it called (ADR-0024 decision 5.1). A step
 * changed to `enqueue` has an empty async slot, which is stored as no
 * `async`. Like `addCall`, it never adds an edge: a change to a component
 * the step's caller has no edge to returns the record as it was. The root
 * has no caller, so it can change to any component. A step that isn't in
 * the workflow returns the record as it was; so does a change to what the
 * step already is. A step may change its action alone when its edge has
 * gone: it adds no dependence. The caller of an async root is its queue.
 */
export function changeStep(
  record: ProjectRecord,
  input: ChangeStepInput,
): ProjectRecord {
  const { workflowId, stepId, componentId, action } = input;
  const workflow = record.project.workflows.find((w) => w.id === workflowId);
  const step = workflow && findStep(workflow, stepId);
  if (workflow === undefined || step === undefined) return record;
  if (step.componentId === componentId && step.action === action) {
    return record;
  }
  const caller = holderOf(workflow, stepId);
  if (lacksEdge(record, { step, caller, componentId })) return record;
  // Names id, componentId and action only, so settings, cache, role, calls
  // and async go: a guard belongs to the component it guards (ADR-0028
  // 1.3), and a role to the call it's given to (ADR-0029 1.5).
  const change = (s: Step): Step =>
    s.id === stepId ? { id: s.id, componentId, action } : s;
  return withWorkflow(record, {
    ...workflow,
    root: mapSteps(workflow.root, change),
  });
}

/** An `enqueue` step's new async work: its id and step. */
export interface AddAsyncWorkInput extends StepInput {
  /** A new id for the async root, from the `IdGenerator` port. */
  readonly asyncId: string;
  /** The component that takes the message: the async root's. */
  readonly componentId: string;
  readonly action: StepAction;
}

/**
 * Sets the async work of an `enqueue` step that has none (`stepId` is the
 * step, the queue). The async root is a call from the queue along its edge
 * to the consumer, so, as with `addCall`, a consumer the queue's component
 * has no edge to returns the record as it was; no edge is added (ADR-0021
 * decision 2, as ADR-0019's addendum of 2026-11-12 changes it). So does a
 * step that isn't an `enqueue`, already has async work, or isn't in the
 * workflow.
 */
export function addAsyncWork(
  record: ProjectRecord,
  input: AddAsyncWorkInput,
): ProjectRecord {
  const { workflowId, stepId, asyncId, componentId, action } = input;
  const workflow = record.project.workflows.find((w) => w.id === workflowId);
  const queue = workflow && findStep(workflow, stepId);
  if (workflow === undefined || queue === undefined) return record;
  if (queue.action !== "enqueue" || queue.async !== undefined) return record;
  if (!hasEdgeFrom(record, { caller: queue, componentId })) return record;
  const async: Step = { id: asyncId, componentId, action };
  return replaceStep(record, { workflow, step: { ...queue, async } });
}

/** Which way a step moves among its siblings. */
export type StepDirection = "up" | "down";

/** A step, by id, in its workflow. */
export interface StepInput {
  readonly workflowId: string;
  readonly stepId: string;
}

/** A step to move, and which way. */
export interface MoveStepInput extends StepInput {
  readonly direction: StepDirection;
}

/** Where a move puts a step, from where it is. */
const MOVE_OFFSET: Record<StepDirection, number> = { up: -1, down: 1 };

/**
 * Moves a step one place up or down among its siblings, its calls with
 * it. A step that's at that end, has no siblings, isn't one of a step's
 * calls (the root, or an async root, which is its slot's only step), or
 * isn't in the workflow returns the record as it was.
 */
export function moveStep(
  record: ProjectRecord,
  { workflowId, stepId, direction }: MoveStepInput,
): ProjectRecord {
  return changeCallsHolding(record, {
    workflowId,
    stepId,
    change: (calls) => {
      const from = calls.findIndex((call) => call.id === stepId);
      const to = from + MOVE_OFFSET[direction];
      const moved = calls[from];
      const swapped = calls[to];
      if (moved === undefined || swapped === undefined) return calls;
      const next = [...calls];
      next[from] = swapped;
      next[to] = moved;
      return next;
    },
  });
}

/**
 * Removes a step and everything under it, async work included. Edges
 * belong to the architecture, so none goes with it (ADR-0019). Removing an
 * async root leaves its queue's slot empty: the queue's `async` goes and its
 * calls stay. The root, which a workflow's own remove takes, or a step the
 * workflow doesn't have returns the record as it was.
 */
export function removeStep(
  record: ProjectRecord,
  { workflowId, stepId }: StepInput,
): ProjectRecord {
  const workflow = record.project.workflows.find((w) => w.id === workflowId);
  const holder = workflow && holderOf(workflow, stepId);
  if (workflow && holder?.async?.id === stepId) {
    return replaceStep(record, { workflow, step: withoutAsync(holder) });
  }
  return changeCallsHolding(record, {
    workflowId,
    stepId,
    change: (calls) => calls.filter((call) => call.id !== stepId),
  });
}

/** A change to one step's calls, as `changeCallsHolding` applies it. */
interface CallsChangeInput extends StepInput {
  /** The next calls of the step that holds `stepId` among its calls. */
  readonly change: (calls: readonly Step[]) => readonly Step[];
}

/**
 * Applies `change` to the calls of the step that holds `stepId` among them.
 * The record is returned as it was if the workflow, or such a holder, isn't
 * there, or `change` gives the very calls it was given back.
 */
function changeCallsHolding(
  record: ProjectRecord,
  { workflowId, stepId, change }: CallsChangeInput,
): ProjectRecord {
  const workflow = record.project.workflows.find((w) => w.id === workflowId);
  const holder = workflow && holderOf(workflow, stepId);
  const calls = holder?.calls ?? [];
  if (workflow === undefined || !calls.some((call) => call.id === stepId)) {
    return record;
  }
  const next = change(calls);
  if (next === calls || holder === undefined) return record;
  return replaceStep(record, { workflow, step: withCalls(holder, next) });
}

/** A workflow, and the step in it that's replaced, by its id. */
export interface ReplaceStepInput {
  readonly workflow: Workflow;
  readonly step: Step;
}

/** The record with the workflow's step of the same id as `step` replaced by it. */
export function replaceStep(
  record: ProjectRecord,
  { workflow, step }: ReplaceStepInput,
): ProjectRecord {
  const replace = (s: Step): Step => (s.id === step.id ? step : s);
  return withWorkflow(record, {
    ...workflow,
    root: mapSteps(workflow.root, replace),
  });
}

/** The record with the workflow of the same id as `changed` replaced by it. */
function withWorkflow(record: ProjectRecord, changed: Workflow): ProjectRecord {
  const { project } = record;
  const swap = (w: Workflow): Workflow => (w.id === changed.id ? changed : w);
  return {
    ...record,
    project: { ...project, workflows: project.workflows.map(swap) },
  };
}

/** The step without its async work, naming every field it keeps. */
function withoutAsync(step: Step): Step {
  const { id, componentId, action, settings, cache, role, calls } = step;
  return {
    id,
    componentId,
    action,
    ...(settings && { settings }),
    ...(cache && { cache }),
    ...(role && { role }),
    ...(calls && { calls }),
  };
}

/** The step without its role or cache, naming every field it keeps. */
function withoutRole(step: Step): Step {
  const { id, componentId, action, settings, calls, async } = step;
  return {
    id,
    componentId,
    action,
    ...(settings && { settings }),
    ...(calls && { calls }),
    ...(async && { async }),
  };
}

/** The step with these calls; a step with none has no `calls` at all. */
function withCalls(step: Step, calls: readonly Step[]): Step {
  if (calls.length > 0) return { ...step, calls };
  const { id, componentId, action, settings, cache, role, async } = step;
  return {
    id,
    componentId,
    action,
    ...(settings && { settings }),
    ...(cache && { cache }),
    ...(role && { role }),
    ...(async && { async }),
  };
}
