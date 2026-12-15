import type { Component, Edge, Step, Workflow } from "../model/project";
import type { StepIssue, UncalledStep } from "../model/run-issue";
import type { IssuePath, ValidationIssue } from "../model/validation-issue";
import type { ComponentRegistry, ComponentType } from "./component-registry";

/** A workflow and where it is in the project. */
export interface WorkflowInput {
  readonly workflow: Workflow;
  /** E.g. `["workflows", 0]`. */
  readonly path: IssuePath;
}

/** The architecture a workflow's steps are checked against. */
export interface WorkflowContext {
  /** Components by ID. */
  readonly components: ReadonlyMap<string, Component>;
  /** For each component, the components it has an edge to. */
  readonly edgeTargets: EdgeTargets;
  readonly registry: ComponentRegistry;
}

/** For each component, the components it has an edge to. */
export type EdgeTargets = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * A workflow's run issues, at any depth: each step's component exists, a
 * call follows an edge from its caller (and async work one from its
 * queue), the component accepts the step's action and the step's request
 * settings for it, only an `enqueue` step on a queue-like component
 * has async work, only a call has a cache, owned by a component that
 * holds caches, with settings that fit (ADR-0028), and an authorizer step is
 * its caller's first call, to a type that authorizes (ADR-0029). Assumes the architecture
 * passes `findArchitectureIssues`.
 */
export function findStepIssues(
  { workflow, path }: WorkflowInput,
  context: WorkflowContext,
): StepIssue[] {
  const issues: StepIssue[] = [];
  const root = { step: workflow.root, path: [...path, "root"] };
  const at = {
    ...root,
    callerId: undefined,
    uncalled: "root",
    callIndex: undefined,
  } as const;
  checkStep(at, { ...context, issues });
  return issues;
}

/** The edge targets of `edges`, for `WorkflowContext`. */
export function edgeTargetsOf(edges: readonly Edge[]): EdgeTargets {
  const targets = new Map<string, Set<string>>();
  for (const { from, to } of edges) {
    targets.set(from, (targets.get(from) ?? new Set<string>()).add(to));
  }
  return targets;
}

/** The walk's state: the architecture, and the issues found so far. */
interface StepContext extends WorkflowContext {
  readonly issues: StepIssue[];
}

/** A step, where it is, and the component that calls it. */
interface StepInput {
  readonly step: Step;
  readonly path: IssuePath;
  /** `undefined` for a workflow's root, which the user calls. */
  readonly callerId: string | undefined;
  /** Why the step isn't a call: a workflow's root, or async work; `undefined` for a call. */
  readonly uncalled: UncalledStep | undefined;
  /** The step's place in its caller's `calls`; `undefined` when it isn't a call. */
  readonly callIndex: number | undefined;
}

/** A step and the type of the component it calls. */
interface TypedStepInput extends StepInput {
  readonly type: ComponentType;
}

function checkStep(at: StepInput, context: StepContext): void {
  checkTarget(at, context);
  checkCache(at, context);
  checkAuthorizer(at, context);
  const { step, path } = at;
  step.calls?.forEach((child, index) => {
    const childPath = [...path, "calls", index];
    checkStep(
      {
        step: child,
        path: childPath,
        callerId: step.componentId,
        uncalled: undefined,
        callIndex: index,
      },
      context,
    );
  });
  checkAsync(at, context);
}

/** The step's component exists, the call to it follows an edge, and its type fits. */
function checkTarget(at: StepInput, context: StepContext): void {
  const { step, path } = at;
  const component = context.components.get(step.componentId);
  if (component === undefined) {
    context.issues.push({
      kind: "unknown-component",
      path: [...path, "componentId"],
      componentId: step.componentId,
    });
    return;
  }
  checkEdge(at, context);
  // The architecture checks report a type the registry doesn't know.
  const type = context.registry.get(component.type);
  if (type !== undefined) checkType({ ...at, type }, context.issues);
}

/**
 * The step's caller has an edge to it. A caller that isn't in the
 * architecture has its own `unknown-component` issue, so it isn't reported
 * again here.
 */
function checkEdge(at: StepInput, context: StepContext): void {
  const { step, path, callerId } = at;
  const { components, edgeTargets, issues } = context;
  if (callerId === undefined || !components.has(callerId)) return;
  if (edgeTargets.get(callerId)?.has(step.componentId) === true) return;
  issues.push({
    kind: "missing-edge",
    path,
    fromId: callerId,
    toId: step.componentId,
  });
}

/**
 * The step's component accepts its action and the settings for it, and can
 * deliver its async work.
 */
function checkType(at: TypedStepInput, issues: StepIssue[]): void {
  const { step, path, type } = at;
  const { componentId } = step;
  checkAction(at, issues);
  if (step.async !== undefined && !type.deliversAsync) {
    const asyncPath = [...path, "async"];
    issues.push({ kind: "async-not-delivered", path: asyncPath, componentId });
  }
}

/**
 * The step's component accepts its action, and the settings for it. An
 * authorizer step's action is checked by `checkAuthorizer` instead, so it
 * isn't reported twice.
 */
function checkAction(at: TypedStepInput, issues: StepIssue[]): void {
  const { step, path, type } = at;
  const { componentId, action } = step;
  if (acceptsAction(at)) {
    checkSettings(at, issues);
    return;
  }
  if (step.role === "authorizer") return;
  issues.push({
    kind: "action-not-accepted",
    path: [...path, "action"],
    componentId,
    action,
    accepted: type.actions,
  });
}

/**
 * Whether the step's type accepts its action. An authorizer step names the
 * type's authorizer action, which needn't be one of its `actions`, and no
 * other step may name it (ADR-0029 decisions 1.4 and 5).
 */
