// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiagramCanvas } from "./DiagramCanvas";
import type {
  DiagramContent,
  DiagramGroupMove,
  DiagramMove,
} from "./diagram-model";
import { dragNode, mouse } from "./testing/drag-node";
import { stubDiagramBrowserApis } from "./testing/stub-diagram-browser-apis";
import { KEYBOARD_MOVE_PAUSE_MS } from "./useKeyboardMoves";

const box = (id: string, x: number) => ({
  id,
  label: id,
  caption: "Lambda",
  icon: "lambda",
  position: { x, y: 0 },
});

// Group "auth" holds a and b; z is in none.
const content: DiagramContent = {
  nodes: [box("a", 0), box("b", 300), box("z", 900)],
  edges: [],
  groups: [{ id: "auth", label: "auth", kind: "visual", nodeIds: ["a", "b"] }],
};

// As `content`, with group "outer" holding all of "auth" and z as well.
const nested: DiagramContent = {
  ...content,
  groups: [
    ...content.groups,
    { id: "outer", label: "outer", kind: "visual", nodeIds: ["a", "b", "z"] },
  ],
};

/** What the canvas draws, and what it reports. */
interface RenderInput {
  readonly drawing?: DiagramContent;
  readonly onGroupMove?: (move: DiagramGroupMove) => void;
  readonly onMove?: (move: DiagramMove) => void;
}

function renderCanvas({
  drawing = content,
  onGroupMove,
  onMove,
}: RenderInput = {}): void {
  render(
    <div style={{ width: 800, height: 400 }}>
      <DiagramCanvas
        content={drawing}
        onSelect={vi.fn()}
        onMove={onMove}
        onGroupMove={onGroupMove}
      />
    </div>,
  );
}

function node(id: string): HTMLElement {
  const found = document.querySelector(`.react-flow__node[data-id="${id}"]`);
  if (!(found instanceof HTMLElement)) throw new Error(`no node ${id}`);
  return found;
}

function boundary(groupId = "auth"): HTMLElement {
  return node(`group-boundary:${groupId}`);
}

/** Where each box is drawn, by its transform. */
function drawn(): string[] {
  return ["a", "b", "z"].map((id) => node(id).style.transform);
}

function press(target: HTMLElement, key: string, shiftKey = false): void {
  fireEvent.keyDown(target, { key, shiftKey });
}

/** Waits out the pause after the arrow keys, which reports their move. */
function pause(): void {
  act(() => {
    vi.advanceTimersByTime(KEYBOARD_MOVE_PAUSE_MS);
  });
}

