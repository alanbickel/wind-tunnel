import type { ComponentRegistry } from "../../domain/components/component-registry";
import type { Project, Step, Workflow } from "../../domain/model/project";
import { roleSection } from "./authorizer-words";
import { cacheSection } from "./cache-details";
import { stepLinksOf, type StepLink } from "../../domain/model/step-tree";
import type { SettingDetails, StepDetails, WorkflowDetails } from "./details";
import { componentName, outlineSteps } from "./workflow-details";

/** A step, by its id, in its workflow and that workflow's details. */
export interface StepDetailsInput {
  readonly project: Project;
  readonly workflow: Workflow;
  /** The workflow's details, whose outline has the step's line. */
  readonly details: WorkflowDetails;
  readonly stepId: string;
  /** Its request settings, as `requestSettingDetails` reads them. */
  readonly settings: readonly SettingDetails[];
  /** What each type declares as an authorizer, for the Role section; without it there's none. */
  readonly registry?: ComponentRegistry;
}

/**
 * A step on its own (UX design §5): its outline line, the workflow it's
 * in, how a request reaches it, along which edge, and its request
 * settings. Undefined if the workflow has no step with that id.
 */
export function stepDetails(input: StepDetailsInput): StepDetails | undefined {
  const { project, workflow, details, stepId, settings, registry } = input;
  const step = outlineSteps(details.outline).find((s) => s.stepId === stepId);
  if (step === undefined) return undefined;
  const link = stepLinksOf(workflow).find((l) => l.callee.id === stepId);
  const sections =
    registry && sectionsOf({ project, registry, workflow, link });
  const arrival =
    link === undefined
      ? firstArrival(workflow)
      : linkArrival({ project, link });
  return {
    kind: "step",
    workflowId: workflow.id,
    workflowName: workflow.name,
    step,
    ...arrival,
    settings,
    role: sections?.role,
    cache: sections?.cache,
  };
}

/** A step's link to its caller (none for the root), and what its sections are read against. */
interface SectionsInput {
  readonly project: Project;
  readonly registry: ComponentRegistry;
  readonly workflow: Workflow;
  readonly link: StepLink | undefined;
}

/** The inspector's Role and Cache sections of a step. */
type Sections = Pick<StepDetails, "role" | "cache">;

function sectionsOf({
  project,
  registry,
  workflow,
  link,
}: SectionsInput): Sections {
  const step = link?.callee ?? workflow.root;
  return {
    role: link && roleSection({ project, registry, step, caller: link.caller }),
    cache: cacheSection({ project, registry, step, caller: link?.caller }),
  };
}

/** How a request reaches a step, and the edge it arrives on. */
type Arrival = Pick<StepDetails, "arrival" | "edgeId">;

/** The first step's: the user calls it, along no edge. */
function firstArrival(workflow: Workflow): Arrival {
  return {
    arrival: `The first step: each request of ${workflow.name} starts here.`,
    edgeId: undefined,
  };
}

/** A step its caller calls, and the project it's in. */
interface LinkArrivalInput {
  readonly project: Project;
  readonly link: StepLink;
}

/**
 * A called step's: who calls it, a call or a queue's delivery of its async
 * work, and the edge from the caller's component to its own, or that
 * there's none.
 */
function linkArrival({ project, link }: LinkArrivalInput): Arrival {
  const { caller, callee } = link;
  const name = (step: Step) => componentName(project, step.componentId);
  const verb = caller.async === callee ? "Delivered by" : "Called by";
  const edge = project.architecture.edges.find(
    (e) => e.from === caller.componentId && e.to === callee.componentId,
  );
  const along =
    edge === undefined
      ? `but ${name(caller)} has no edge to ${name(callee)}`
      : `along ${name(caller)} → ${name(callee)}`;
  return {
    arrival: `${verb} ${name(caller)} · ${caller.action}, ${along}.`,
    edgeId: edge?.id,
  };
}
