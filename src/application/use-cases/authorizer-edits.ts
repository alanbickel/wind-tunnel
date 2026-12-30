import type { AuthorizerDeclaration } from "../../domain/components/authorizer-declaration";
import type { ComponentRegistry } from "../../domain/components/component-registry";
import type { Project, Step, StepAction } from "../../domain/model/project";
import { findStep } from "../edits/step-search";
import { removeStepCache } from "../edits/step-cache-edits";
import {
  addAuthorizer,
  makeAuthorizer,
  makeOrdinaryCall,
  type AddAuthorizerInput,
  type StepInput,
} from "../edits/workflow-edits";
import type { ProjectRecord } from "../ports/project-record";
import { callChoices, type CallChoice } from "./call-choices";

export interface AuthorizerEditsDependencies {
  /** Each type's authorizer declaration, and whether it holds caches. */
  readonly registry: ComponentRegistry;
}

/** A new authorizer step, as the screen asks for it. */
export type AddAuthorizerChange = Omit<AddAuthorizerInput, "registry">;

/** The step whose authorizer is being chosen, in its project. */
export interface AuthorizerChoicesInput extends StepInput {
  readonly project: Project;
}

/** A component that can authorize a step's requests. */
export interface AuthorizerChoice extends Omit<CallChoice, "actions"> {
  /** The action its type declares for an authorizer step. */
  readonly action: StepAction;
  /** Whether adding it brings the caller's cache: the screen says so when it announces the add. */
  readonly cached: boolean;
}

/** The registry, and the project whose components it looks up. */
interface AuthorizerChoicesContext {
  readonly registry: ComponentRegistry;
  readonly project: Project;
}

/**
 * The authorizer commands over the registered types (ADR-0029): the UI
 * can't reach the registry, which says what each type declares, so it runs
 * `addAuthorizer`, `makeAuthorizer`, and `makeOrdinaryCall` through this.
 * Each is a function from record to record: the screen saves it as one
 * undo step.
 */
export class AuthorizerEdits {
  private readonly deps: AuthorizerEditsDependencies;

  constructor(deps: AuthorizerEditsDependencies) {
    this.deps = deps;
  }

  /**
   * The components that can authorize the step: those its component has an
   * edge to, in edge order, whose type declares `authorizer` (as
   * `callChoices` offers a call's). Empty when the step already has an
   * authorizer step, or isn't in the workflow.
   */
  choices(input: AuthorizerChoicesInput): AuthorizerChoice[] {
    const { project, workflowId, stepId } = input;
    const workflow = project.workflows.find((w) => w.id === workflowId);
    const step = workflow && findStep(workflow, stepId);
    if (step === undefined || hasAuthorizer(step)) return [];
    const context = { registry: this.deps.registry, project };
    return authorizersFrom(step.componentId, context);
  }

  add(record: ProjectRecord, change: AddAuthorizerChange): ProjectRecord {
    return addAuthorizer(record, { ...change, registry: this.deps.registry });
  }

  makeAuthorizer(record: ProjectRecord, step: StepInput): ProjectRecord {
    return makeAuthorizer(record, { ...step, registry: this.deps.registry });
  }

  makeOrdinaryCall(record: ProjectRecord, step: StepInput): ProjectRecord {
    return makeOrdinaryCall(record, step);
  }

  removeCache(record: ProjectRecord, step: StepInput): ProjectRecord {
    return removeStepCache(record, step);
  }
}

/** Whether one of the step's calls has the authorizer role. */
function hasAuthorizer(step: Step): boolean {
  return (step.calls ?? []).some((call) => call.role === "authorizer");
}

/** The caller's neighbours whose type can authorize, in edge order. */
function authorizersFrom(
  callerId: string,
  context: AuthorizerChoicesContext,
): AuthorizerChoice[] {
  const { registry, project } = context;
  const caller = project.architecture.components.find((c) => c.id === callerId);
  if (caller === undefined) return [];
  // As `addAuthorizer`'s `guardFor`: the caller's cache guards an authorizer
  // that is invoked, when the caller's type declares `caches`.
  const callerCaches = registry.get(caller.type)?.declaresCaches === true;
  return callChoices({ registry, project, caller }).flatMap((choice) => {
    const declared = authorizerOf(choice.componentId, context);
    if (declared === undefined) return [];
    const { componentId, name, label } = choice;
    const { action, checkedByCaller } = declared;
    const cached = callerCaches && !checkedByCaller;
    return [{ componentId, name, label, action, cached }];
  });
}

/** What the component's type declares as an authorizer; undefined if it can't be one. */
function authorizerOf(
  componentId: string,
  { registry, project }: AuthorizerChoicesContext,
): AuthorizerDeclaration | undefined {
  const component = project.architecture.components.find(
    (c) => c.id === componentId,
  );
  return component && registry.get(component.type)?.authorizer;
}