describe("DiagramCanvas's group moves", () => {
  beforeEach(() => {
    stubDiagramBrowserApis();
  });
  afterEach(async () => {
    cleanup();
    vi.useRealTimers();
    // After a drag, d3-drag swallows the window's next click until a
    // zero-delay timeout; let it run, or the next test's click is lost.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

  // Fails if a group's boxes don't follow its boundary while it's dragged,
  // a box outside it does, the move is reported before the drag ends or
  // more than once, or its offset isn't the drag's.
  it("moves the group's boxes with a drag, and reports the drag's offset once", () => {
    const onGroupMove = vi.fn();
    const onMove = vi.fn();
    renderCanvas({ onGroupMove, onMove });

    mouse({ target: boundary(), type: "mouseDown", point: [10, 10] });
    mouse({ target: document, type: "mouseMove", point: [12, 10] });
    mouse({ target: document, type: "mouseMove", point: [52, 40] });
    expect(drawn()).toEqual([
      "translate(40px,30px)",
      "translate(340px,30px)",
      "translate(900px,0px)",
    ]);
    expect(onGroupMove).not.toHaveBeenCalled();
    mouse({ target: document, type: "mouseUp", point: [52, 40] });

    expect(onGroupMove.mock.calls).toEqual([
      [{ groupId: "auth", offset: { x: 40, y: 30 } }],
    ]);
    expect(onMove).not.toHaveBeenCalled();
  });

  // Fails if dragging a group that holds another leaves out the boxes it
  // holds only through the inner group or its own, or reports the move for
  // the inner group as well.
  it("moves every box of an outer group, the inner group's included", () => {
    const onGroupMove = vi.fn();
    renderCanvas({ drawing: nested, onGroupMove });

    dragNode({ box: boundary("outer"), by: [40, 30] });

    expect(drawn()).toEqual([
      "translate(40px,30px)",
      "translate(340px,30px)",
      "translate(940px,30px)",
    ]);
    expect(onGroupMove.mock.calls).toEqual([
      [{ groupId: "outer", offset: { x: 40, y: 30 } }],
    ]);
  });

  // Fails if dragging an inner group moves the boxes of a group that holds
  // it, as it would if the drag placed the boxes of every group holding a
  // dragged box.
  it("moves only an inner group's own boxes when it's dragged", () => {
    const onGroupMove = vi.fn();
    renderCanvas({ drawing: nested, onGroupMove });

    dragNode({ box: boundary("auth"), by: [40, 30] });

    expect(drawn()).toEqual([
      "translate(40px,30px)",
      "translate(340px,30px)",
      "translate(900px,0px)",
    ]);
    expect(onGroupMove.mock.calls).toEqual([
      [{ groupId: "auth", offset: { x: 40, y: 30 } }],
    ]);
  });

  // Fails if the boundary isn't drawn round its boxes' new places while
  // they're dragged, so it would be left behind.
  it("draws the boundary where its boxes are dragged", () => {
    renderCanvas({ onGroupMove: vi.fn() });
    // Round a at 0,0, with the margin and the name band above it.
    expect(boundary().style.transform).toBe("translate(-16px,-42px)");

    dragNode({ box: boundary(), by: [40, 30] });

    expect(boundary().style.transform).toBe("translate(24px,-12px)");
  });

  // Fails if each press reports a move, so a run would be several saves
  // and undo steps, or the run isn't reported once the keys pause, or the
  // boxes don't move while the keys are pressed.
  it("reports a run of arrow key presses on a group once, when the keys pause", () => {
    const onGroupMove = vi.fn();
    renderCanvas({ onGroupMove });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    press(boundary(), "ArrowRight");
    press(boundary(), "ArrowRight");
    press(boundary(), "ArrowDown", true);
    expect(drawn()).toEqual([
      "translate(10px,20px)",
      "translate(310px,20px)",
      "translate(900px,0px)",
    ]);
    act(() => {
      vi.advanceTimersByTime(KEYBOARD_MOVE_PAUSE_MS - 1);
    });
    expect(onGroupMove).not.toHaveBeenCalled();
    pause();

    expect(onGroupMove.mock.calls).toEqual([
      [{ groupId: "auth", offset: { x: 10, y: 20 } }],
    ]);
  });

  // Fails if a group that loses the focus keeps its move until the pause,
  // so a move then a click elsewhere could save after what the click did.
  it("reports the arrow keys' move when the group loses the focus", () => {
    const onGroupMove = vi.fn();
    renderCanvas({ onGroupMove });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    press(boundary(), "ArrowLeft");
    fireEvent.blur(boundary());

    expect(onGroupMove.mock.calls).toEqual([
      [{ groupId: "auth", offset: { x: -5, y: 0 } }],
    ]);
  });

  // Fails if a press on a box drops the group's held move without reporting
  // it, so the group's boxes would be drawn moved but never saved.
  it("reports a group's held move before a press on one of its boxes", () => {
    const onGroupMove = vi.fn();
    const onMove = vi.fn();
    renderCanvas({ onGroupMove, onMove });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    press(boundary(), "ArrowRight");
    press(node("a"), "ArrowRight");
    pause();

    expect(onGroupMove.mock.calls).toEqual([
      [{ groupId: "auth", offset: { x: 5, y: 0 } }],
    ]);
    expect(onMove.mock.calls).toEqual([
      [{ id: "a", position: { x: 10, y: 0 } }],
    ]);
  });

  // Fails if a drag doesn't report the keys' held move when it starts: the
  // pause would report it after the drag's, putting the group back.
  it("reports the arrow keys' move before a drag, so the drag's stays", () => {
    const onGroupMove = vi.fn();
    renderCanvas({ onGroupMove });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    press(boundary(), "ArrowRight");
    dragNode({ box: boundary(), by: [40, 60] });
    pause();

    expect(onGroupMove.mock.calls).toEqual([
      [{ groupId: "auth", offset: { x: 5, y: 0 } }],
      [{ groupId: "auth", offset: { x: 40, y: 60 } }],
    ]);
  });

  // Fails if a canvas without onGroupMove lets a group be dragged or moved
  // with the keys, or its boxes lose their own moves: nothing would save
  // the group's move.
  it("keeps groups fixed without onGroupMove, while boxes still move", () => {
    const onMove = vi.fn();
    renderCanvas({ onMove });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    press(boundary(), "ArrowRight");
    dragNode({ box: boundary(), by: [40, 30] });
    pause();

    expect(boundary().classList.contains("draggable")).toBe(false);
    expect(drawn()[0]).toBe("translate(0px,0px)");
    expect(onMove).not.toHaveBeenCalled();
    press(node("z"), "ArrowRight");
    pause();
    expect(onMove.mock.calls).toEqual([
      [{ id: "z", position: { x: 905, y: 0 } }],
    ]);
  });

  // Fails if a movable group's description doesn't say it moves, or one
  // that can't move says it does.
  it("describes a group as movable only when it is", () => {
    const descriptionOf = () =>
      document.getElementById(boundary().getAttribute("aria-describedby") ?? "")
        ?.textContent;
    renderCanvas({ onGroupMove: vi.fn() });
    expect(descriptionOf()).toBe(
      "Press Enter to show its details. Press the arrow keys, or drag it, to move it. The Components tab in the dock lists the same items.",
    );
    cleanup();

    renderCanvas();
    expect(descriptionOf()).not.toContain("move it");
  });
});
