import type {
  DiagramGroup,
  DiagramGroupMove,
  DiagramMove,
  DiagramPoint,
} from "./diagram-model";

/** Where each box being moved is drawn, by its id. */
export type HeldPositions = ReadonlyMap<string, DiagramPoint>;

/** What a box's move and a group's are reported to. */
export interface MoveReceivers {
  readonly onMove: ((move: DiagramMove) => void) | undefined;
  readonly onGroupMove: ((move: DiagramGroupMove) => void) | undefined;
}

/** A box's id, and where to draw it. */
export type Place = (id: string, position: DiagramPoint) => void;

/** Boxes, by id, and how far to move each from where it's drawn. */
export interface ShiftInput {
  readonly ids: readonly string[];
  readonly by: DiagramPoint;
}

export type Shift = (input: ShiftInput) => void;

/** What the moves, by drag and by key, read, draw with, and report to. */
export interface Moving {
  /** Where a box is drawn: where it's held, or where it's given. */
  readonly positionOf: (id: string) => DiagramPoint | undefined;
  readonly place: Place;
  readonly shift: Shift;
  readonly groups: readonly DiagramGroup[];
  readonly receivers: MoveReceivers;
}

export function plus(point: DiagramPoint, by: DiagramPoint): DiagramPoint {
  return { x: point.x + by.x, y: point.y + by.y };
}

/** How far `to` is from `from`. */
export function minus(to: DiagramPoint, from: DiagramPoint): DiagramPoint {
  return { x: to.x - from.x, y: to.y - from.y };
}
