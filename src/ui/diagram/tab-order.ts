import type { Node } from "@xyflow/react";
import type { DiagramGroup } from "./diagram-model";
import { groupNodeIdOf } from "./group-node";

/** The nodes to put in Tab order. */
export interface TabOrderInput {
  readonly groups: readonly DiagramGroup[];
  /** The groups' boundaries and the boxes, as React Flow takes them. */
  readonly groupNodes: readonly Node[];
  readonly boxNodes: readonly Node[];
}

/**
 * The nodes in the order React Flow tabs through them: each group, then the
 * boxes in it in the group's order, then the boxes in no group in their usual
 * order. A box in two groups is tabbed under the first. This is the order of
 * the array, which sets the DOM order; the drawing order is the `zIndex`.
 */
export function inTabOrder({
  groups,
  groupNodes,
  boxNodes,
}: TabOrderInput): Node[] {
  const boxById = new Map(boxNodes.map((box) => [box.id, box]));
  const groupById = new Map(groupNodes.map((node) => [node.id, node]));
  const taken = new Set<string>();
  const grouped = groups.flatMap((group) => {
    const boundary = groupById.get(groupNodeIdOf(group.id));
    if (boundary === undefined) return [];
    const members = group.nodeIds.flatMap((id) => {
      const box = boxById.get(id);
      if (box === undefined || taken.has(id)) return [];
      taken.add(id);
      return [box];
    });
    return [boundary, ...members];
  });
  return [...grouped, ...boxNodes.filter((box) => !taken.has(box.id))];
}
