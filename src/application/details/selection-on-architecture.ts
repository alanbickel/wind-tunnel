import type { Edge, Project, Step, Workflow } from "../../domain/model/project";
import {
  stepLinksOf,
  stepsOfWorkflow,
  type StepLink,
} from "../../domain/model/step-tree";
import {
  handleKind,
  type KindHandlers,
} from "../../domain/shared/kind-handlers";
import { defaultAccountIds } from "./account-details";
import type { Selection, StepSelection } from "./selection";

/** Some of an architecture's components, edges, and groups, by id, each once. */
export interface ArchitectureParts {
  readonly componentIds: readonly string[];
  readonly edgeIds: readonly string[];
  readonly groupIds: readonly string[];
}

/** What the architecture diagram shows of a selection (UX design §4.1). */
export interface SelectionOnArchitecture {
  /**
   * Marked as the selection: a component, an edge, or a step's component
   * and the edge its call arrives on.
   */
  readonly ringed: ArchitectureParts;
  /**
   * The workflow path: the components and edges a selected workflow uses,
   * or a selected step's workflow; none for any other selection.
   */
  readonly path: ArchitectureParts;
}

const NO_PARTS: ArchitectureParts = {
  componentIds: [],
  edgeIds: [],
  groupIds: [],
};
const NOTHING_SHOWN: SelectionOnArchitecture = {
  ringed: NO_PARTS,
  path: NO_PARTS,
};

/**
 * What the diagram marks for `selection` in `project`. A step's or a
 * workflow's parts are only those the architecture has: a step whose
 * component is gone rings nothing, and a call with no edge arrives on
 * none. A workflow or step the project doesn't have shows nothing.
 */
export function selectionOnArchitecture(
  project: Project,
  selection: Selection | undefined,
): SelectionOnArchitecture {
  if (selection === undefined) return NOTHING_SHOWN;
  return handleKind(ON_ARCHITECTURE, selection)(project);
}

const ON_ARCHITECTURE: KindHandlers<
  Selection,
  (project: Project) => SelectionOnArchitecture
> = {
  component:
    ({ componentId }) =>
    () => ({
      ringed: { ...NO_PARTS, componentIds: [componentId] },
      path: NO_PARTS,
    }),
  edge:
    ({ edgeId }) =>
    () => ({ ringed: { ...NO_PARTS, edgeIds: [edgeId] }, path: NO_PARTS }),
  workflow:
    ({ workflowId }) =>
    (project) => {
      const workflow = project.workflows.find((w) => w.id === workflowId);
      if (workflow === undefined) return NOTHING_SHOWN;
      return { ringed: NO_PARTS, path: pathOf(project, workflow) };
    },
  step: (selection) => (project) => stepOn(project, selection),
  // A group marks its boundary, not its boxes (UX design §5), so it rings
  // no component or edge.
  group:
    ({ groupId }) =>
    () => ({ ringed: { ...NO_PARTS, groupIds: [groupId] }, path: NO_PARTS }),
  // The default account has no boundary, so it marks its members' boxes
  // (UX design §5).
  "default-account": () => (project) => ({
    ringed: { ...NO_PARTS, componentIds: defaultAccountIds(project) },
    path: NO_PARTS,
  }),
  // A workload is traffic, not part of the architecture.
  workload: () => () => NOTHING_SHOWN,
  // A draft isn't on the diagram until it's saved.
  "new-workflow": () => () => NOTHING_SHOWN,
  // The run marks nothing: its badges are on every box, as always.
  run: () => () => NOTHING_SHOWN,
  // A finding rings its component and the members it names, if the project
  // still has them, and, at an account's limit, that account's boundary if
  // it's a group still in the project: the finding is worded from the run's
  // copy, which may have had more. The default account has no boundary. A
  // failed authorizer also rings the component that refused it, and the
  // arrows of the authorizer steps from the caller to it (UX design §9).
  finding:
    ({ key, accounts, beganAt }) =>
    (project) => ({
      ringed: {
        componentIds: componentsIn(project, [
          key.componentId,
          ...accounts.memberIds,
          ...(beganAt === undefined ? [] : [beganAt]),
        ]),
        edgeIds: authorizerEdges(project, {
          callerId: key.componentId,
          beganAt,
        }),
        groupIds: groupsIn(project, accounts.accountIds),
      },
      path: NO_PARTS,
    }),
};

