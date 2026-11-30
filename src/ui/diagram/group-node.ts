import type { Node } from "@xyflow/react";

/** The node type of a group's boundary: ours, not React Flow's own `group`. */
export const GROUP_NODE_TYPE = "group-boundary";

/**
 * The class on a boundary's wrapper, which Diagram.module.css uses to keep
 * its box shadow off.
 */
export const GROUP_BOUNDARY_CLASS = "group-boundary";

/** The attribute on a boundary's wrapper that names its group, which a key press is traced back by. */
export const GROUP_ID_ATTRIBUTE = "data-group-id";

/** The id of the element that holds a group's description. */
export function groupDescriptionIdOf(groupId: string): string {
  return `group-description:${groupId}`;
}

/** The id of a group's React Flow node: not a component's id. */
export function groupNodeIdOf(groupId: string): string {
  return `${GROUP_NODE_TYPE}:${groupId}`;
}

/**
 * The group a React Flow node is the boundary of, or undefined for any other
 * node. It goes by the node's type, never by its id.
 */
export function groupIdOfNode(node: Node): string | undefined {
  if (node.type !== GROUP_NODE_TYPE) return undefined;
  const { groupId } = node.data;
  return typeof groupId === "string" ? groupId : undefined;
}
