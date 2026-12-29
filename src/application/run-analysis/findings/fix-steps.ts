import type { Project, Workflow } from "../../../domain/model/project";
import {
  stepLinksOf,
  stepsBelow,
  type StepLink,
} from "../../../domain/model/step-tree";
import type { FailedByWorkflowStatement } from "./detectors/failed-requests-phrases";
import type { Finding, Fix, FixAbout } from "./finding";
import type { Statement } from "./phrase";

/** A step of the project that a fix is about, to link to where its setting is made. */
export interface FixStep {
  readonly workflowId: string;
  readonly stepId: string;
  /** What the link says: the step's workflow, as a possessive ("Get order's"). */
  readonly label: string;
}

/** One finding's steps for a setting, in a project. */
interface StepsInput {
  readonly project: Project;
  readonly finding: Finding;
}

/**
 * Which steps each setting a fix can be about means, for a finding: the
 * lookup the panel's "In this project" links come from.
 */
const STEPS_ABOUT: Readonly<
  Record<FixAbout, (input: StepsInput) => FixStep[]>
> = {
  "authorizer-cache": guardedAuthorizerSteps,
};

/** A fix, the findings that carry it, and the project to look in. */
export interface AboutFixInput {
  readonly project: Project;
  readonly fix: Fix;
  readonly findings: readonly Finding[];
}

/**
 * The steps in the project that `fix` is about for the findings that carry
 * it, each once, in the findings' order. A fix that isn't about a setting
 * has none.
 */
export function stepsAboutFix({
  project,
  fix,
  findings,
}: AboutFixInput): FixStep[] {
  if (fix.about === undefined) return [];
  const lookup = STEPS_ABOUT[fix.about];
  const steps = findings.flatMap((finding) => lookup({ project, finding }));
  return steps.filter(
    (step, i) => steps.findIndex((s) => s.stepId === step.stepId) === i,
  );
}

function isFailedByWorkflow(
  statement: Statement,
): statement is FailedByWorkflowStatement {
  return statement.kind === "failed-by-workflow";
}

/** The workflows the finding's failed requests ran; every workflow if it names none. */
function workflowsOf({ project, finding }: StepsInput): Workflow[] {
  const named = finding.reasons
    .filter(isFailedByWorkflow)
    .flatMap((r) => r.workflows.map((w) => w.workflowId));
  if (named.length === 0) return [...project.workflows];
  return project.workflows.filter((w) => named.includes(w.id));
}

/**
 * The authorizer steps with a cache, in the workflows the finding's failed
 * requests ran, that the finding is about: those its component makes, and
 * those with its component below them.
 */
function guardedAuthorizerSteps(input: StepsInput): FixStep[] {
  const componentId = input.finding.key.componentId;
  return workflowsOf(input).flatMap((workflow) =>
    stepLinksOf(workflow)
      .filter((link) => isGuardedFor(link, componentId))
      .map(({ callee }) => ({
        workflowId: workflow.id,
        stepId: callee.id,
        label: `${workflow.name}'s`,
      })),
  );
}

/** Whether `step` is an authorizer step with a cache that the component calls, or is below. */
function isGuardedFor(
  { caller, callee }: StepLink,
  componentId: string,
): boolean {
  if (callee.role !== "authorizer" || callee.cache === undefined) return false;
  return (
    caller.componentId === componentId ||
    stepsBelow(callee).some((s) => s.componentId === componentId)
  );
}
