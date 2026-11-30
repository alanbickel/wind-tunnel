import type { DiagramPoint } from "./diagram-model";
import type { MeasuredSizes } from "./useMeasuredSizes";

/** The space between a group's boundary and the boxes in it, on every side. */
export const GROUP_MARGIN_PX = 16;

/** The band above the boxes that holds the group's name. */
export const GROUP_NAME_BAND_PX = 26;

/**
 * A box's size until React Flow has measured it: --node-card-width (13rem)
 * wide, and about as tall as a card with its padding. The boundary is
 * corrected as soon as the measurement arrives.
 */
export const UNMEASURED_BOX_WIDTH_PX = 208;
export const UNMEASURED_BOX_HEIGHT_PX = 80;

/** A rectangle on the canvas: its top left, and its size. */
export interface GroupBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What a group's boundary is fitted to. */
export interface GroupBoundsInput {
  /** The boxes in the group, by id. */
  readonly nodeIds: readonly string[];
  /** Where each box is now, a box being moved at its held position. */
  readonly positions: ReadonlyMap<string, DiagramPoint>;
  /** Each box's measured size; a box not in it is taken at its unmeasured size. */
  readonly sizes: MeasuredSizes;
}

/** A box's corners: its top left, and its bottom right. */
interface BoxCorners {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * The rectangle that fits a group's boxes: a margin round them, and a band
 * above for the name (the mock's `groupHtml`). Boxes that aren't on the
 * canvas are left out; a group with none has no boundary.
 */
export function groupBoundsOf(
  input: GroupBoundsInput,
): GroupBounds | undefined {
  const boxes = input.nodeIds.flatMap((id) => cornersOf(id, input));
  if (boxes.length === 0) return undefined;
  const left = Math.min(...boxes.map((b) => b.left)) - GROUP_MARGIN_PX;
  const top =
    Math.min(...boxes.map((b) => b.top)) - GROUP_MARGIN_PX - GROUP_NAME_BAND_PX;
  const right = Math.max(...boxes.map((b) => b.right)) + GROUP_MARGIN_PX;
  const bottom = Math.max(...boxes.map((b) => b.bottom)) + GROUP_MARGIN_PX;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The box's corners, or none if it isn't on the canvas. */
function cornersOf(
  id: string,
  { positions, sizes }: GroupBoundsInput,
): BoxCorners[] {
  const position = positions.get(id);
  if (position === undefined) return [];
  const width = sizes.get(id)?.width ?? UNMEASURED_BOX_WIDTH_PX;
  const height = sizes.get(id)?.height ?? UNMEASURED_BOX_HEIGHT_PX;
  return [
    {
      left: position.x,
      top: position.y,
      right: position.x + width,
      bottom: position.y + height,
    },
  ];
}
