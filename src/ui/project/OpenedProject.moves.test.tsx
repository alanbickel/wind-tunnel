// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awsSaveProject } from "../../application/testing/aws-save-project";
import { InMemoryProjectRepository } from "../../application/testing/in-memory-project-repository";
import type { ProjectRecord } from "../../application/ports/project-record";
import { sampleRecord } from "../../application/testing/sample-record";
import { dragNode, mouse } from "../diagram/testing/drag-node";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import { preloadBeforeAll } from "../shared/testing/preload-before-all";
import { dockRegion, pressUndo } from "./testing/canvas-panels";
import {
  clickRun,
  renderOpenedProject,
  savedRecord,
  statusRegions,
} from "./testing/render-opened-project";

/** A box on the diagram, once React Flow has drawn it. */
async function drawnNode(componentId: string): Promise<HTMLElement> {
  const selector = `.react-flow__node[data-id="${componentId}"]`;
  await waitFor(() => {
    expect(document.querySelector(selector)).not.toBeNull();
  });
  return document.querySelector(selector) as HTMLElement;
}

/** The real save over memory, with a spy on each save. */
function countedSaves() {
  const projects = new InMemoryProjectRepository();
  const saveProject = awsSaveProject(projects);
  const execute = vi.spyOn(saveProject, "execute");
  return { projects, saveProject, execute };
}

/** Clicks a box as a user does: the mouse pressed and let go, then the click. */
function clickNode(box: HTMLElement): void {
  mouse({ target: box, type: "mouseDown", point: [10, 10] });
  mouse({ target: document, type: "mouseUp", point: [10, 10] });
  fireEvent.click(box);
}

/** The polite region in the dock, which says what a move did. */
function movedRegion(): HTMLElement {
  return dockRegion();
}

const fnAt = (x: number, y: number) => (record: ProjectRecord) =>
  record.layout.nodes.fn?.x === x && record.layout.nodes.fn.y === y;

describe("OpenedProject's moves", () => {
  preloadBeforeAll(() => import("../diagram/DiagramCanvas"));
  beforeEach(stubDiagramBrowserApis);
  afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // After a drag, d3-drag swallows the window's next click until a
    // zero-delay timeout; let it run, or the next test's click is lost.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

  // Fails if the end of a drag doesn't save the box's new place, saves it
  // more than once, or a click that doesn't move a box saves anything, as
  // reporting a move from a click, or saving a selection, would.
  it("saves a drag's end once, and nothing for a click", async () => {
    const { projects, saveProject, execute } = countedSaves();
    renderOpenedProject({ saveProject });
    const fn = await drawnNode("fn");

    clickNode(await drawnNode("table"));
    dragNode({ box: fn, by: [40, 60] });

    const saved = await savedRecord(projects, fnAt(290, 60));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(saved.layout.nodes).toEqual({
      api: { x: 0, y: 0 },
      fn: { x: 290, y: 60 },
      table: { x: 500, y: 0 },
    });
  });

  // Fails if each arrow key press saves, rather than the run of them, or
  // the save doesn't hold the last press's position.
  it("saves a run of arrow key presses once, with the final position", async () => {
    const { projects, saveProject, execute } = countedSaves();
    renderOpenedProject({ saveProject });
    const fn = await drawnNode("fn");

    fn.focus();
    fireEvent.keyDown(fn, { key: "ArrowRight" });
    fireEvent.keyDown(fn, { key: "ArrowRight" });
    fireEvent.keyDown(fn, { key: "ArrowDown", shiftKey: true });
    fireEvent.blur(fn);

    await savedRecord(projects, fnAt(260, 20));
    expect(execute).toHaveBeenCalledTimes(1);
  });

  // Fails if a move isn't announced, though the canvas says nothing to a
  // screen reader, or is announced for each press rather than the run.
  it("announces a run of arrow key presses once, by the component's name", async () => {
    renderOpenedProject();
    const fn = await drawnNode("fn");
    const region = movedRegion();

    fn.focus();
    fireEvent.keyDown(fn, { key: "ArrowRight" });
    fireEvent.keyDown(fn, { key: "ArrowRight" });
    expect(region.textContent).toBe("");
    fireEvent.blur(fn);

    expect(region.textContent).toBe("Moved Function.");
  });

  // Fails if a move back to where the box was is announced, though it
  // saves nothing.
  it("announces nothing for a move back to where the box was", async () => {
    renderOpenedProject();
    const fn = await drawnNode("fn");
    const region = movedRegion();

    fn.focus();
    fireEvent.keyDown(fn, { key: "ArrowRight" });
    fireEvent.keyDown(fn, { key: "ArrowLeft" });
    fireEvent.blur(fn);

    expect(region.textContent).toBe("");
  });

  // Fails if the screen draws a box where the template's layout has it,
  // not where the saved layout puts it, so a move is lost on reopening.
  it("draws a moved box where it was put once the project opens again", async () => {
    const { projects, saveProject } = countedSaves();
    renderOpenedProject({ saveProject });
    dragNode({ box: await drawnNode("fn"), by: [40, 60] });
    const saved = await savedRecord(projects, fnAt(290, 60));
    cleanup();

    renderOpenedProject({ layout: saved.layout });

    expect((await drawnNode("fn")).style.transform).toBe(
      "translate(290px,60px)",
    );
  });

  // Fails if a move counts as a change to the model (ADR-0018): the run
  // on screen would say it's out of date, though nothing it ran changed.
  it("leaves the run current after a move", async () => {
    const { projects, saveProject } = countedSaves();
    const { runner } = renderOpenedProject({ saveProject });
    clickRun();
    await runner.finish();

    dragNode({ box: await drawnNode("fn"), by: [40, 60] });
    await savedRecord(projects, fnAt(290, 60));

    expect(statusRegions()[1].textContent).toBe("");
    expect(screen.queryByText(/earlier version of the project/)).toBeNull();
  });
});

