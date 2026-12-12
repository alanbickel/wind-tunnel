import { useCallback } from "react";
import {
  addedToGroupText,
  goneGroupsText,
  removedFromGroupText,
} from "../../application/details/group-text";
import type { Selection } from "../../application/details/selection";
import { findGroup } from "../../application/edits/find-group";
import {
  addToGroup,
  makeGroup,
  removeFromGroup,
  type AddToGroupInput,
} from "../../application/edits/group-edits";
import {
  addToGroupName,
  makeGroupName,
  removeFromGroupName,
} from "../../application/edits/group-step-names";
import type { ProjectRecord } from "../../application/ports/project-record";
import { useUseCases } from "../app/useUseCases";
import { focusInDock } from "./dock/focus-in-dock";
import type { AddAndRemove } from "./useAddAndRemove";
import type { EditCommand, ProjectEdits } from "./useProjectEdits";
import type { ProjectSelection } from "./useSelection";

/**
 * Making a visual group and moving components in and out of one, from the
 * inspector (UX design §4, "Groups"): each one undo step, named for what
 * it did. Renaming a group is its name field's, and removing one is
 * `AddAndRemove`'s, as any remove is.
 */
export interface GroupEdits {
  /**
   * Makes a group of the component, named with the first free "Group N",
   * and selects it with its name field focused, since naming it is next.
   */
  readonly make: (componentId: string) => void;
  /**
   * Adds the component to the group, moving it out of the group it was
   * in. Returns what to announce: "Moved fn-orders from orders service to
   * auth.", and, if that left orders service empty, that it went. Undefined
   * if nothing changed.
   */
  readonly add: (input: AddToGroupInput) => string | undefined;
  /**
   * Takes the component out of its group. Returns what to announce:
   * "Removed fn-authorizer from auth.", and, if that left auth empty, that
   * it went. Undefined if nothing changed, or if it took the selected group
   * away: then, as a remove does, the selection clears, the focus moves to
   * the Components tab's list, and the dock announces it (UX design §5).
   */
  readonly removeFrom: (componentId: string) => string | undefined;
}

/** What group edits save through, select with, and say. */
export interface GroupEditsInput {
  readonly edits: ProjectEdits;
  readonly selecting: ProjectSelection;
  /** The Components tab's list, and the dock's polite region. */
  readonly changes: Pick<AddAndRemove, "componentsListRef" | "announce">;
}

/** The group edits of a project screen. */
export function useGroupEdits(input: GroupEditsInput): GroupEdits {
  const make = useMake(input);
  const add = useAddToGroup(input);
  const removeFrom = useRemoveFromGroup(input);
  return { make, add, removeFrom };
}

/** Make, as `GroupEdits` describes it. */
function useMake({ edits, selecting }: GroupEditsInput): GroupEdits["make"] {
  const { newGroup } = useUseCases();
  const { edit } = edits;
  const { selectWithin } = selecting;
  return useCallback(
    (componentId: string) => {
      const input = newGroup.execute({ componentId });
      const change = editGroups(edit, {
        command: (record) => makeGroup(record, input),
        name: (record) => makeGroupName(record, input),
      });
      if (change === undefined) return;
      // Within: the control that made it goes with the component's details.
      selectWithin({ kind: "group", groupId: input.groupId }, "name");
    },
    [newGroup, edit, selectWithin],
  );
}

/** Add, as `GroupEdits` describes it. */
function useAddToGroup({ edits }: GroupEditsInput): GroupEdits["add"] {
  const { edit } = edits;
  return useCallback(
    (input: AddToGroupInput) => {
      const change = editGroups(edit, {
        command: (record) => addToGroup(record, input),
        name: (record) => addToGroupName(record, input),
      });
      if (change === undefined) return undefined;
      return addedToGroupText(change.before, input) + goneText(change);
    },
    [edit],
  );
}

/** Remove from group, as `GroupEdits` describes it. */
function useRemoveFromGroup(input: GroupEditsInput): GroupEdits["removeFrom"] {
  const { edit } = input.edits;
  const { selection, clear } = input.selecting;
  const { componentsListRef, announce } = input.changes;
  return useCallback(
    (componentId: string) => {
      const change = editGroups(edit, {
        command: (record) => removeFromGroup(record, { componentId }),
        name: (record) => removeFromGroupName(record, { componentId }),
      });
      if (change === undefined) return undefined;
      const said =
        removedFromGroupText(change.before, { componentId }) + goneText(change);
      if (!tookAway(selection, change.after)) return said;
      clear();
      focusInDock(componentsListRef.current);
      announce(said);
      return undefined;
    },
    [edit, selection, clear, componentsListRef, announce],
  );
}

/** A group edit's command, and its undo step's name, from the record before it. */
export interface GroupStep {
  readonly command: EditCommand;
  readonly name: (before: ProjectRecord) => string;
}

/** The records either side of an edit that changed something. */
export interface RecordChange {
  readonly before: ProjectRecord;
  readonly after: ProjectRecord;
}

/** Where the edit's command leaves what it changed, once it has run. */
interface Held {
  change: RecordChange | undefined;
}

/**
 * Makes the edit, named from the record it's applied to, as `edit` runs
 * the command at once on the latest record; returns the records either
 * side of it, or undefined if it changed nothing, so nothing saved.
 * Account edits make theirs through it too.
 */
export function editGroups(
  edit: ProjectEdits["edit"],
  step: GroupStep,
): RecordChange | undefined {
  const held: Held = { change: undefined };
  edit({
    command: (before) => {
      const after = step.command(before);
      if (after !== before) held.change = { before, after };
      return after;
    },
    describe: () => (held.change ? step.name(held.change.before) : ""),
  });
  return held.change;
}

/** " auth is gone: it had no other boxes.", if the change left auth empty. */
function goneText({ before, after }: RecordChange): string {
  return goneGroupsText({
    before: before.layout.groups,
    after: after.layout.groups,
  });
}

/**
 * Whether the selection is a group, of either kind, the record no longer
 * has. Account edits ask it too.
 */
export function tookAway(
  selection: Selection | undefined,
  record: ProjectRecord,
): boolean {
  if (selection?.kind !== "group") return false;
  return findGroup(record, selection.groupId) === undefined;
}