/** The component that calls an authorizer step, and the one that refused it. */
interface AuthorizerRoute {
  readonly callerId: string;
  readonly beganAt: string | undefined;
}

/**
 * The edges of every authorizer step the caller makes, from the caller down
 * to the component that refused, in the project's workflows, each once;
 * none without a refusal.
 */
function authorizerEdges(
  project: Project,
  { callerId, beganAt }: AuthorizerRoute,
): string[] {
  if (beganAt === undefined) return [];
  const links = project.workflows
    .flatMap((workflow) => stepLinksOf(workflow))
    .filter(
      ({ caller, callee }) =>
        callee.role === "authorizer" && caller.componentId === callerId,
    )
    .flatMap((link) => routeThrough(link, beganAt));
  const ids = links.map((link) => edgeAlong(project, link)?.id);
  return [...new Set(ids.filter((id) => id !== undefined))];
}

/** The authorizer step's link, and the calls below it that lead to `targetId`; none if none do. */
function routeThrough(link: StepLink, targetId: string): StepLink[] {
  const below = linksToward(link.callee, targetId);
  return below === undefined ? [] : [link, ...below];
}

/** The calls from `step` down to the first step at `targetId`; undefined if there is none. */
function linksToward(step: Step, targetId: string): StepLink[] | undefined {
  if (step.componentId === targetId) return [];
  for (const callee of step.calls ?? []) {
    const below = linksToward(callee, targetId);
    if (below !== undefined) return [{ caller: step, callee }, ...below];
  }
  return undefined;
}

/** Those of `ids` that are account groups of the project, each once. */
function groupsIn(project: Project, ids: readonly string[]): string[] {
  const present = new Set(project.architecture.accountGroups.map((g) => g.id));
  return [...new Set(ids)].filter((id) => present.has(id));
}

/** A step rings its component and the edge its call arrives on, on its workflow's path. */
function stepOn(
  project: Project,
  { workflowId, stepId }: StepSelection,
): SelectionOnArchitecture {
  const workflow = project.workflows.find((w) => w.id === workflowId);
  const step =
    workflow && stepsOfWorkflow(workflow).find((s) => s.id === stepId);
  if (workflow === undefined || step === undefined) return NOTHING_SHOWN;
  // The root step has no caller: the user calls it.
  const arrival = stepLinksOf(workflow).find((l) => l.callee.id === stepId);
  const edge = arrival && edgeAlong(project, arrival);
  return {
    ringed: {
      componentIds: componentsIn(project, [step.componentId]),
      edgeIds: edge === undefined ? [] : [edge.id],
      groupIds: [],
    },
    path: pathOf(project, workflow),
  };
}

/** The components the workflow's steps call, and the edges its calls follow. */
function pathOf(project: Project, workflow: Workflow): ArchitectureParts {
  const called = stepsOfWorkflow(workflow).map((step) => step.componentId);
  const edgeIds = stepLinksOf(workflow)
    .map((link) => edgeAlong(project, link)?.id)
    .filter((id) => id !== undefined);
  return {
    componentIds: componentsIn(project, called),
    edgeIds: [...new Set(edgeIds)],
    groupIds: [],
  };
}

/** The edge a call follows, from its caller's component to its callee's. */
export function edgeAlong(project: Project, link: StepLink): Edge | undefined {
  const { caller, callee } = link;
  return project.architecture.edges.find(
    (e) => e.from === caller.componentId && e.to === callee.componentId,
  );
}

/** Those of `ids` the architecture has, each once, in the order given. */
function componentsIn(project: Project, ids: readonly string[]): string[] {
  const present = new Set(project.architecture.components.map((c) => c.id));
  return [...new Set(ids)].filter((id) => present.has(id));
}
