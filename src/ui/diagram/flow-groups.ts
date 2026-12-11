import type { Node } from "@xyflow/react";
import type { DiagramGroup, DiagramMarks, DiagramNode } from "./diagram-model";
import {
  accountBoundsOf,
  groupBoundsOf,
  type AccountBoundsInput,
  type GroupBounds,
} from "./group-bounds";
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
  /** The same for a group that can't be moved, an account for now: no move sentence. */
  readonly fixedDescription: string | undefined;
  /** Whether a boundary can be dragged, which moves its group. */
  readonly movable: boolean;
}

/** The area of a boundary. */
function areaOf({ bounds }: FittedGroup): number {
  return bounds.width * bounds.height;
}

/** Every account is drawn under every visual group. */
function isAccount({ group }: FittedGroup): number {
  return group.kind === "account" ? 1 : 0;
}

/**
 * The layer of each group's boundary, by group id: every account under every
 * visual group, and within a kind from the largest, at the bottom, up to -1,
 * still under the boxes and the arrows at 0. A tie goes to the group later in
 * the list, so it's on top.
 */
function layersOf(fits: readonly FittedGroup[]): Map<string, number> {
  const largestFirst = [...fits].sort(
    (a, b) => isAccount(b) - isAccount(a) || areaOf(b) - areaOf(a),
  );
  return new Map(
    largestFirst.map((fit, rank) => [fit.group.id, rank - fits.length]),
  );
}

/**
 * The groups' boundaries as React Flow takes them, each fitted to its boxes,
 * in the order given. An account is drawn under every visual group, and
 * within a kind the larger under the smaller where they overlap, by
 * `zIndex`, not by position in the list. A group with no box on
 * the canvas has no boundary.
 */
export function flowGroupsOf(input: FlowGroupsInput): Node[] {
  const { marks, description, fixedDescription } = input;
  const fits = fittedGroupsOf(input);
  const layers = layersOf(fits);
  return fits.map((fit) => {
    // An account's boxes move on their own for now.
    const movable = input.movable && fit.group.kind === "visual";
    return toFlowGroup(
      {
        ...fit,
        zIndex: layers.get(fit.group.id) ?? -1,
        description: movable ? description : fixedDescription,
        movable,
      },
      marks,
    );
  });
}

/** Each group that has a box on the canvas, with the rectangle that fits it. */
function fittedGroupsOf({
  groups,
  nodes,
  sizes,
}: FlowGroupsInput): FittedGroup[] {
  const positions = new Map(nodes.map((n) => [n.id, n.position]));
  const visualGroups = groups
    .filter((g) => g.kind === "visual")
    .map((g) => g.nodeIds);
  return groups.flatMap((group): FittedGroup[] => {
    const fit = { nodeIds: group.nodeIds, positions, sizes };
    const bounds = BOUNDS_OF[group.kind]({ ...fit, visualGroups });
    if (bounds === undefined) return [];
    const memberCount = group.nodeIds.filter((id) => positions.has(id)).length;
    return [{ group, bounds, memberCount }];
  });
}

/** How each kind of boundary is fitted to its boxes. */
const BOUNDS_OF: Record<
  DiagramGroup["kind"],
  (input: AccountBoundsInput) => GroupBounds | undefined
> = {
  visual: groupBoundsOf,
  account: accountBoundsOf,
};
