import { MarkerType, Position, type Edge, type Node } from "@xyflow/react";
import {
  isAmong,
  type DiagramEdge,
  type DiagramGroup,
  type DiagramItem,
  type DiagramMarks,
  type DiagramNode,
  type EdgeOffer,
} from "./diagram-model";
import type { GroupBounds } from "./group-bounds";
import { boxNameOf, groupNameOf } from "./accessible-names";
import {
  GROUP_BOUNDARY_CLASS,
  GROUP_ID_ATTRIBUTE,
  GROUP_NODE_TYPE,
  groupDescriptionIdOf,
  groupNodeIdOf,
} from "./group-node";
import { CallNumbersLabel } from "./CallNumbersLabel";
import { NodeCard } from "./NodeCard";
import { OFFER_EDGE_TYPE } from "./OfferEdge";

/**
 * The class on a box or an arrow on the marked path, which
 * Diagram.module.css draws apart from the selection.
 */
export const ON_PATH_CLASS = "on-path";

/**
 * The class on a box or an arrow off a marked path, which Diagram.module.css
 * fades.
 */
export const FADED_CLASS = "faded";

/** A node's or an edge's class, as React Flow takes it. */
type ItemClass = Pick<Node, "className">;

/**
 * The path class if `item` is on the path, the faded class if there is a
 * path and it isn't on it, and no class if there's no path.
 */
function pathClassOf(marks: DiagramMarks, item: DiagramItem): ItemClass {
  if (marks.path.length === 0) return {};
  return { className: isAmong(marks.path, item) ? ON_PATH_CLASS : FADED_CLASS };
}

/**
 * The label of an edge's call numbers, "1, 4", or no label for none. A call
 * with marks (a shield, a chip) gets them beside its number.
 */
function numbersLabelOf(
  marks: DiagramMarks,
  edge: DiagramEdge,
): Pick<Edge, "label"> {
  const calls = marks.numbers.find((n) => n.edgeId === edge.id)?.calls;
  if (calls === undefined) return {};
  const marked = calls.some(
    (c) => c.authorizer || c.cache !== undefined || c.problem === true,
  );
  if (!marked) return { label: calls.map((c) => c.number).join(", ") };
  return { label: <CallNumbersLabel calls={calls} /> };
}

/**
 * A node as React Flow takes it: its card is rendered inside the box. Arrows
 * leave from the right and arrive on the left, since layouts run left to
 * right, from the entry point to the data stores. React Flow marks a selected
 * node with its `selected` class, which Diagram.module.css rings; a node on
 * the path has the path class too.
 */
export function toFlowNode(node: DiagramNode, marks: DiagramMarks): Node {
  const item = { kind: "node", id: node.id } as const;
  return {
    id: node.id,
    position: { x: node.position.x, y: node.position.y },
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    selected: isAmong(marks.selected, item),
    ariaLabel: boxNameOf(node),
    ...pathClassOf(marks, item),
    data: {
      label: (
        <NodeCard
          node={node}
          problem={marks.problems?.find((p) => p.nodeId === node.id)?.text}
        />
      ),
    },
  };
}

/** A group's boundary, fitted to its boxes, and how far down it's drawn. */
export interface GroupFit {
  readonly group: DiagramGroup;
  readonly bounds: GroupBounds;
  /**
   * The boundary's `zIndex`, below the boxes and the arrows (which are at 0,
   * the arrows over the boxes); a smaller boundary is higher than the larger
   * one it overlaps.
   */
  readonly zIndex: number;
  /** How many of the group's boxes are on the canvas, said in its accessible name. */
  readonly memberCount: number;
  /**
   * What a screen reader is told to do with the group; undefined if it can't
   * be selected, which leaves it inert.
   */
  readonly description: string | undefined;
  /** Whether the boundary can be dragged, which moves the group's boxes with it. */
  readonly movable: boolean;
}

/** The attribute that names the group, which React Flow's `domAttributes` type doesn't know as a `data-` name. */
function groupIdAttributeOf(groupId: string): Record<string, string> {
  return { [GROUP_ID_ATTRIBUTE]: groupId };
}

/** The parts of a group's node that depend on whether it can be selected. */
type GroupAccess = Pick<
  Node,
  "focusable" | "ariaLabel" | "domAttributes" | "data"
>;

/**
 * What a group's node is to the keyboard and a screen reader. One that can't
 * be selected is hidden from them; one that can takes a tab stop, is named
 * with its box count, and is described by its own text, not a box's.
 */
function accessOf({ group, memberCount, description }: GroupFit): GroupAccess {
  const data = {
    groupId: group.id,
    label: group.label,
    kind: group.kind,
    overReserved: group.overReserved === true,
    status: group.status,
    description,
  };
  if (description === undefined) {
    return { focusable: false, domAttributes: { "aria-hidden": true }, data };
  }
  return {
    focusable: true,
    ariaLabel: groupNameOf({
      label: group.label,
      kind: group.kind,
      memberCount,
    }),
    domAttributes: {
      ...groupIdAttributeOf(group.id),
      "aria-describedby": groupDescriptionIdOf(group.id),
    },
    data,
  };
}

/**
 * A group's boundary as React Flow takes it: our own node type, placed and
 * sized to the bounds, behind everything. It can't be connected, and is
 * dragged only when `movable`, which the canvas turns into a move of the
 * group's boxes. A click on it is reported by the canvas, and when it can be
 * selected it is a tab stop (see `accessOf`). It has the `selected` class
 * when the group is selected, and never takes the path or faded class.
 */
export function toFlowGroup(fit: GroupFit, marks: DiagramMarks): Node {
  const { group, bounds, zIndex, movable } = fit;
  return {
    id: groupNodeIdOf(group.id),
    type: GROUP_NODE_TYPE,
    className: GROUP_BOUNDARY_CLASS,
    position: { x: bounds.x, y: bounds.y },
    width: bounds.width,
    height: bounds.height,
    zIndex,
    selected: isAmong(marks.selected, { kind: "group", id: group.id }),
    draggable: movable,
    selectable: false,
    connectable: false,
    deletable: false,
    ...accessOf(fit),
  };
}

/**
 * An edge as React Flow takes it, with an arrowhead at the target. A
 * selected edge has the `selected` class, which Diagram.module.css thickens;
 * an edge on the path has the path class too, and one off a path the faded
 * class. An edge that carries calls is labeled with their numbers.
 */
export function toFlowEdge(edge: DiagramEdge, marks: DiagramMarks): Edge {
  const item = { kind: "edge", id: edge.id } as const;
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    markerEnd: { type: MarkerType.ArrowClosed },
    selected: isAmong(marks.selected, item),
    ...pathClassOf(marks, item),
    ...numbersLabelOf(marks, edge),
  };
}

/**
 * The edge as React Flow draws it with its offer: the offer edge, which
 * puts the offer's button at its middle. An edge with no offer is as it was.
 */
export function withOffer(edge: Edge, offer: EdgeOffer | undefined): Edge {
  if (offer === undefined) return edge;
  return { ...edge, type: OFFER_EDGE_TYPE, data: { offer } };
}
