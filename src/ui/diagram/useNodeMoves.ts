import type {
  Node,
  NodeChange,
  NodePositionChange,
  ReactFlowProps,
} from "@xyflow/react";
import { useCallback, useRef, useState } from "react";
import type { DiagramGroup, DiagramNode, DiagramPoint } from "./diagram-model";
import { groupIdOfNode, groupNodeIdOf } from "./group-node";
import {
  minus,
  plus,
  type HeldPositions,
  type MoveReceivers,
  type Moving,
  type Place,
  type Shift,
  type ShiftInput,
} from "./node-moving";
import { useKeyboardMoves, type KeyboardMoves } from "./useKeyboardMoves";

/** The props that let boxes and groups move. */
type MoveProps = Pick<
  ReactFlowProps,
  | "nodesDraggable"
  | "nodesFocusable"
  | "onNodesChange"
  | "onNodeDragStart"
  | "onNodeDragStop"
  | "onKeyDownCapture"
  | "onBlur"
>;

/** Where the moved boxes are drawn, and the props that move them. */
export interface NodeMoves {
  readonly positions: HeldPositions;
  readonly props: MoveProps;
}

/** The boxes and groups as given, and what each move is reported to. */
export interface NodeMovesInput extends MoveReceivers {
  readonly nodes: readonly DiagramNode[];
  readonly groups: readonly DiagramGroup[];
}

const NO_POSITIONS: HeldPositions = new Map();

/**
 * Lets boxes move, if `onMove` is given, and groups, if `onGroupMove` is. A
 * box follows the pointer while it's dragged, and a group's boxes follow its
 * boundary; the move is reported when the drag ends. A focused box or group
 * moves with the arrow keys, and a run of presses is reported once
 * (`useKeyboardMoves`), so either is one save. The canvas draws each moved
 * box where it was put until it's given new nodes, which should then hold
 * the move. A group's boundary fits its boxes, so it follows them.
 */
export function useNodeMoves(input: NodeMovesInput): NodeMoves {
  const { nodes, groups, onMove, onGroupMove } = input;
  const { positions, place, shift } = useHeldPositions(nodes);
  const positionOf = (id: string) =>
    positions.get(id) ?? nodes.find((node) => node.id === id)?.position;
  const receivers = { onMove, onGroupMove };
  const moving: Moving = { positionOf, place, shift, groups, receivers };
  const keys = useKeyboardMoves(moving);
  const groupDrag = useGroupDrag(moving);
  if (onMove === undefined && onGroupMove === undefined) {
    return { positions, props: { nodesDraggable: false } };
  }
  return {
    positions,
    props: {
      ...boxMoveProps(onMove),
      ...dragProps({ keys, groupDrag, place, onMove }),
      onKeyDownCapture: keys.onKeyDownCapture,
      onBlur: keys.onBlur,
    },
  };
}

/**
 * Whether boxes drag and take the focus: only if they can move. A group's
 * boundary says itself whether it drags.
 */
function boxMoveProps(
  onMove: NodeMovesInput["onMove"],
): Pick<MoveProps, "nodesDraggable" | "nodesFocusable"> {
  if (onMove === undefined) return { nodesDraggable: false };
  // A box takes the focus, so the arrow keys can move it, even on a canvas
  // that doesn't select.
  return { nodesDraggable: true, nodesFocusable: true };
}

/** The keys' held move, the group being dragged, and what draws and reports a box's drag. */
interface DragPropsInput {
  readonly keys: KeyboardMoves;
  readonly groupDrag: GroupDrag;
  readonly place: Place;
  readonly onMove: NodeMovesInput["onMove"];
}

/** The props that follow a drag, of a box or a group's boundary, and report it when it ends. */
function dragProps({
  keys,
  groupDrag,
  place,
  onMove,
}: DragPropsInput): Pick<
  MoveProps,
  "onNodesChange" | "onNodeDragStart" | "onNodeDragStop"
> {
  return {
    onNodesChange: (changes) => {
      placeDragged(groupDrag.follow(changes), place);
    },
    // Pressing the mouse on the focused box or group doesn't blur it, so a
    // held move would be reported after the drag's, putting it back. The
    // drag starts where the keys put it, so reporting first loses nothing.
    onNodeDragStart: (_event, node) => {
      keys.reportHeld();
      groupDrag.start(node);
    },
    onNodeDragStop: (_event, node) => {
      if (groupIdOfNode(node) !== undefined) {
        groupDrag.stop(node);
        return;
      }
      onMove?.({ id: node.id, position: node.position });
    },
  };
}

interface HeldPositionsState {
  readonly nodes: readonly DiagramNode[];
  readonly positions: HeldPositions;
}

interface HeldPositionsResult {
  readonly positions: HeldPositions;
  readonly place: Place;
  readonly shift: Shift;
}

