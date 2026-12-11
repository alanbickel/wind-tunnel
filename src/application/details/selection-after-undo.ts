import { stepsOfWorkflow } from "../../domain/model/step-tree";
import {
  handleKind,
  lookup,
  type KindHandlers,
} from "../../domain/shared/kind-handlers";
import { findGroup } from "../edits/find-group";
import type { ProjectRecord } from "../ports/project-record";
import type { Selection } from "./selection";

/** The record an undo or a redo leaves, the one it goes to, and the selection. */
export interface SelectionAfterUndoInput {
  readonly from: ProjectRecord;
  readonly to: ProjectRecord;
  readonly selection: Selection | undefined;
}

/** What an undo or a redo does to the selection. */
export type SelectionChange = SelectChange | ClearChange | KeepChange;

/** Selects what the undo or redo brought back. */
export interface SelectChange {
  readonly kind: "select";
  readonly selection: Selection;
}

/**
 * Clears the selection, whose component, edge, group, workflow, step, or
 * workload the undo or redo took away.
 */
export interface ClearChange {
  readonly kind: "clear";
}

/** Leaves the selection as it is. */
export interface KeepChange {
  readonly kind: "keep";
}

/**
 * The selection after an undo or a redo (UX design §4.1). A selected
 * workflow, step, or workload that's still there stays selected, so its
 * outline, or its rows, show what the undo did to its issues. Otherwise,
 * one that brings back a component, as undoing its remove does, selects
 * it; one that brings back only an edge selects the edge, one that brings
 * back a group, as undoing its remove does, selects the group, and one
 * that brings back only a workload selects that. One that takes away the
 * selected component, edge, group, workflow, step, or workload clears the
 * selection: a step goes when it leaves its workflow, or its workflow
 * goes. A selected group that stays, and whose boxes the undo changed, as
 * undoing a move that emptied another group does, stays selected, though
 * the undo brings that group back. Anything else keeps it.
 */
export function selectionAfterUndo({
  from,
  to,
  selection,
}: SelectionAfterUndoInput): SelectionChange {
  const stays = selection !== undefined && isIn(to, selection);
  if (stays && outlastsBringingBack({ from, to }, selection)) {
    return { kind: "keep" };
  }
  const brought = broughtBack({ from, to });
  if (brought !== undefined) return { kind: "select", selection: brought };
  if (selection === undefined || stays) return { kind: "keep" };
  return { kind: "clear" };
}

/**
 * Whether a selection of each kind stays, while it's there, through an
 * undo that brings something back: a workflow's or a step's outline is
 * where the undo's effect on the steps shows.
 */
const OUTLASTS_BRINGING_BACK: Record<Selection["kind"], boolean> = {
  component: false,
  edge: false,
  group: false,
  "default-account": false,
  workflow: true,
  step: true,
  workload: true,
  "new-workflow": false,
  // The run, and its finding, stay, whatever the undo does to the project.
  run: true,
  finding: true,
};

/** The records either side of an undo or a redo. */
type ProjectsInput = Pick<SelectionAfterUndoInput, "from" | "to">;

/**
 * Whether a selection that's still there stays through an undo that brings
 * something back: by its kind, or, for a group, because the undo changed
 * its boxes. Then it's the edit being undone, such as a move that emptied
 * another group, and the user is still working in this group.
 */
function outlastsBringingBack(
  { from, to }: ProjectsInput,
  selection: Selection,
): boolean {
  if (selection.kind !== "group") {
    return lookup(OUTLASTS_BRINGING_BACK, selection.kind);
  }
  const boxes = (record: ProjectRecord): string | undefined =>
    findGroup(record, selection.groupId)?.group.componentIds.join();
  return boxes(from) !== boxes(to);
}

/**
 * The first component `to` has that `from` didn't, else the first such
 * edge, else group, else workload. A component brought back with the
 * group it was alone in is selected, not the group: the component is
 * what was removed.
 */
function broughtBack({ from, to }: ProjectsInput): Selection | undefined {
  const { architecture } = to.project;
  const was = from.project.architecture;
  const component = firstNew(architecture.components, was.components);
  if (component !== undefined) {
    return { kind: "component", componentId: component.id };
  }
  const edge = firstNew(architecture.edges, was.edges);
  if (edge !== undefined) return { kind: "edge", edgeId: edge.id };
  const group = firstNew(to.layout.groups, from.layout.groups);
  if (group !== undefined) return { kind: "group", groupId: group.id };
  const workload = firstNew(to.project.workloads, from.project.workloads);
  return workload && { kind: "workload", workloadId: workload.id };
}

/** Something with an id, as components and edges have. */
interface Identified {
  readonly id: string;
}

/** The first of `items` whose id isn't among `earlier`'s. */
function firstNew<T extends Identified>(
  items: readonly T[],
  earlier: readonly T[],
): T | undefined {
  const ids = new Set(earlier.map((item) => item.id));
  return items.find((item) => !ids.has(item.id));
}

/**
 * Whether the record has the selected component, edge, group, workflow,
 * step, or workload.
 */
function isIn(record: ProjectRecord, selection: Selection): boolean {
  return handleKind(PRESENCE, selection)(record);
}

const PRESENCE: KindHandlers<Selection, (record: ProjectRecord) => boolean> = {
  component:
    ({ componentId }) =>
    ({ project }) =>
      project.architecture.components.some((c) => c.id === componentId),
  edge:
    ({ edgeId }) =>
    ({ project }) =>
      project.architecture.edges.some((e) => e.id === edgeId),
  group:
    ({ groupId }) =>
    (record) =>
      findGroup(record, groupId) !== undefined,
  // It's always there to select, even with no component left in it.
  "default-account": () => () => true,
  workflow:
    ({ workflowId }) =>
    ({ project }) =>
      project.workflows.some((w) => w.id === workflowId),
  step:
    ({ workflowId, stepId }) =>
    ({ project }) => {
      const { workflows } = project;
      const workflow = workflows.find((w) => w.id === workflowId);
      return (
        workflow !== undefined &&
        stepsOfWorkflow(workflow).some((s) => s.id === stepId)
      );
    },
  // A draft isn't in the project, and an undo doesn't touch it.
  workload:
    ({ workloadId }) =>
    ({ project }) =>
      project.workloads.some((w) => w.id === workloadId),
  "new-workflow": () => () => true,
  // The run, and a finding, are of the run, not the project.
  run: () => () => true,
  finding: () => () => true,
};
