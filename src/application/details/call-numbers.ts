import type { Project, Workflow } from "../../domain/model/project";
import type { ComponentRegistry } from "../../domain/components/component-registry";
import { stepLinksOf, type StepLink } from "../../domain/model/step-tree";
import {
  handleKind,
  type KindHandlers,
} from "../../domain/shared/kind-handlers";
import { workflowRunChecks } from "../run-checks/workflow-run-checks";
import { authorizerChipWord } from "./authorizer-words";
import type { Selection } from "./selection";
import { edgeAlong } from "./selection-on-architecture";

/** One call's number on an edge, and the marks drawn beside it. */
export interface NumberedCall {
  readonly number: number;
  /** Whether the call's step is its caller's authorizer: the canvas draws a shield. */
  readonly authorizer: boolean;
  /** An invoked authorizer's cache, in a word ("cache 120 s"): the canvas draws a chip. */
  readonly cache: string | undefined;
  /** Whether the call's step has a run issue: the canvas draws ▲, "has a problem". */
  readonly problem: boolean;
}

/** The calls that follow one edge, in the order they're made. */
export interface EdgeCallNumbers {
  readonly edgeId: string;
  readonly calls: readonly NumberedCall[];
}

/** What the numbers and their marks are drawn from. */
export interface CallNumbersContext {
  readonly project: Project;
  readonly registry: ComponentRegistry;
}

/** The workflow a selection is of, or one of whose steps it is; none for any other. */
const WORKFLOW_ID_OF: KindHandlers<Selection, string | undefined> = {
  workflow: ({ workflowId }) => workflowId,
  step: ({ workflowId }) => workflowId,
  component: () => undefined,
  edge: () => undefined,
  group: () => undefined,
  "default-account": () => undefined,
  workload: () => undefined,
  "new-workflow": () => undefined,
  run: () => undefined,
  finding: () => undefined,
};

/**
 * The calls of the selected workflow, or of a selected step's, numbered from
 * 1 in the order a request makes them: each step's calls in turn, each call's
 * own calls before the next, and a step's async work last. Async work's
 * calls carry on from the main tree's numbers. A number belongs to the edge
 * its call follows, so an edge several calls share lists each; the root step
 * has no call, since the user makes it, and a call with no edge has no mark.
 * Edges come in the order of their first call. Each number carries its marks:
 * whether the call is an authorizer step, and an invoked one's cache word.
 */
export function callNumbersOf(
  context: CallNumbersContext,
  selection: Selection | undefined,
): EdgeCallNumbers[] {
  const workflow = selectedWorkflowOf(context.project, selection);
  return workflow === undefined ? [] : numbersOn(context, workflow);
}

/** The workflow a selection is of, or one of whose steps it is; undefined for any other, or one the project lacks. */
export function selectedWorkflowOf(
  project: Project,
  selection: Selection | undefined,
): Workflow | undefined {
  if (selection === undefined) return undefined;
  const workflowId = handleKind(WORKFLOW_ID_OF, selection);
  return project.workflows.find((w) => w.id === workflowId);
}

function numbersOn(
  context: CallNumbersContext,
  workflow: Workflow,
): EdgeCallNumbers[] {
  const byEdge = new Map<string, NumberedCall[]>();
  const { project, registry } = context;
  const onSteps = workflowRunChecks({ project, registry }).get(
    workflow.id,
  )?.onSteps;
  stepLinksOf(workflow).forEach((link, index) => {
    const edge = edgeAlong(context.project, link);
    if (edge === undefined) return;
    const problem = onSteps?.has(link.callee.id) === true;
    const call = numberedCall(context, { link, number: index + 1, problem });
    byEdge.set(edge.id, [...(byEdge.get(edge.id) ?? []), call]);
  });
  return [...byEdge].map(([edgeId, calls]) => ({ edgeId, calls }));
}

/** A call's link and its number. */
interface NumberedLink {
  readonly link: StepLink;
  readonly number: number;
  readonly problem: boolean;
}

function numberedCall(
  { project, registry }: CallNumbersContext,
  { link, number, problem }: NumberedLink,
): NumberedCall {
  const step = link.callee;
  return {
    number,
    problem,
    authorizer: step.role === "authorizer",
    cache: authorizerChipWord({ project, registry, step }),
  };
}
