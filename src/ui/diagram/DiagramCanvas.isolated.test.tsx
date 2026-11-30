// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiagramCanvas } from "./DiagramCanvas";
import type { DiagramContent } from "./diagram-model";
import { FIT, fitOptions } from "./fit-options";
import type { ZoomActions } from "./zoom-actions";
import { dragNode, mouse } from "./testing/drag-node";
import {
  stubDiagramBrowserApis,
  stubMeasuringResizeObserver,
} from "./testing/stub-diagram-browser-apis";
import { KEYBOARD_MOVE_PAUSE_MS } from "./useKeyboardMoves";

const fitView = vi.fn(() => Promise.resolve(true));
const zoomIn = vi.fn(() => Promise.resolve(true));
const zoomOut = vi.fn(() => Promise.resolve(true));

// React Flow calls its own fitView inside; only the canvas's goes to the spy.
vi.mock("@xyflow/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xyflow/react")>()),
  useReactFlow: () => ({ fitView, zoomIn, zoomOut }),
}));

const content: DiagramContent = { nodes: [], edges: [], groups: [] };

/** Sets the size React Flow measures its box at (jsdom lays nothing out). */
function measureBoxAt(width: number, height: number): void {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
    height,
  );
}

function resizeWindow(): void {
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

describe("DiagramCanvas", () => {
  beforeEach(() => {
    stubDiagramBrowserApis();
    measureBoxAt(800, 400);
    render(<DiagramCanvas content={content} />);
    fitView.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Fails if the canvas drops FitViewOnResize, or it stops watching the
  // height: the diagram would keep its first fit and clip the lower boxes.
  it("fits the view again when its box changes size", () => {
    measureBoxAt(800, 200);
    resizeWindow();

    expect(fitView).toHaveBeenCalledTimes(1);
  });

  // Fails if FitViewOnResize refits on every resize event, undoing the
  // user's pan and zoom when nothing about the box changed.
  it("keeps the view when a resize leaves its box the same size", () => {
    resizeWindow();

    expect(fitView).not.toHaveBeenCalled();
  });
});

describe("DiagramCanvas's fit after the user moves the view", () => {
  let zoom: ZoomActions | undefined;
  beforeEach(() => {
    stubDiagramBrowserApis();
    measureBoxAt(800, 400);
    render(
      <DiagramCanvas
        content={content}
        onZoom={(actions) => {
          zoom = actions;
        }}
      />,
    );
    fitView.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Fails if a pan the user makes doesn't count as moving the view (the
  // onMoveStart that marks it, or its null check, gone), so folding the
  // dock or resizing the window would throw their view away.
  it("keeps a view the user panned when the box changes size", () => {
    const pane = document.querySelector(".react-flow__pane");
    if (pane === null) throw new Error("the pane should be drawn");
    mouse({ target: pane, type: "mouseDown", point: [100, 100] });
    mouse({ target: document, type: "mouseMove", point: [150, 120] });
    mouse({ target: document, type: "mouseUp", point: [150, 120] });

    measureBoxAt(800, 200);
    resizeWindow();

    expect(fitView).not.toHaveBeenCalled();
  });

  // Fails if a zoom button's zoom isn't a move of the view, so a resize
  // refits over it, or Fit doesn't clear the move, so resizes never fit
  // again after it.
  it("keeps a zoom button's zoom, until Fit, then fits on resize again", () => {
    zoom?.zoomIn();
    measureBoxAt(800, 200);
    resizeWindow();
    expect(fitView).not.toHaveBeenCalled();

    zoom?.fit();
    measureBoxAt(800, 300);
    resizeWindow();

    expect(fitView).toHaveBeenCalledTimes(2);
  });
});

describe("DiagramCanvas's zoom actions", () => {
  beforeEach(() => {
    stubDiagramBrowserApis();
    measureBoxAt(800, 400);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  // Fails if `fit` stops using the canvas's own fit options, so a Fit
  // press would zoom the boxes past their size, or leave them other
  // margins than the automatic fit does.
  it("fits as the canvas does", () => {
    const onZoom = vi.fn<(zoom: ZoomActions | undefined) => void>();
    render(<DiagramCanvas content={content} onZoom={onZoom} />);
    fitView.mockClear();

    onZoom.mock.lastCall?.[0]?.fit();

    expect(fitView).toHaveBeenCalledExactlyOnceWith(FIT);
  });

  // Fails if the canvas drops its rail inset from the fit, so Fit puts the
  // left boxes under the tool rail.
  it("fits clear of the inset on the left", () => {
    const onZoom = vi.fn<(zoom: ZoomActions | undefined) => void>();
    render(
      <DiagramCanvas content={content} onZoom={onZoom} fitLeftInsetPx={80} />,
    );
    fitView.mockClear();

    onZoom.mock.lastCall?.[0]?.fit();

    expect(fitView).toHaveBeenCalledExactlyOnceWith(fitOptions(80));
  });

  // Fails if the zoom actions reach the wrong React Flow call, or the canvas
  // keeps offering them after it unmounts (they'd act on nothing).
  it("zooms by React Flow's steps, and withdraws its actions on unmount", () => {
    const onZoom = vi.fn<(zoom: ZoomActions | undefined) => void>();
    const { unmount } = render(
      <DiagramCanvas content={content} onZoom={onZoom} />,
    );

    onZoom.mock.lastCall?.[0]?.zoomIn();
    expect(zoomIn).toHaveBeenCalledTimes(1);
    onZoom.mock.lastCall?.[0]?.zoomOut();
    expect(zoomOut).toHaveBeenCalledTimes(1);
    unmount();

    expect(onZoom.mock.lastCall).toEqual([undefined]);
  });
});

describe("DiagramCanvas's connections", () => {
  const boxes: DiagramContent = {
    nodes: [
      {
        id: "a",
        label: "A",
        caption: "a",
        icon: "a",
        position: { x: 0, y: 0 },
      },
      {
        id: "b",
        label: "B",
        caption: "b",
        icon: "b",
        position: { x: 200, y: 0 },
      },
    ],
    edges: [],
    groups: [],
  };
  beforeEach(() => {
    stubDiagramBrowserApis();
    measureBoxAt(800, 400);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** The boxes' handles that a drag can start or end on. */
  const connectableHandles = (container: HTMLElement) =>
    container.querySelectorAll(".react-flow__handle.connectable");

  // Fails if the canvas lets a drag connect boxes when nothing would save
  // the arrow, or stops letting it when onConnect is given.
  it("lets a drag connect boxes only when given onConnect", () => {
    const readOnly = render(<DiagramCanvas content={boxes} />);
    expect(connectableHandles(readOnly.container)).toHaveLength(0);
    cleanup();

    const drawable = render(
      <DiagramCanvas content={boxes} onConnect={vi.fn()} />,
    );
    // Each box has a handle on each side: one to start from, one to end on.
    expect(connectableHandles(drawable.container)).toHaveLength(4);
  });

  /** The tooltip on each of the boxes' handles, connectable or not. */
  const handleTitles = (container: HTMLElement) =>
    [...container.querySelectorAll(".react-flow__handle")].map((handle) =>
      handle.getAttribute("title"),
    );

  // Fails if a connectable handle doesn't say what it's for, or a
  // read-only diagram's handles offer a drag that does nothing.
  it("says what a handle is for only when a drag can connect boxes", () => {
    const readOnly = render(<DiagramCanvas content={boxes} />);
    expect(handleTitles(readOnly.container)).toEqual([null, null, null, null]);
    cleanup();

    const drawable = render(
      <DiagramCanvas content={boxes} onConnect={vi.fn()} />,
    );
    expect(handleTitles(drawable.container)).toEqual(
      Array.from({ length: 4 }, () => "Drag to another box to connect"),
    );
  });
});

describe("DiagramCanvas's moves", () => {
  const boxes: DiagramContent = {
    nodes: [
      {
        id: "a",
        label: "A",
        caption: "a",
        icon: "a",
        position: { x: 0, y: 0 },
      },
      {
        id: "b",
        label: "B",
        caption: "b",
        icon: "b",
        position: { x: 200, y: 0 },
      },
    ],
    edges: [],
    groups: [],
  };
  beforeEach(() => {
    stubDiagramBrowserApis();
    measureBoxAt(800, 400);
  });
  afterEach(async () => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // After a drag, d3-drag swallows the window's next click until a
    // zero-delay timeout; let it run, or the next test's click is lost.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

  function boxB(container: HTMLElement): HTMLElement {
    const box = container.querySelector('.react-flow__node[data-id="b"]');
    if (!(box instanceof HTMLElement)) throw new Error("no box b");
    return box;
  }

  function press(box: HTMLElement, key: string, shiftKey = false): void {
    fireEvent.keyDown(box, { key, shiftKey });
  }

  /** Waits out the pause after the arrow keys, which reports their move. */
  function pause(): void {
    act(() => {
      vi.advanceTimersByTime(KEYBOARD_MOVE_PAUSE_MS);
    });
  }

  // Fails if a canvas that moves boxes but doesn't select them leaves them
  // out of the tab order, so its description offers arrow keys no one can
  // use.
  it("lets the keyboard reach a box it can move without onSelect", () => {
    const { container } = render(
      <DiagramCanvas content={boxes} onMove={vi.fn()} />,
    );

    expect(boxB(container).tabIndex).toBe(0);
  });

  // Fails if a canvas given no onMove lets boxes be dragged, or moves one
  // with the arrow keys: nothing would save the move.
  it("keeps the boxes fixed without onMove", () => {
    const { container } = render(
      <DiagramCanvas content={boxes} onSelect={vi.fn()} />,
    );
    const box = boxB(container);

    press(box, "ArrowRight");
    dragNode({ box, by: [50, 30] });

    expect(box.classList.contains("draggable")).toBe(false);
    expect(box.style.transform).toBe("translate(200px,0px)");
  });

  // Fails if the canvas hands React Flow new boxes without the sizes it
  // measured: React Flow hides each box, and its arrows, until it measures
  // it again, so the boxes flash on every step of a drag.
  it("keeps every box shown while one is dragged", async () => {
    stubMeasuringResizeObserver();
    const { container } = render(
      <DiagramCanvas content={boxes} onMove={vi.fn()} />,
    );
    // The boxes' first measurement, a tick after they're drawn.
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    const box = boxB(container);

    mouse({ target: box, type: "mouseDown", point: [210, 10] });
    mouse({ target: document, type: "mouseMove", point: [220, 10] });
    mouse({ target: document, type: "mouseMove", point: [250, 50] });

    const shown = [...container.querySelectorAll(".react-flow__node")].map(
      (node) => (node as HTMLElement).style.visibility,
    );
    expect(shown).toEqual(["visible", "visible"]);
    mouse({ target: document, type: "mouseUp", point: [250, 50] });
  });

  // Fails if the canvas reports while the box is dragged, so each step
  // would save, or not when the drag ends; or the box snaps back to where
  // its content has it before the content changes.
  it("reports a drag once, when it ends, and draws the box where it was put", () => {
    const onMove = vi.fn();
    const { container } = render(
      <DiagramCanvas content={boxes} onMove={onMove} />,
    );
    const box = boxB(container);

    mouse({ target: box, type: "mouseDown", point: [210, 10] });
    mouse({ target: document, type: "mouseMove", point: [220, 10] });
    mouse({ target: document, type: "mouseMove", point: [250, 50] });
    expect(onMove).not.toHaveBeenCalled();
    expect(box.style.transform).toBe("translate(230px,40px)");
    mouse({ target: document, type: "mouseUp", point: [250, 50] });

    expect(onMove.mock.calls).toEqual([
      [{ id: "b", position: { x: 230, y: 40 } }],
    ]);
    expect(box.style.transform).toBe("translate(230px,40px)");
  });

  // Fails if a click reports a move, as reporting from the click rather
  // than the drag's end would, saving the box where it already is; or a
  // drag-capable box stops selecting on a click. React Flow calls neither
  // onNodeDragStart nor onNodeDragStop for a click, so this also guards
  // that across upgrades.
  it("reports no move for a click, which selects the box", () => {
    const onMove = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(
      <DiagramCanvas content={boxes} onMove={onMove} onSelect={onSelect} />,
    );
    const box = boxB(container);

    mouse({ target: box, type: "mouseDown", point: [210, 10] });
    mouse({ target: document, type: "mouseUp", point: [210, 10] });
    fireEvent.click(box);

    expect(onMove).not.toHaveBeenCalled();
    expect(onSelect.mock.calls).toEqual([[{ kind: "node", id: "b" }]]);
  });

  // Fails if each press reports a move, so a run of presses would be
  // several saves and undo steps, or the run isn't reported once the keys
  // pause, or the box doesn't move while the keys are pressed.
  it("reports a run of arrow key presses once, when the keys pause", () => {
    const onMove = vi.fn();
    const { container } = render(
      <DiagramCanvas content={boxes} onMove={onMove} onSelect={vi.fn()} />,
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const box = boxB(container);

    press(box, "ArrowRight");
    press(box, "ArrowRight");
    press(box, "ArrowDown", true);
    expect(box.style.transform).toBe("translate(210px,20px)");
    act(() => {
      vi.advanceTimersByTime(KEYBOARD_MOVE_PAUSE_MS - 1);
    });
    expect(onMove).not.toHaveBeenCalled();
    pause();

    expect(onMove.mock.calls).toEqual([
      [{ id: "b", position: { x: 210, y: 20 } }],
    ]);
  });

  // Fails if a drag doesn't report the arrow keys' held move when it
  // starts: the mouse doesn't blur the focused box, so the pause would
  // report the keys' move after the drag's, putting the box back.
  it("reports the arrow keys' move before a drag, so the drag's stays", () => {
    const onMove = vi.fn();
    const { container } = render(
      <DiagramCanvas content={boxes} onMove={onMove} onSelect={vi.fn()} />,
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const box = boxB(container);

    press(box, "ArrowRight");
    dragNode({ box, by: [40, 60] });
    pause();

    expect(onMove.mock.calls).toEqual([
      [{ id: "b", position: { x: 205, y: 0 } }],
      [{ id: "b", position: { x: 245, y: 60 } }],
    ]);
  });

  // Fails if a box that loses the focus keeps its move until the pause,
  // so a move then a click elsewhere could save after what the click did.
  it("reports the arrow keys' move when the box loses the focus", () => {
    const onMove = vi.fn();
    const { container } = render(
      <DiagramCanvas content={boxes} onMove={onMove} onSelect={vi.fn()} />,
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const box = boxB(container);

    press(box, "ArrowLeft");
    fireEvent.blur(box);

    expect(onMove.mock.calls).toEqual([
      [{ id: "b", position: { x: 195, y: 0 } }],
    ]);
  });

  // Fails if the canvas lets React Flow handle the arrow keys too: on its
  // selected box, React Flow moves it itself and interrupts the screen
  // reader with "Moved selected node up. New position, x: 200, y: 0", the
  // place it left, while no other box says anything.
  it("moves the selected box itself, one step a press, without React Flow's message", () => {
    const onMove = vi.fn();
    const { container } = render(
      <DiagramCanvas
        content={boxes}
        marks={{ selected: [{ kind: "node", id: "b" }], path: [], numbers: [] }}
        onMove={onMove}
        onSelect={vi.fn()}
      />,
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const box = boxB(container);

    press(box, "ArrowUp");
    pause();

    expect(onMove.mock.calls).toEqual([
      [{ id: "b", position: { x: 200, y: -5 } }],
    ]);
    const reactFlowLive = container.querySelector('[aria-live="assertive"]');
    expect(reactFlowLive?.textContent).toBe("");
  });
});
