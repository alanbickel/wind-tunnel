import { useCallback, useRef, type RefObject } from "react";
import { removedAccountText } from "../../application/details/account-group-text";
import { removeAccountGroup } from "../../application/edits/account-group-edits";
import { removeAccountGroupName } from "../../application/edits/account-group-step-names";
import { findGroup, type FoundGroup } from "../../application/edits/find-group";
import {
  goneGroupsText,
  removedGroupText,
} from "../../application/details/group-text";
import { nameOf } from "../../application/details/name-of";
import type { Selection } from "../../application/details/selection";
import {
  addComponent,
  removeComponent,
} from "../../application/edits/component-edits";
import { removeEdge } from "../../application/edits/edge-edits";
import { removeGroup } from "../../application/edits/group-edits";
import { removeGroupName } from "../../application/edits/group-step-names";
import { removeWorkflow } from "../../application/edits/workflow-edits";
import {
  addWorkload,
  removeWorkload,
} from "../../application/edits/workload-edits";
import type { Project } from "../../domain/model/project";
import type { ProjectRecord } from "../../application/ports/project-record";
import type { KindHandlers } from "../../domain/shared/kind-handlers";
import { useUseCases } from "../app/useUseCases";
import { dispatchKind } from "../shared/kind-dispatch";
import { useAnnouncement } from "../shared/useAnnouncement";
import { focusInDock } from "./dock/focus-in-dock";
import { useConnect } from "./useConnect";
import type { Edit, ProjectEdits } from "./useProjectEdits";
import type { ProjectSelection } from "./useSelection";

/** Adding, connecting, and removing, and the button the focus goes to. */
export interface AddAndRemove {
  /** Adds a component of the type, saves, and selects it for naming. */
  readonly add: (type: string) => void;
  /**
   * Opens a new workflow in Details as a draft, its name field taking the
   * focus. Nothing is saved until its first step is complete.
   */
  readonly addWorkflow: () => void;
  /**
   * Adds a workload with the editor's defaults, saves, and selects it for
   * naming. It's complete at once, so nothing waits as a draft.
   */
  readonly addWorkload: () => void;
  /**
   * Connects two components, as drawn on the diagram, saves, and announces
   * it, since the canvas says nothing to a screen reader.
   */
  readonly connect: (from: string, to: string) => void;
  /**
   * Removes the component, edge, group, workflow, or workload and saves,
   * clears the selection, moves the focus to the Components tab's list (the
   * Workflows tab's "Add workflow" for a workflow, the Workloads tab's
   * "Add workload" for a workload), since what made the selection may be
   * gone, and announces it in the dock's polite region, since the focus
   * has left what changed. A remove doesn't change the dock's tab or
   * unfold it, so when the list or the button is hidden the focus goes to
   * its tab, or to Unfold. (A step's remove is the outline's, or the
   * inspector's, which sends the focus to its caller's line.)
   */
  readonly remove: (target: Selection) => void;
  /** The Components tab's list, where a component's or an edge's remove sends the focus. */
  readonly componentsListRef: RefObject<HTMLDivElement | null>;
  /**
   * "Removed Table.", "Removed group auth.", "Removed Get order.", or
   * "Removed Lunch rush.", for the polite region in the dock.
   */
  readonly announcement: string;
  /** Says a message in that region, without moving the focus. */
  readonly announce: (message: string) => void;
  /** The Workflows tab's "Add workflow", where the focus goes after a workflow's remove. */
  readonly addWorkflowButtonRef: RefObject<HTMLButtonElement | null>;
  /** The Workloads tab's "Add workload", where the focus goes after a workload's remove. */
  readonly addWorkloadButtonRef: RefObject<HTMLButtonElement | null>;
}

/**
 * Where a remove leaves the focus (the element the ref holds, and how to
 * focus it), and says what it removed.
 */
interface RemovalPlace {
  readonly elementRef: RefObject<HTMLElement | null>;
  readonly focus: (element: HTMLElement | null) => void;
  readonly announce: (message: string) => void;
}

/** The place a remove sends the focus to: by what it removed. */
type RemovalPlaceName = "component" | "workflow" | "workload";

type RemovalPlaces = Readonly<Record<RemovalPlaceName, RemovalPlace>>;

/**
 * What changes a project's shape (UX design §2.4): each is one edit
 * command, saved like any other, and the selection and focus that follow.
 */
