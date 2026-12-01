import { nameKey } from "../details/project-name";
import type {
  Group,
  Layout,
  Point,
  ProjectRecord,
} from "../ports/project-record";

// Visual group commands (ADR-0026): like the layout commands beside them,
// each takes the project record and returns the next one, and never makes
// a run out of date, since groups aren't part of the `Project`
// (ADR-0018). Each keeps two rules: a component is in at most one group,
// and a group is never empty, so a command that takes out a group's last
// component removes the group too, in the same step. A command that
// changes nothing returns the record it was given, so nothing saves.

/** The group that lists a component, or undefined if none does. */
export function groupOf(
  layout: Layout,
  componentId: string,
): Group | undefined {
  return layout.groups.find((g) => g.componentIds.includes(componentId));
}

/** The group with an id, or undefined if there's none. */
export function groupById(layout: Layout, groupId: string): Group | undefined {
  return layout.groups.find((g) => g.id === groupId);
}

/** A new group, and the component it starts with. */
export interface MakeGroupInput {
  /** A new id, from the `IdGenerator` port. */
  readonly groupId: string;
  readonly componentId: string;
}

/**
 * Makes a group holding one component, named with the first free
 * "Group N". The component leaves the group it was in, which goes too if
 * that leaves it empty. Unchanged if the project has no such component, or
 * the component is alone in its group already, since a new group would
 * only rename it.
 */
export function makeGroup(
  record: ProjectRecord,
  { groupId, componentId }: MakeGroupInput,
): ProjectRecord {
  if (!hasComponent(record, componentId)) return record;
  const current = groupOf(record.layout, componentId);
  if (current?.componentIds.length === 1) return record;
  const layout = withoutGroupMember(record.layout, componentId);
  const group: Group = {
    id: groupId,
    name: firstFreeGroupName({ label: "Group", groups: layout.groups }),
    componentIds: [componentId],
  };
  return withLayout(record, { ...layout, groups: [...layout.groups, group] });
}

/** A group, and its new name. */
export interface RenameGroupInput {
  readonly groupId: string;
  /** Checked first by `checkGroupName`, as a component's name is. */
  readonly name: string;
}

/** Renames a group. Unchanged if there's no such group, or it has the name already. */
export function renameGroup(
  record: ProjectRecord,
  { groupId, name }: RenameGroupInput,
): ProjectRecord {
  const group = groupById(record.layout, groupId);
  if (group === undefined || group.name === name) return record;
  return withGroup(record, { ...group, name });
}

/** A group, and a component to put in it. */
export interface AddToGroupInput {
  readonly groupId: string;
  readonly componentId: string;
}

/**
 * Adds a component to the end of a group's list. It leaves the group it
 * was in, which goes too if that leaves it empty, so a move between
 * groups is one step. Unchanged if there's no such group or component, or
 * the component is in the group already.
 */
export function addToGroup(
  record: ProjectRecord,
  { groupId, componentId }: AddToGroupInput,
): ProjectRecord {
  const group = groupById(record.layout, groupId);
  if (group === undefined || !hasComponent(record, componentId)) return record;
  if (group.componentIds.includes(componentId)) return record;
  const left = withLayout(
    record,
    withoutGroupMember(record.layout, componentId),
  );
  const componentIds = [...group.componentIds, componentId];
  return withGroup(left, { ...group, componentIds });
}

/** A component to take out of its group. */
export interface RemoveFromGroupInput {
  readonly componentId: string;
}

/**
 * Takes a component out of its group, removing the group if it was the
 * last in it. The component stays where it is. Unchanged if it's in no
 * group.
 */
export function removeFromGroup(
  record: ProjectRecord,
  { componentId }: RemoveFromGroupInput,
): ProjectRecord {
  if (groupOf(record.layout, componentId) === undefined) return record;
  return withLayout(record, withoutGroupMember(record.layout, componentId));
}

/** A group to remove. */
export interface RemoveGroupInput {
  readonly groupId: string;
}

/**
 * Removes a group. Its components stay, where they are, in no group.
 * Unchanged if there's no such group.
 */
export function removeGroup(
  record: ProjectRecord,
  { groupId }: RemoveGroupInput,
): ProjectRecord {
  const { layout } = record;
  if (groupById(layout, groupId) === undefined) return record;
  const groups = layout.groups.filter((g) => g.id !== groupId);
  return withLayout(record, { ...layout, groups });
}

/** A group, and how far to move it. */
export interface MoveGroupInput {
  readonly groupId: string;
  /** How far to move each of its boxes, in canvas pixels. */
  readonly offset: Point;
}

/**
 * Moves every component in a group by the same offset, as one change. A
 * component the layout doesn't place stays in the diagram's spare row,
 * since it has no point to move. Unchanged if there's no such group, the
 * offset is zero, or none of its components is placed.
 */
export function moveGroup(
  record: ProjectRecord,
  { groupId, offset }: MoveGroupInput,
): ProjectRecord {
  const { layout } = record;
  const group = groupById(layout, groupId);
  if (group === undefined || (offset.x === 0 && offset.y === 0)) return record;
  const moved = group.componentIds.flatMap((id) => {
    const point = layout.nodes[id];
    if (point === undefined) return [];
    return [[id, { x: point.x + offset.x, y: point.y + offset.y }] as const];
  });
  if (moved.length === 0) return record;
  const nodes = { ...layout.nodes, ...Object.fromEntries(moved) };
  return withLayout(record, { ...layout, nodes });
}

/**
 * The layout with a component in no group: taken out of the one that
 * listed it, which goes if that leaves it empty. `removeComponent` uses
 * it, so no group lists a component the project doesn't have.
 */
export function withoutGroupMember(
  layout: Layout,
  componentId: string,
): Layout {
  const group = groupOf(layout, componentId);
  if (group === undefined) return layout;
  const componentIds = group.componentIds.filter((id) => id !== componentId);
  const groups = layout.groups
    .map((g) => (g === group ? { ...g, componentIds } : g))
    .filter((g) => g.componentIds.length > 0);
  return { ...layout, groups };
}

/** A new group's name: what it starts with, and the groups of its kind. */
export interface FirstFreeGroupNameInput {
  /** E.g. `"Group"`. */
  readonly label: string;
  readonly groups: readonly Pick<Group, "name">[];
}

/**
 * "Group 1", "Group 2", …, or with another label: the first no group is
 * named, ignoring case.
 */
export function firstFreeGroupName({
  label,
  groups,
}: FirstFreeGroupNameInput): string {
  const taken = new Set(groups.map((g) => nameKey(g.name)));
  let number = 1;
  while (taken.has(nameKey(`${label} ${String(number)}`))) number++;
  return `${label} ${String(number)}`;
}

function hasComponent(record: ProjectRecord, componentId: string): boolean {
  return record.project.architecture.components.some(
    (c) => c.id === componentId,
  );
}

function withLayout(record: ProjectRecord, layout: Layout): ProjectRecord {
  return { ...record, layout };
}

/** The record with a group, matched by id, replaced. */
function withGroup(record: ProjectRecord, group: Group): ProjectRecord {
  const { layout } = record;
  const groups = layout.groups.map((g) => (g.id === group.id ? group : g));
  return withLayout(record, { ...layout, groups });
}
