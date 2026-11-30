import type { Node } from "@xyflow/react";
import type { DiagramGroup, DiagramMarks, DiagramNode } from "./diagram-model";
import { groupBoundsOf } from "./group-bounds";
import type { MeasuredSizes } from "./useMeasuredSizes";
import { toFlowGroup, type GroupFit } from "./to-react-flow";

/** A group and the rectangle that fits its boxes, before its layer is chosen. */
type FittedGroup = Omit<GroupFit, "zIndex">;

/** What the boundaries are drawn from. */
export interface FlowGroupsInput {
  readonly groups: readonly DiagramGroup[];
  /** The boxes, each at the position it's drawn at: a box being moved at its held one. */
  readonly nodes: readonly DiagramNode[];
  readonly sizes: MeasuredSizes;
  readonly marks: DiagramMarks;
}

/** The area of a boundary. */
function areaOf({ bounds }: FittedGroup): number {
  return bounds.width * bounds.height;
}

/**
 * The groups' boundaries as React Flow takes them, each fitted to its boxes.
 * The larger is drawn under the smaller where they overlap: the layers run
 * from the largest, at the bottom, up to -1, still under the boxes and the
 * arrows at 0. A group with no box on the canvas has no boundary.
 */
export function flowGroupsOf({
  groups,
  nodes,
  sizes,
  marks,
}: FlowGroupsInput): Node[] {
  const positions = new Map(nodes.map((n) => [n.id, n.position]));
  const fits = groups.flatMap((group): FittedGroup[] => {
    const bounds = groupBoundsOf({ nodeIds: group.nodeIds, positions, sizes });
    return bounds === undefined ? [] : [{ group, bounds }];
  });
  const largestFirst = [...fits].sort((a, b) => areaOf(b) - areaOf(a));
  return largestFirst.map((fit, rank) =>
    toFlowGroup({ ...fit, zIndex: rank - largestFirst.length }, marks),
  );
}
