import type { ReactFlowProps } from "@xyflow/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
} from "react";
import type { KindHandlers } from "../../domain/shared/kind-handlers";
import { dispatchKind } from "../shared/kind-dispatch";
import type {
  DiagramGroupMove,
  DiagramMove,
  DiagramPoint,
} from "./diagram-model";
import { groupNodeIdOf } from "./group-node";
import { plus, type MoveReceivers, type Moving } from "./node-moving";
import { groupIdOf, nodeIdOf } from "./node-id-of";

/** How far one arrow key press moves a box or a group, as React Flow's own does. */
const ARROW_STEP_PX = 5;
/** Shift and an arrow key moves a box or a group this many steps. */
const SHIFT_STEPS = 4;
/** A run of arrow key presses reports its move once the keys stop this long. */
export const KEYBOARD_MOVE_PAUSE_MS = 500;

/** Which way each arrow key moves a box, in steps. */
const ARROW_DIRECTIONS: Readonly<Record<string, DiagramPoint>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** No distance at all. */
const NO_OFFSET: DiagramPoint = { x: 0, y: 0 };

/** The keys' props, and how a drag reports their held move first. */
export interface KeyboardMoves extends Pick<
  ReactFlowProps,
  "onKeyDownCapture" | "onBlur"
> {
  /** Reports the held move now, if there is one. */
  readonly reportHeld: () => void;
}

/**
 * The arrow keys' moves of a focused box or group, held until the keys
 * pause, the box or group loses the focus, or a drag starts.
 */
