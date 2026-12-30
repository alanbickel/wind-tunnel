import type { Project, Step, Workflow } from "../../domain/model/project";
import { workflowRunChecks } from "../run-checks/workflow-run-checks";
import { selectedWorkflowOf, type CallNumbersContext } from "./call-numbers";
import type { Selection } from "./selection";
import { edgeAlong } from "./selection-on-architecture";

/** A box's ▲: the steps of the selected workflow that have a problem and no arrow to show it on. */
export interface BoxProblem {
  readonly componentId: string;
  /** What the ▲ says: "Get order's step 1 has a problem". */
  readonly text: string;
}

/** A step with its number in the workflow's outline, and the step that calls it. */
interface NumberedStep {
  readonly step: Step;
  readonly number: string;
  readonly caller: Step | undefined;
}

/**
 * For the selected workflow, a ▲ for each component box that has a step with
 * a run issue the canvas can't show on an arrow: the root step, which the
 * user calls, or a call or async work whose edge is gone. A box with several
 * such steps gets one, whose text names each by its number in the outline. A
 * step whose component is gone has no box, so it gets none.
 */
export function boxProblemsOf(
  context: CallNumbersContext,
  selection: Selection | undefined,
): BoxProblem[] {
  const { project, registry } = context;
  const workflow = selectedWorkflowOf(project, selection);
  if (workflow === undefined) return [];
  const check = workflowRunChecks({ project, registry }).get(workflow.id);
  const present = new Set(project.architecture.components.map((c) => c.id));
  const marked = numberedSteps({
    step: workflow.root,
    number: "1",
    caller: undefined,
  }).filter(
    (located) =>
      check?.onSteps.has(located.step.id) === true &&
      present.has(located.step.componentId) &&
      !hasArrow(project, located),
  );
  return [...numbersByComponent(marked)].map(([componentId, numbers]) => ({
    componentId,
    text: problemText(workflow, numbers),
  }));
}

/** Each component's marked steps' numbers, components in order of their first step. */
function numbersByComponent(
  steps: readonly NumberedStep[],
): Map<string, string[]> {
  const byComponent = new Map<string, string[]>();
  for (const { step, number } of steps) {
    const numbers = byComponent.get(step.componentId) ?? [];
    byComponent.set(step.componentId, [...numbers, number]);
  }
  return byComponent;
}

/** Whether the step's call has an edge, so an arrow can carry its mark; the root has no call. */
function hasArrow(project: Project, { step, caller }: NumberedStep): boolean {
  if (caller === undefined) return false;
  return edgeAlong(project, { caller, callee: step }) !== undefined;
}

/** Every step of the tree with its outline number, in tree order: calls, then async work. */
function numberedSteps(from: NumberedStep): NumberedStep[] {
  const { step, number } = from;
  const under = [...(step.calls ?? []), ...(step.async ? [step.async] : [])];
  return [
    from,
    ...under.flatMap((child, index) =>
      numberedSteps({
        step: child,
        number: `${number}.${String(index + 1)}`,
        caller: step,
      }),
    ),
  ];
}

/** "Get order's step 1 has a problem", "Get order's steps 1 and 3 have problems". */
function problemText(workflow: Workflow, numbers: readonly string[]): string {
  const name = workflow.name;
  if (numbers.length === 1)
    return `${name}'s step ${numbers.join("")} has a problem`;
  const last = numbers.slice(-1).join("");
  const rest = numbers.slice(0, -1).join(", ");
  return `${name}'s steps ${rest} and ${last} have problems`;
}
