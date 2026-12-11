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
 * The nodes in the order React Flow tabs through them: every account, in
 * order, then each visual group followed by the boxes in it in the group's
 * order, then the boxes in no group in their usual order. A box in two
 * visual groups is tabbed under the first; an account takes no boxes with it. This is the order of
 * the array, which sets the DOM order; the drawing order is the `zIndex`.
 */
export function inTabOrder({
  groups,
  groupNodes,
  boxNodes,
}: TabOrderInput): Node[] {
  const boundaries = new Map(groupNodes.map((node) => [node.id, node]));
  const boundaryOf = (group: DiagramGroup): Node[] => {
    const boundary = boundaries.get(groupNodeIdOf(group.id));
    return boundary === undefined ? [] : [boundary];
  };
  const accounts = groups.filter((g) => g.kind === "account");
  const visual = groups.filter((g) => g.kind === "visual");
  const taken = new Set<string>();
  const grouped = visual.flatMap((group) => {
    const [boundary] = boundaryOf(group);
    if (boundary === undefined) return [];
    return [boundary, ...membersOf(group, { boxNodes, taken })];
  });
  return [
    ...accounts.flatMap(boundaryOf),
    ...grouped,
    ...boxNodes.filter((box) => !taken.has(box.id)),
  ];
}

/** The boxes and the ids already tabbed under an earlier group. */
interface MembersContext {
  readonly boxNodes: readonly Node[];
  readonly taken: Set<string>;
}

/** The group's boxes not yet tabbed under another, in the group's order; they're now taken. */
function membersOf(
  group: DiagramGroup,
  { boxNodes, taken }: MembersContext,
): Node[] {
  const boxById = new Map(boxNodes.map((box) => [box.id, box]));
  return group.nodeIds.flatMap((id) => {
    const box = boxById.get(id);
    if (box === undefined || taken.has(id)) return [];
    taken.add(id);
    return [box];
  });
}