export function useKeyboardMoves(moving: Moving): KeyboardMoves {
  const held = useHeldMove(moving.receivers);
  return {
    // In the capture phase, so the box's own handler never sees the key:
    // React Flow moves its selected box itself, and interrupts the screen
    // reader with a message giving the place the box left.
    onKeyDownCapture: (event) => {
      const move = keyMoveOf({ event, moving, held: held.current() });
      if (move === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      move.draw();
      held.hold(move.held);
    },
    onBlur: (event) => {
      const current = held.current();
      if (current === undefined) return;
      if (nodeIdOf(event.target) === heldNodeIdOf(current)) held.report();
    },
    reportHeld: held.report,
  };
}

/** A box's move, held until the keys pause. */
interface HeldBoxMove {
  readonly kind: "node";
  readonly move: DiagramMove;
}

/** A group's move, held until the keys pause. */
interface HeldGroupMove {
  readonly kind: "group";
  readonly move: DiagramGroupMove;
}

/** The move the arrow keys hold: a box's or a group's. */
type HeldItemMove = HeldBoxMove | HeldGroupMove;

/** Who each kind of held move is reported to. */
const REPORTS: KindHandlers<HeldItemMove, (to: MoveReceivers) => void> = {
  node:
    ({ move }) =>
    (to) => {
      to.onMove?.(move);
    },
  group:
    ({ move }) =>
    (to) => {
      to.onGroupMove?.(move);
    },
};

/** The React Flow node each kind of held move was pressed on, which a blur is traced back to. */
const HELD_NODE_IDS: KindHandlers<HeldItemMove, string> = {
  node: ({ move }) => move.id,
  group: ({ move }) => groupNodeIdOf(move.groupId),
};

function heldNodeIdOf(held: HeldItemMove): string {
  return dispatchKind(HELD_NODE_IDS, held);
}

/** A move held until a pause, and how to report it sooner. */
interface HeldMove {
  /** The move held, if any. */
  readonly current: () => HeldItemMove | undefined;
  /**
   * Holds `move`, and reports it after a pause. A held move on another box
   * or group is reported first; one on the same is replaced.
   */
  readonly hold: (move: HeldItemMove) => void;
  /** Reports the held move now, if there is one. */
  readonly report: () => void;
}

/**
 * One move, a box's or a group's, held for its receiver and reported
 * `KEYBOARD_MOVE_PAUSE_MS` after the last `hold`, when `report` is called,
 * or when the canvas goes, as when the user leaves the project.
 */
function useHeldMove(receivers: MoveReceivers): HeldMove {
  const pending = useRef<HeldItemMove>(undefined);
  const timer = useRef<number>(undefined);
  // The latest receivers, so a held move is reported to them, and new ones
  // each render don't report the move early.
  const reportTo = useRef(receivers);
  useLayoutEffect(() => {
    reportTo.current = receivers;
  });
  const report = useCallback(() => {
    window.clearTimeout(timer.current);
    const move = pending.current;
    pending.current = undefined;
    if (move !== undefined) dispatchKind(REPORTS, move)(reportTo.current);
  }, []);
  useEffect(() => report, [report]);
  const hold = useCallback(
    (move: HeldItemMove) => {
      // A move on another box or group would replace this one unsaved.
      const held = pending.current;
      if (held !== undefined && heldNodeIdOf(held) !== heldNodeIdOf(move)) {
        report();
      }
      pending.current = move;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(report, KEYBOARD_MOVE_PAUSE_MS);
    },
    [report],
  );
  const current = useCallback(() => pending.current, []);
  return { current, hold, report };
}

/** A key press, what it can move, and the move already held. */
interface KeyMoveInput {
  readonly event: KeyboardEvent;
  readonly moving: Moving;
  /** The move held, which a press on the same box or group adds to. */
  readonly held: HeldItemMove | undefined;
}

/** A key press that moves, and the distance one press of its arrow key goes. */
interface ArrowPress extends KeyMoveInput {
  readonly step: DiagramPoint;
}

/** What a press moves: the move to hold, and how to draw it now. */
interface KeyMove {
  readonly held: HeldItemMove;
  readonly draw: () => void;
}

/**
 * What an arrow key moves: the group whose boundary it's pressed on, or the
 * box, if that can move. Undefined for any other key.
 */
function keyMoveOf(input: KeyMoveInput): KeyMove | undefined {
  const step = arrowStepOf(input.event);
  if (step === undefined) return undefined;
  const press: ArrowPress = { ...input, step };
  return groupKeyMove(press) ?? boxKeyMove(press);
}

/** How far an arrow key moves, Shift's steps included, or undefined for any other key. */
function arrowStepOf(event: KeyboardEvent): DiagramPoint | undefined {
  const direction = ARROW_DIRECTIONS[event.key];
  if (direction === undefined) return undefined;
  const stepPx = ARROW_STEP_PX * (event.shiftKey ? SHIFT_STEPS : 1);
  return { x: direction.x * stepPx, y: direction.y * stepPx };
}

/** The box's move, from where it's held or drawn, if it's pressed on a box that can move. */
function boxKeyMove({
  event,
  moving,
  held,
  step,
}: ArrowPress): KeyMove | undefined {
  const id = nodeIdOf(event.target);
  if (id === undefined || moving.receivers.onMove === undefined) {
    return undefined;
  }
  const from = heldPositionOf(held, id) ?? moving.positionOf(id);
  if (from === undefined) return undefined;
  const position = plus(from, step);
  return {
    held: { kind: "node", move: { id, position } },
    draw: () => {
      moving.place(id, position);
    },
  };
}

/** Where the held move puts the box, if it's the box's. */
function heldPositionOf(
  held: HeldItemMove | undefined,
  id: string,
): DiagramPoint | undefined {
  if (held?.kind !== "node" || held.move.id !== id) return undefined;
  return held.move.position;
}

/**
 * The group's move, a step further than its held one, if it's pressed on
 * a group that can move. Its boxes each move one step from where they're
 * drawn.
 */
function groupKeyMove({
  event,
  moving,
  held,
  step,
}: ArrowPress): KeyMove | undefined {
  const groupId = groupIdOf(event.target);
  const group = moving.groups.find((g) => g.id === groupId);
  if (group === undefined || moving.receivers.onGroupMove === undefined) {
    return undefined;
  }
  const offset = plus(heldOffsetOf(held, group.id), step);
  return {
    held: { kind: "group", move: { groupId: group.id, offset } },
    draw: () => {
      moving.shift({ ids: group.nodeIds, by: step });
    },
  };
}

/** How far the held move takes the group, if it's the group's; else none. */
function heldOffsetOf(
  held: HeldItemMove | undefined,
  groupId: string,
): DiagramPoint {
  if (held?.kind !== "group" || held.move.groupId !== groupId) {
    return NO_OFFSET;
  }
  return held.move.offset;
}
