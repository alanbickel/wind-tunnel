import type { Component, Project } from "../../domain/model/project";
import { groupOf } from "../edits/group-edits";
import type { Group, Layout } from "../ports/project-record";
import type {
  ComponentDetails,
  GroupCandidate,
  GroupDetails,
  GroupName,
} from "./details";
import { nameOf } from "./name-of";

/** A visual group, and the project and layout it's in. */
export interface GroupDetailsInput {
  readonly project: Project;
  readonly layout: Layout;
  readonly group: Group;
}

/**
 * A group's details (UX design §4, "Groups"): its name, its components by
 * name, and every other component, which "Add a component…" offers, each
 * saying the group it's in, since adding it moves it from there.
 */
export function groupDetails({
  project,
  layout,
  group,
}: GroupDetailsInput): GroupDetails {
  const members = group.componentIds.map((componentId) => ({
    componentId,
    name: nameOf(project, componentId),
  }));
  const candidates = project.architecture.components
    .filter((c) => !group.componentIds.includes(c.id))
    .map((c) => candidate(layout, c));
  return {
    kind: "group",
    groupId: group.id,
    name: group.name,
    members,
    candidates,
  };
}

/** A component the group can add: "fn-orders, in orders service". */
function candidate(layout: Layout, component: Component): GroupCandidate {
  const current = groupOf(layout, component.id);
  const where = current === undefined ? "" : `, in ${current.name}`;
  return { componentId: component.id, label: `${component.name}${where}` };
}

/** The group a component is in, and what "Add to a group" offers it. */
export type ComponentGroups = Pick<
  ComponentDetails,
  "group" | "otherGroups" | "offersNewGroup"
>;

/** What a component's details say of its groups: the one it's in, and the rest. */
export function componentGroups(
  layout: Layout,
  componentId: string,
): ComponentGroups {
  const own = groupOf(layout, componentId);
  return {
    group: own && groupName(own),
    otherGroups: layout.groups.filter((g) => g !== own).map(groupName),
    offersNewGroup: own === undefined || own.componentIds.length > 1,
  };
}

function groupName({ id, name }: Group): GroupName {
  return { groupId: id, name };
}