// The sample's layout has one group, Backend, of Function (fn, at 250, 0)
// and Table (at 500, 0); API is in none.
describe("OpenedProject's group moves", () => {
  preloadBeforeAll(() => import("../diagram/DiagramCanvas"));
  beforeEach(stubDiagramBrowserApis);
  afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // As above: let d3-drag's click guard run out.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

  const backend = () => drawnNode("group-boundary:backend");

  // Fails if a group's drag isn't saved as one edit moving every box in it
  // by the drag's offset, isn't announced or named as the group's move, or
  // one Undo doesn't put every box back.
  it("saves a group's drag as one step, which one Undo takes back", async () => {
    const { projects, saveProject, execute } = countedSaves();
    renderOpenedProject({ saveProject });

    dragNode({ box: await backend(), by: [40, 60] });

    const moved = await savedRecord(projects, fnAt(290, 60));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(moved.layout.nodes).toEqual({
      api: { x: 0, y: 0 },
      fn: { x: 290, y: 60 },
      table: { x: 540, y: 60 },
    });
    expect(movedRegion().textContent).toBe("Moved Backend.");
    const bar = screen.getByRole("banner");
    expect(
      within(bar).getByRole("button", { name: /^Undo\b/ }).textContent,
    ).toBe("Undo move Backend");

    pressUndo();

    const undone = await savedRecord(projects, fnAt(250, 0));
    expect(undone.layout.nodes).toEqual(sampleRecord.layout.nodes);
  });

  // Fails if a group's move back to where it was saves or is announced.
  it("saves and says nothing for a group's move back to where it was", async () => {
    const { saveProject, execute } = countedSaves();
    renderOpenedProject({ saveProject });
    const group = await backend();

    group.focus();
    fireEvent.keyDown(group, { key: "ArrowRight" });
    fireEvent.keyDown(group, { key: "ArrowLeft" });
    fireEvent.blur(group);

    expect(movedRegion().textContent).toBe("");
    expect(execute).not.toHaveBeenCalled();
  });
});