export function useAddAndRemove(
  edits: ProjectEdits,
  selecting: ProjectSelection,
): AddAndRemove {
  const { edit } = edits;
  const [announcement, announce] = useAnnouncement();
  const add = useAdd(edit, selecting.select);
  const addWorkflow = useAddWorkflow(selecting.select);
  const addWorkload = useAddWorkload(edit, selecting.select);
  const connect = useAnnouncedConnect(edits, announce);
  const panel = useRemovalPlaces(announce);
  const { places, componentsListRef } = panel;
  const { addWorkflowButtonRef, addWorkloadButtonRef } = panel;
  const remove = useRemove({ edits, selecting, places });
  return {
    add,
    addWorkflow,
    addWorkload,
    connect,
    remove,
    componentsListRef,
    announcement,
    announce,
    addWorkflowButtonRef,
    addWorkloadButtonRef,
  };
}

/** The places a remove can leave the focus. */
interface RemovalPlacesResult {
  readonly places: RemovalPlaces;
  readonly componentsListRef: RefObject<HTMLDivElement | null>;
  readonly addWorkflowButtonRef: RefObject<HTMLButtonElement | null>;
  readonly addWorkloadButtonRef: RefObject<HTMLButtonElement | null>;
}

/**
 * The places for each kind of remove. A component's, an edge's, and a
 * group's is the Components tab's list, a workflow's the Workflows tab's
 * "Add workflow", and a workload's the Workloads tab's "Add workload"; each
 * announces from the dock's region (`announceInDock`).
 */
function useRemovalPlaces(
  announceInDock: RemovalPlace["announce"],
): RemovalPlacesResult {
  const componentsListRef = useRef<HTMLDivElement>(null);
  const addWorkflowButtonRef = useRef<HTMLButtonElement>(null);
  const addWorkloadButtonRef = useRef<HTMLButtonElement>(null);
  const inDock = { focus: focusInDock, announce: announceInDock };
  return {
    places: {
      component: { elementRef: componentsListRef, ...inDock },
      workflow: { elementRef: addWorkflowButtonRef, ...inDock },
      workload: { elementRef: addWorkloadButtonRef, ...inDock },
    },
    componentsListRef,
    addWorkflowButtonRef,
    addWorkloadButtonRef,
  };
}

/** Connect, as `AddAndRemove` describes it. */
function useAnnouncedConnect(
  { edit, record }: ProjectEdits,
  announce: (message: string) => void,
): AddAndRemove["connect"] {
  const connectWith = useConnect(edit);
  const { project } = record;
  return useCallback(
    (from: string, to: string) => {
      const said = connectWith({ project, from, to });
      if (said !== undefined) announce(said);
    },
    [connectWith, project, announce],
  );
}

/** Add workflow, as `AddAndRemove` describes it. */
function useAddWorkflow(
  select: ProjectSelection["select"],
): AddAndRemove["addWorkflow"] {
  return useCallback(() => {
    select({ kind: "new-workflow" }, "name");
  }, [select]);
}

/** Add workload, as `AddAndRemove` describes it. */
function useAddWorkload(
  edit: ProjectEdits["edit"],
  select: ProjectSelection["select"],
): AddAndRemove["addWorkload"] {
  const { newWorkload } = useUseCases();
  return useCallback(() => {
    const input = newWorkload.execute();
    edit({
      command: (current) => addWorkload(current, input),
      // The command names it, so the name is read from the record it made.
      describe: ({ project }) =>
        `Add workload ${workloadNameIn(project, input.workloadId)}`,
    });
    select({ kind: "workload", workloadId: input.workloadId }, "name");
  }, [newWorkload, edit, select]);
}

/** The workload's name, or its id if the project has no such workload. */
function workloadNameIn(project: Project, workloadId: string): string {
  return project.workloads.find((w) => w.id === workloadId)?.name ?? workloadId;
}

/** Add, as `AddAndRemove` describes it. */
function useAdd(
  edit: ProjectEdits["edit"],
  select: ProjectSelection["select"],
): AddAndRemove["add"] {
  const { newComponent } = useUseCases();
  return useCallback(
    (type: string) => {
      const input = newComponent.execute({ type });
      if (input === undefined) return;
      edit({
        command: (current) => addComponent(current, input),
        describe: (after) => `Add ${nameOf(after.project, input.componentId)}`,
      });
      select({ kind: "component", componentId: input.componentId }, "name");
    },
    [newComponent, edit, select],
  );
}

interface RemoveInput {
  readonly edits: ProjectEdits;
  readonly selecting: ProjectSelection;
  readonly places: RemovalPlaces;
}