/** The moved boxes' positions, forgotten when new nodes are given. */
function useHeldPositions(nodes: readonly DiagramNode[]): HeldPositionsResult {
  const [held, setHeld] = useState<HeldPositionsState>({
    nodes,
    positions: NO_POSITIONS,
  });
  // Starting again from new nodes, during render, as React's "adjusting
  // state when a prop changes" pattern does.
  if (held.nodes !== nodes) setHeld({ nodes, positions: NO_POSITIONS });
  const positions = held.nodes === nodes ? held.positions : NO_POSITIONS;
  const place = useCallback<Place>((id, position) => {
    setHeld(({ nodes: shown, positions: placed }) => ({
      nodes: shown,
      positions: new Map(placed).set(id, position),
    }));
  }, []);
  // From the state, not the render's positions, so presses faster than
  // renders each add their step.
  const shift = useCallback<Shift>((input) => {
    setHeld((state) => ({
      nodes: state.nodes,
      positions: shifted(state, input),
    }));
  }, []);
  return { positions, place, shift };
}

/** The held positions with each box in `ids` moved by `by` from where it's drawn. */
function shifted(
  state: HeldPositionsState,
  { ids, by }: ShiftInput,
): HeldPositions {
  const positions = new Map(state.positions);
  for (const id of ids) {
    const from =
      state.positions.get(id) ??
      state.nodes.find((node) => node.id === id)?.position;
    if (from !== undefined) positions.set(id, plus(from, by));
  }
  return positions;
}

/**
 * Draws each box React Flow is dragging where the pointer has it. Only
 * changes made while dragging count: React Flow reports a drag's end as a
 * change too, but `onNodeDragStop` reports that.
 */
function placeDragged(changes: readonly NodeChange[], place: Place): void {
  for (const change of changes) {
    if (change.type === "position" && change.dragging && change.position) {
      place(change.id, change.position);
    }
  }
}

/** A group being dragged: where its boundary started, and where each of its boxes did. */
interface GroupDragStart {
  readonly groupId: string;
  readonly from: DiagramPoint;
  readonly members: HeldPositions;
}

/** A group's drag, from its boundary's. */
interface GroupDrag {
  /** Notes where the group and its boxes start, if `node` is a group's boundary. */
  readonly start: (node: Node) => void;
  /**
   * Draws the dragged group's boxes as far from where they started as its
   * boundary has gone, and returns the other changes.
   */
  readonly follow: (changes: readonly NodeChange[]) => readonly NodeChange[];
  /** Reports the group's move: how far its boundary went. */
  readonly stop: (node: Node) => void;
}

/**
 * Moves a group's boxes with its boundary while it's dragged, and reports
 * the group's move once, when the drag ends. Each box is drawn at its start
 * plus the drag's offset, so the boundary, which fits the boxes, follows.
 */
function useGroupDrag(moving: Moving): GroupDrag {
  const dragging = useRef<GroupDragStart>(undefined);
  return {
    start: (node) => {
      dragging.current = groupDragStart(node, moving);
    },
    follow: (changes) => {
      const drag = dragging.current;
      if (drag === undefined) return changes;
      return followGroup({ drag, changes, place: moving.place });
    },
    stop: (node) => {
      const drag = dragging.current;
      dragging.current = undefined;
      if (drag === undefined) return;
      const offset = minus(node.position, drag.from);
      moving.receivers.onGroupMove?.({ groupId: drag.groupId, offset });
    },
  };
}

/** Where a dragged group and its boxes start, or undefined if `node` isn't a group's boundary. */
function groupDragStart(
  node: Node,
  { groups, positionOf }: Moving,
): GroupDragStart | undefined {
  const groupId = groupIdOfNode(node);
  const group = groups.find((g) => g.id === groupId);
  if (group === undefined) return undefined;
  const members = new Map<string, DiagramPoint>();
  for (const id of group.nodeIds) {
    const position = positionOf(id);
    if (position !== undefined) members.set(id, position);
  }
  return { groupId: group.id, from: node.position, members };
}

/** A group being dragged, React Flow's changes, and what draws its boxes. */
interface FollowGroupInput {
  readonly drag: GroupDragStart;
  readonly changes: readonly NodeChange[];
  readonly place: Place;
}

/**
 * Draws each of the group's boxes at its start plus the boundary's offset,
 * if the boundary was dragged, and returns the changes that aren't the
 * boundary's: its position is the boxes' to decide.
 */
function followGroup({
  drag,
  changes,
  place,
}: FollowGroupInput): readonly NodeChange[] {
  const boundaryId = groupNodeIdOf(drag.groupId);
  const isBoundary = (change: NodeChange): change is NodePositionChange =>
    change.type === "position" && change.id === boundaryId;
  for (const { dragging, position } of changes.filter(isBoundary)) {
    if (dragging !== true || position === undefined) continue;
    const offset = minus(position, drag.from);
    drag.members.forEach((start, id) => {
      place(id, plus(start, offset));
    });
  }
  return changes.filter((change) => !isBoundary(change));
}