function acceptsAction({ step, type }: TypedStepInput): boolean {
  if (step.role === "authorizer")
    return type.authorizer?.action === step.action;
  return type.actions.includes(step.action);
}

/**
 * The step's request settings fit its action: one issue per problem. Only
 * checked once the action is accepted, since settings belong to an action
 * the type has (ADR-0024 decision 4.3).
 */
function checkSettings(at: TypedStepInput, issues: StepIssue[]): void {
  const { step, path, type } = at;
  const { componentId, action } = step;
  for (const { path: settingPath, message } of type.checkSettings(
    action,
    step.settings,
  )) {
    issues.push({
      kind: "invalid-request-settings",
      path: [...path, "settings", ...settingPath],
      settingPath,
      componentId,
      action,
      message,
    });
  }
}

/** Async work is only on `enqueue`, and the queue calls its consumer along an edge too. */
function checkAsync({ step, path }: StepInput, context: StepContext): void {
  if (step.async === undefined) return;
  const asyncPath = [...path, "async"];
  if (step.action !== "enqueue") {
    const { action } = step;
    context.issues.push({
      kind: "async-not-on-enqueue",
      path: asyncPath,
      action,
    });
  }
  checkStep(
    {
      step: step.async,
      path: asyncPath,
      callerId: step.componentId,
      uncalled: "async",
      callIndex: undefined,
    },
    context,
  );
}

/**
 * The step's cache guards a call, its owner holds caches, and its settings
 * fit the owner's type: one issue per problem (ADR-0028 decisions 1 and 3).
 */
function checkCache(at: StepInput, context: StepContext): void {
  const { step, path, uncalled } = at;
  if (step.cache === undefined) return;
  if (uncalled !== undefined) {
    const { componentId } = step;
    const cachePath = [...path, "cache"];
    context.issues.push({
      kind: "cache-on-uncalled-step",
      path: cachePath,
      componentId,
      step: uncalled,
    });
  }
  checkCacheOwner(at, context);
}

/** The cache's owner exists and declares caches; if so, its settings fit. */
function checkCacheOwner(
  { step, path }: StepInput,
  context: StepContext,
): void {
  if (step.cache === undefined) return;
  const { ownerId, ...settings } = step.cache;
  const owner = context.components.get(ownerId);
  // The architecture checks report a type the registry doesn't know.
  const type = owner && context.registry.get(owner.type);
  if (owner !== undefined && type === undefined) return;
  if (type?.declaresCaches !== true) {
    const ownerPath = [...path, "cache", "ownerId"];
    const ownerExists = owner !== undefined;
    context.issues.push({
      kind: "cache-owner-without-caches",
      path: ownerPath,
      ownerId,
      ownerExists,
    });
    return;
  }
  const issues = type.checkCacheSettings(settings);
  context.issues.push(...cacheSettingIssues({ path, ownerId, issues }));
}

/** A guarded step's cache settings issues, and where they are. */
interface CacheSettingIssuesInput {
  /** To the guarded step. */
  readonly path: IssuePath;
  readonly ownerId: string;
  /** As the owner's type reports them, with paths relative to the settings. */
  readonly issues: readonly ValidationIssue[];
}

/** One `invalid-cache-settings` issue per problem, with its path into the step's cache. */
function cacheSettingIssues({
  path,
  ownerId,
  issues,
}: CacheSettingIssuesInput): StepIssue[] {
  return issues.map(({ path: settingPath, message }) => ({
    kind: "invalid-cache-settings",
    path: [...path, "cache", ...settingPath],
    settingPath,
    ownerId,
    message,
  }));
}

/**
 * An authorizer step is a call, its calling component's first, to a type
 * that declares the step's action as its authorizer's, with no cache if the
 * caller checks it itself: one issue per problem (ADR-0029 decision 5).
 * Async work can't be authorized, though AWS can authorize a delivery
 * (ENG-15).
 */
function checkAuthorizer(at: StepInput, context: StepContext): void {
  const { step } = at;
  if (step.role !== "authorizer") return;
  checkAuthorizerPlace(at, context.issues);
  const component = context.components.get(step.componentId);
  // A missing component has its own issue, and the architecture checks
  // report a type the registry doesn't know.
  const type = component && context.registry.get(component.type);
  if (type !== undefined) checkAuthorizerType({ ...at, type }, context.issues);
}

/** The authorizer step is a call, and its caller's first (decisions 5.1 and 5.2). */
function checkAuthorizerPlace(at: StepInput, issues: StepIssue[]): void {
  const { step, path, uncalled, callerId, callIndex } = at;
  const { componentId } = step;
  const rolePath = [...path, "role"];
  if (uncalled !== undefined) {
    const kind = "authorizer-not-a-call";
    issues.push({ kind, path: rolePath, componentId, step: uncalled });
    return;
  }
  if (callerId === undefined || callIndex === 0) return;
  const kind = "authorizer-not-first";
  issues.push({ kind, path: rolePath, componentId, callerId });
}

/**
 * The authorizer step's type authorizes with the step's action, and a cache
 * guards it only if the type is invoked (decisions 5.3 and 5.4).
 */
function checkAuthorizerType(at: TypedStepInput, issues: StepIssue[]): void {
  const { step, path, type } = at;
  const { componentId, action } = step;
  const declared = type.authorizer;
  if (declared?.action !== action) {
    issues.push({
      kind: "not-an-authorizer",
      path: [...path, "action"],
      componentId,
      action,
      authorizerAction: declared?.action,
    });
    return;
  }
  if (step.cache === undefined || !declared.checkedByCaller) return;
  const cachePath = [...path, "cache"];
  const kind = "cache-on-checked-authorizer";
  issues.push({ kind, path: cachePath, componentId });
}