/** Remove, as `AddAndRemove` describes it. */
function useRemove({
  edits,
  selecting,
  places,
}: RemoveInput): AddAndRemove["remove"] {
  const { edit, record } = edits;
  const { clear } = selecting;
  const { component, workflow, workload } = places;
  return useCallback(
    (target: Selection) => {
      const removal = dispatchKind(REMOVALS, target)(record);
      if (removal === undefined) return;
      const { elementRef, focus, announce } = {
        component,
        workflow,
        workload,
      }[removal.place];
      edit(removal.edit);
      clear();
      focus(elementRef.current);
      announce(removal.message);
    },
    [record, edit, clear, component, workflow, workload],
  );
}

/** A remove's edit, where its focus goes, and what it announces. */
interface Removal {
  readonly edit: Edit;
  readonly place: RemovalPlaceName;
  /**
   * E.g. "Removed Table.", "Removed the edge from API to Function.", or,
   * when the component was the last in its group, "Removed Table. Backend
   * is gone: it had no other boxes."
   */
  readonly message: string;
}

/** A group's remove, from the record before it: its command, undo step's name, and announcement. */
interface GroupRemoval {
  readonly command: (record: ProjectRecord, input: GroupInput) => ProjectRecord;
  readonly name: (record: ProjectRecord, input: GroupInput) => string;
  readonly message: (record: ProjectRecord, input: GroupInput) => string;
}

/** The group a remove takes. */
interface GroupInput {
  readonly groupId: string;
}

/** Each kind of group's remove: a visual group's, or an account's. */
const GROUP_REMOVALS: Record<FoundGroup["kind"], GroupRemoval> = {
  visual: {
    command: removeGroup,
    name: removeGroupName,
    message: removedGroupText,
  },
  account: {
    command: removeAccountGroup,
    name: removeAccountGroupName,
    message: removedAccountText,
  },
};

/**
 * Each kind's remove, or undefined if the record has no such item, or the
 * kind can't be removed.
 */
const REMOVALS: KindHandlers<
  Selection,
  (record: ProjectRecord) => Removal | undefined
> = {
  component:
    ({ componentId }) =>
    (record) => {
      const removed = record.project.architecture.components.find(
        (c) => c.id === componentId,
      );
      if (removed === undefined) return undefined;
      const after = removeComponent(record, { componentId });
      const gone = goneGroupsText({
        before: record.layout.groups,
        after: after.layout.groups,
      });
      return {
        edit: {
          command: (current) => removeComponent(current, { componentId }),
          describe: () => `Remove ${removed.name}`,
        },
        place: "component",
        message: `Removed ${removed.name}.${gone}`,
      };
    },
  edge:
    ({ edgeId }) =>
    ({ project }) => {
      const removed = project.architecture.edges.find((e) => e.id === edgeId);
      if (removed === undefined) return undefined;
      const name = (id: string) => nameOf(project, id);
      const edge = `the edge from ${name(removed.from)} to ${name(removed.to)}`;
      return {
        edit: {
          command: (current) => removeEdge(current, { edgeId }),
          describe: () => `Remove ${edge}`,
        },
        place: "component",
        message: `Removed ${edge}.`,
      };
    },
  // Its components stay, a visual group's in no group and an account's in
  // the default account, so it asks nothing first (UX design §4).
  group:
    ({ groupId }) =>
    (record) => {
      const found = findGroup(record, groupId);
      if (found === undefined) return undefined;
      const { command, name, message } = GROUP_REMOVALS[found.kind];
      const input = { groupId };
      return {
        edit: {
          command: (current) => command(current, input),
          describe: () => name(record, input),
        },
        place: "component",
        message: message(record, input),
      };
    },
  // The default account isn't stored, so there's nothing to remove.
  "default-account": () => () => undefined,
  workflow:
    ({ workflowId }) =>
    ({ project }) => {
      const removed = project.workflows.find((w) => w.id === workflowId);
      if (removed === undefined) return undefined;
      return {
        edit: {
          command: (current) => removeWorkflow(current, { workflowId }),
          describe: () => `Remove workflow ${removed.name}`,
        },
        place: "workflow",
        message: `Removed ${removed.name}.`,
      };
    },
  // A step's remove is `useStepEdits`', which selects its caller.
  step: () => () => undefined,
  workload:
    ({ workloadId }) =>
    ({ project }) => {
      const removed = project.workloads.find((w) => w.id === workloadId);
      if (removed === undefined) return undefined;
      return {
        edit: {
          command: (current) => removeWorkload(current, { workloadId }),
          describe: () => `Remove workload ${removed.name}`,
        },
        place: "workload",
        message: `Removed ${removed.name}.`,
      };
    },
  // A draft is dropped, not removed.
  "new-workflow": () => () => undefined,
  // The run, and a finding of it, aren't the project's to remove.
  run: () => () => undefined,
  finding: () => () => undefined,
};
