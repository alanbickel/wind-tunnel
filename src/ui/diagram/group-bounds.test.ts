import { describe, expect, it } from "vitest";
import {
  ACCOUNT_MARGIN_PX,
  GROUP_MARGIN_PX,
  GROUP_NAME_BAND_PX,
  UNMEASURED_BOX_HEIGHT_PX,
  UNMEASURED_BOX_WIDTH_PX,
  accountBoundsOf,
  groupBoundsOf,
} from "./group-bounds";

const positions = new Map([
  ["a", { x: 100, y: 200 }],
  ["b", { x: 400, y: 300 }],
]);

describe("groupBoundsOf", () => {
  // Fails if the margin or the name band is left out of the rectangle.
  it("puts a margin round the boxes and a name band above them", () => {
    const sizes = new Map([["a", { width: 200, height: 60 }]]);
    expect(groupBoundsOf({ nodeIds: ["a"], positions, sizes })).toEqual({
      x: 100 - GROUP_MARGIN_PX,
      y: 200 - GROUP_MARGIN_PX - GROUP_NAME_BAND_PX,
      width: 200 + 2 * GROUP_MARGIN_PX,
      height: 60 + 2 * GROUP_MARGIN_PX + GROUP_NAME_BAND_PX,
    });
  });

  // Fails if the rectangle fits only the first box, or ignores a box's size.
  it("spans every box, to the far edge of the farthest", () => {
    const sizes = new Map([
      ["a", { width: 200, height: 60 }],
      ["b", { width: 220, height: 90 }],
    ]);
    expect(groupBoundsOf({ nodeIds: ["a", "b"], positions, sizes })).toEqual({
      x: 84,
      y: 158,
      width: 620 - 100 + 32,
      height: 390 - 200 + 32 + GROUP_NAME_BAND_PX,
    });
  });

  // Fails if a box that hasn't been measured is left out or measured as zero.
  it("takes a box that hasn't been measured at its unmeasured size", () => {
    const bounds = groupBoundsOf({
      nodeIds: ["a"],
      positions,
      sizes: new Map(),
    });
    expect(bounds?.width).toBe(UNMEASURED_BOX_WIDTH_PX + 2 * GROUP_MARGIN_PX);
    expect(bounds?.height).toBe(
      UNMEASURED_BOX_HEIGHT_PX + 2 * GROUP_MARGIN_PX + GROUP_NAME_BAND_PX,
    );
  });

  // Fails if a box that isn't on the canvas stretches the boundary to NaN or zero.
  it("leaves out a box that isn't on the canvas", () => {
    const only = groupBoundsOf({
      nodeIds: ["a"],
      positions,
      sizes: new Map(),
    });
    const withGhost = groupBoundsOf({
      nodeIds: ["a", "ghost"],
      positions,
      sizes: new Map(),
    });
    expect(withGhost).toEqual(only);
  });

  // Fails if a group with no box on the canvas still gets a rectangle.
  it("has no boundary when none of its boxes is on the canvas", () => {
    expect(
      groupBoundsOf({ nodeIds: ["ghost"], positions, sizes: new Map() }),
    ).toBeUndefined();
  });

  // Fails if the boundary's corner doesn't come from the position it's given.
  it("follows the position it's given for a box", () => {
    const moved = new Map([["a", { x: 500, y: 200 }]]);
    const bounds = groupBoundsOf({
      nodeIds: ["a"],
      positions: moved,
      sizes: new Map(),
    });
    expect(bounds?.x).toBe(500 - GROUP_MARGIN_PX);
  });
});

describe("accountBoundsOf", () => {
  const sizes = new Map([
    ["a", { width: 200, height: 60 }],
    ["b", { width: 220, height: 90 }],
  ]);
  const account = { nodeIds: ["a", "b"], positions, sizes };
  const ownMargin = GROUP_MARGIN_PX + ACCOUNT_MARGIN_PX;

  // Fails if the account takes its own margin only, not a visual group's margin plus its own, or leaves out its band.
  it("fits its boxes with a visual group's margin, its own, and a band", () => {
    expect(accountBoundsOf({ ...account, visualGroups: [] })).toEqual({
      x: 100 - ownMargin,
      y: 200 - ownMargin - GROUP_NAME_BAND_PX,
      width: 620 - 100 + 2 * ownMargin,
      height: 390 - 200 + 2 * ownMargin + GROUP_NAME_BAND_PX,
    });
  });

  // Fails if a visual group whose members are all in the account isn't nested inside it.
  it("nests round a visual group whose members are all in it", () => {
    const bounds = accountBoundsOf({ ...account, visualGroups: [["a"]] });
    const group = groupBoundsOf({ nodeIds: ["a"], positions, sizes });
    expect(bounds?.y).toBe(
      (group?.y ?? 0) - ACCOUNT_MARGIN_PX - GROUP_NAME_BAND_PX,
    );
  });

  // Fails if a visual group that's only partly in the account stretches its boundary.
  it("ignores a visual group that's only partly in it", () => {
    const alone = accountBoundsOf({ ...account, visualGroups: [] });
    const crossed = accountBoundsOf({ ...account, visualGroups: [["a", "c"]] });
    expect(crossed).toEqual(alone);
  });

  // Fails if an account with nothing on the canvas gets a boundary.
  it("has no boundary when none of its boxes is on the canvas", () => {
    expect(
      accountBoundsOf({ nodeIds: ["z"], positions, sizes, visualGroups: [] }),
    ).toBeUndefined();
  });
});
