import type { Node } from "@xyflow/react";
import type { DiagramGroup, DiagramMarks, DiagramNode } from "./diagram-model";
import { groupBoundsOf } from "./group-bounds";
import type { MeasuredSizes } from "./useMeasuredSizes";
import { toFlowGroup, type GroupFit } from "./to-react-flow";

/** A group and the rectangle that fits its boxes, before its layer is chosen. */
type FittedGroup = Omit<GroupFit, "zIndex" | "description" | "movable">;

/** What the boundaries are drawn from. */
export interface FlowGroupsInput {
  readonly groups: readonly DiagramGroup[];
  /** The boxes, each at the position it's drawn at: a box being moved at its held one. */
  readonly nodes: readonly DiagramNode[];
  readonly sizes: MeasuredSizes;
  readonly marks: DiagramMarks;
  /** What a screen reader is told to do with a group; undefined if groups can't be selected. */
  readonly description: string | undefined;
  /** Whether a boundary can be dragged, which moves its group. */
  readonly movable: boolean;
}

/** The area of a boundary. */
function areaOf({ bounds }: FittedGroup): number {
  return bounds.width * bounds.height;
}

/**
 * The layer of each group's boundary, by group id: from the largest, at the
 * bottom, up to -1, still under the boxes and the arrows at 0. A tie goes to
 * the group later in the layout, which is later in Tab order, so it's on top.
 */
function layersOf(fits: readonly FittedGroup[]): Map<string, number> {
  const largestFirst = [...fits].sort((a, b) => areaOf(b) - areaOf(a));
  return new Map(
    largestFirst.map((fit, rank) => [fit.group.id, rank - fits.length]),
  );
}

/**
 * The groups' boundaries as React Flow takes them, each fitted to its boxes,
 * in the layout's order. The larger is drawn under the smaller where they
 * overlap, by `zIndex`, not by position in the list. A group with no box on
 * the canvas has no boundary.
 */
export function flowGroupsOf({
  groups,
  nodes,
  sizes,
  marks,
  description,
  movable,
}: FlowGroupsInput): Node[] {
  const positions = new Map(nodes.map((n) => [n.id, n.position]));
  const fits = groups.flatMap((group): FittedGroup[] => {
    const bounds = groupBoundsOf({ nodeIds: group.nodeIds, positions, sizes });
    if (bounds === undefined) return [];
    const memberCount = group.nodeIds.filter((id) => positions.has(id)).length;
    return [{ group, bounds, memberCount }];
  });
  const layers = layersOf(fits);
  return fits.map((fit) =>
    toFlowGroup(
      {
        ...fit,
        zIndex: layers.get(fit.group.id) ?? -1,
        description,
        movable,
      },
      marks,
    ),
  );
}
