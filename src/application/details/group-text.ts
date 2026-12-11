import { findGroup } from "../edits/find-group";
import { groupOf } from "../edits/group-edits";
import type {
  AddToGroupInput,
  RemoveFromGroupInput,
  RemoveGroupInput,
} from "../edits/group-edits";
import type { Layout, ProjectRecord } from "../ports/project-record";
import { nameOf } from "./name-of";

// What a screen reader hears after a group edit (UX design §10), worded
// from the record before the edit, as the undo steps' names are
// (`group-step-names.ts`): the edit may take away what it names.

/** "Removed fn-authorizer from auth." */
export function removedFromGroupText(
  record: ProjectRecord,
  { componentId }: RemoveFromGroupInput,
): string {
  const component = nameOf(record.project, componentId);
  const group = groupOf(record.layout, componentId)?.name ?? "its group";
  return `Removed ${component} from ${group}.`;
}

/**
 * "Added fn-orders to auth.", or "Moved fn-orders from orders service to
 * auth." when it leaves another group, naming both.
 */
export function addedToGroupText(
  record: ProjectRecord,
  { groupId, componentId }: AddToGroupInput,
): string {
  const component = nameOf(record.project, componentId);
  const to = findGroup(record, groupId)?.group.name ?? groupId;
  const from = groupOf(record.layout, componentId);
  if (from === undefined) return `Added ${component} to ${to}.`;
  return `Moved ${component} from ${from.name} to ${to}.`;
}

/** "Removed group auth." */
export function removedGroupText(
  record: ProjectRecord,
  { groupId }: RemoveGroupInput,
): string {
  const group = findGroup(record, groupId)?.group.name ?? groupId;
  return `Removed group ${group}.`;
}

/** The layouts before and after an edit. */
export interface LayoutChange {
  readonly before: Layout;
  readonly after: Layout;
}

/**
 * What to add to an edit's announcement for each group it left empty, so
 * took away (UX design §4, "A group can't be empty"): " auth is gone: it
 * had no other boxes.", with its leading space; "" if none went. Nothing
 * else on the screen points at a boundary that went. Not for removing a
 * group, which is what the announcement already says went.
 */
export function goneGroupsText({ before, after }: LayoutChange): string {
  const left = new Set(after.groups.map((g) => g.id));
  return before.groups
    .filter((g) => !left.has(g.id))
    .map((g) => ` ${g.name} is gone: it had no other boxes.`)
    .join("");
}
