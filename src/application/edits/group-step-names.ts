import { nameOf } from "../details/name-of";
import type { ProjectRecord } from "../ports/project-record";
import type {
  AddToGroupInput,
  MakeGroupInput,
  MoveGroupInput,
  RemoveFromGroupInput,
  RemoveGroupInput,
  RenameGroupInput,
} from "./group-edits";
import { findGroup } from "./find-group";
import { groupOf } from "./group-edits";

// What each group command is called as an undo step (UX design §4,
// "Groups"). Each takes the record before the command and the command's
// input, so it can name what the command will take away.

/** "Group fn-authorizer". */
export function makeGroupName(
  record: ProjectRecord,
  { componentId }: MakeGroupInput,
): string {
  return `Group ${nameOf(record.project, componentId)}`;
}

/** "Rename auth to identity". */
export function renameGroupName(
  record: ProjectRecord,
  { groupId, name }: RenameGroupInput,
): string {
  return `Rename ${groupName(record, groupId)} to ${name}`;
}

/**
 * "Add fn-orders to auth", or "Move fn-orders from orders service to auth"
 * when it leaves another group, naming both.
 */
export function addToGroupName(
  record: ProjectRecord,
  { groupId, componentId }: AddToGroupInput,
): string {
  const component = nameOf(record.project, componentId);
  const to = groupName(record, groupId);
  const from = groupOf(record.layout, componentId);
  if (from === undefined) return `Add ${component} to ${to}`;
  return `Move ${component} from ${from.name} to ${to}`;
}

/** "Remove fn-authorizer from auth". */
export function removeFromGroupName(
  record: ProjectRecord,
  { componentId }: RemoveFromGroupInput,
): string {
  const component = nameOf(record.project, componentId);
  const group = groupOf(record.layout, componentId)?.name ?? "its group";
  return `Remove ${component} from ${group}`;
}

/** "Remove auth". */
export function removeGroupName(
  record: ProjectRecord,
  { groupId }: RemoveGroupInput,
): string {
  return `Remove ${groupName(record, groupId)}`;
}

/** "Move auth". */
export function moveGroupName(
  record: ProjectRecord,
  { groupId }: MoveGroupInput,
): string {
  return `Move ${groupName(record, groupId)}`;
}

/** The group's name, or its id if there's no such group, as `nameOf` does. */
function groupName(record: ProjectRecord, groupId: string): string {
  return findGroup(record, groupId)?.group.name ?? groupId;
}
