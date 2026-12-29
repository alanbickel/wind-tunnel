// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleRecord } from "../../application/testing/sample-record";
import { sampleSnapshot } from "../../application/testing/sample-snapshots";
import type { Project } from "../../domain/model/project";
import { preloadBeforeAll } from "../shared/testing/preload-before-all";
import {
  stubArrowDrawing,
  stubDiagramBrowserApis,
} from "../diagram/testing/stub-diagram-browser-apis";
import {
  authorizerFailedSecond,
  withAuthorizer,
} from "./testing/authorizer-failed-run";
import { revealButton } from "./testing/canvas-panels";
import {
  clickRun,
  detailsHeading,
  inspector,
  overview,
  queryRunExplanation,
  renderOpenedProject as renderProject,
  runExplanation,
  selectTheRun,
  type RenderedProject,
} from "./testing/render-opened-project";

/** A second of the sample run in which the table throttles a read. */
function throttledSecond(second: number) {
  return sampleSnapshot({
    second,
    read: { started: 1, failed: 1, failures: { "table: throttled": 1 } },
    table: { arrivals: 1, rejected: 1 },
  });
}

/** The sample project without its table, as an edit after the run leaves it. */
function withoutTable(): Project {
  const { architecture } = sampleRecord.project;
  return {
    ...sampleRecord.project,
    architecture: {
      components: architecture.components.filter((c) => c.id !== "table"),
      edges: architecture.edges.filter(
        (e) => e.from !== "table" && e.to !== "table",
      ),
      accountGroups: [],
    },
  };
}

/** A project with an authorizer that has run, the table having refused it. */
async function renderAuthorizerRun(): Promise<RenderedProject> {
  stubArrowDrawing();
  const rendered = renderProject({ project: withAuthorizer() });
  clickRun();
  rendered.runner.send(authorizerFailedSecond(1));
  await rendered.runner.finish();
  return rendered;
}

/** Whether the arrow is drawn marked, once the diagram has drawn it. */
async function arrowIsMarked(edgeId: string): Promise<boolean> {
  const selector = `.react-flow__edge[data-id="${edgeId}"]`;
  await waitFor(() => {
    expect(document.querySelector(selector)).not.toBeNull();
  });
  return (document.querySelector(selector) as Element).classList.contains(
    "selected",
  );
}

/** The run's explanation's finding buttons, which each start with their number. */
function findingButtons(): HTMLElement[] {
  return within(runExplanation()).getAllByRole("button", {
    name: /^\d+(\.\d+)*\. /,
  });
}

/** The first finding's button; the run's one failure, at the table. */
function firstFinding(): HTMLElement {
  const [first] = findingButtons();
  if (first === undefined) throw new Error("The run has a finding");
  return first;
}

async function drawnNode(componentId: string): Promise<Element> {
  const selector = `.react-flow__node[data-id="${componentId}"]`;
  await waitFor(() => {
    expect(document.querySelector(selector)).not.toBeNull();
  });
  return document.querySelector(selector) as Element;
}

/** A project that has run, with the table throttling a read. */
async function renderRun(): Promise<RenderedProject> {
  const rendered = renderProject();
  clickRun();
  rendered.runner.send(throttledSecond(1));
  await rendered.runner.finish();
  return rendered;
}

describe("OpenedProject's selected finding", () => {
  preloadBeforeAll(() => import("../diagram/DiagramCanvas"));
  preloadBeforeAll(() => import("../charts/ChartPlot"));
  beforeEach(stubDiagramBrowserApis);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if a finding's button doesn't select it, the diagram's box and
  // the text version's row for its component aren't marked, or the finding
  // isn't marked current.
  it("marks the finding's component on the diagram and in the text version", async () => {
    await renderRun();
    expect(firstFinding().getAttribute("aria-current")).toBeNull();

    fireEvent.click(firstFinding());

    expect(firstFinding().getAttribute("aria-current")).toBe("true");
    expect((await drawnNode("table")).classList.contains("selected")).toBe(
      true,
    );
    expect((await drawnNode("fn")).classList.contains("selected")).toBe(false);
    const row = revealButton(/^Table \(DynamoDB\)/);
    expect(row.getAttribute("aria-current")).toBe("true");
  });

  // Fails if selecting a finding moves the focus to Details, replaces the
  // run's explanation, or opens Details for it: the one selection that
  // doesn't.
  it("keeps the focus on the finding and the inspector on the run's explanation", async () => {
    await renderRun();
    firstFinding().focus();

    fireEvent.click(firstFinding());

    expect(document.activeElement).toBe(firstFinding());
    expect(within(inspector()).queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
    expect(runExplanation()).toBeTruthy();
  });

  // Fails if Escape in the findings leaves the finding selected, shows
  // anything but the overview, or loses the focus with the finding's
  // button, rather than returning it to what had it when Run selected
  // the run: the screen's heading, which takes it as the screen opens.
  it("clears on Escape to the overview, the focus back where it was on Run", async () => {
    const rendered = renderProject();
    const opener = document.activeElement;
    expect(opener).not.toBe(document.body);
    clickRun();
    rendered.runner.send(throttledSecond(1));
    await rendered.runner.finish();
    firstFinding().focus();
    fireEvent.click(firstFinding());

    fireEvent.keyDown(firstFinding(), { key: "Escape" });

    expect((await drawnNode("table")).classList.contains("selected")).toBe(
      false,
    );
    expect(queryRunExplanation()).toBeNull();
    expect(overview()).toBeTruthy();
    expect(document.activeElement).toBe(opener);
  });

  // Fails if a click on the empty canvas leaves the finding selected or
  // shows anything but the overview, or selecting a component doesn't
  // replace the finding with the component's details.
  it("clears on a click on the empty canvas, and gives way to another selection", async () => {
    await renderRun();
    fireEvent.click(firstFinding());
    fireEvent.click(document.querySelector(".react-flow__pane") as Element);
    expect(queryRunExplanation()).toBeNull();
    expect(overview().isConnected).toBe(true);

    selectTheRun();
    fireEvent.click(firstFinding());
    fireEvent.click(await drawnNode("fn"));

    expect(queryRunExplanation()).toBeNull();
    expect(detailsHeading().isConnected).toBe(true);
  });

  // Fails if a failed authorizer's finding marks only the calling component,
  // or leaves out the component that refused it, or the arrows of the
  // authorizer step between them, or marks the component between them.
  it("marks the caller, the component that refused, and the authorizer step's arrows", async () => {
    await renderAuthorizerRun();

    fireEvent.click(firstFinding());

    expect((await drawnNode("api")).classList.contains("selected")).toBe(true);
    expect((await drawnNode("table")).classList.contains("selected")).toBe(
      true,
    );
    expect((await drawnNode("fn")).classList.contains("selected")).toBe(false);
    expect(await arrowIsMarked("api-fn")).toBe(true);
    expect(await arrowIsMarked("fn-table")).toBe(true);
  });

  // Fails if the finding's explanation names the two components as plain
  // text, or a link selects another component than its name.
  it("names where it was counted and where it began, each a link that selects its box", async () => {
    await renderAuthorizerRun();
    fireEvent.click(screen.getByRole("button", { name: /^About finding 1$/ }));

    const link = within(runExplanation()).getByRole("button", {
      name: "Table",
    });
    fireEvent.click(link);

    expect((await drawnNode("table")).classList.contains("selected")).toBe(
      true,
    );
    expect((await drawnNode("api")).classList.contains("selected")).toBe(false);
    expect(queryRunExplanation()).toBeNull();
  });

  // Fails if the cache fix in Try has no link to the authorizer step, or the
  // link selects another step.
  it("links the authorizer-cache fix to the step where the cache is set", async () => {
    await renderAuthorizerRun();

    fireEvent.click(
      within(runExplanation()).getByRole("button", { name: "Read item's" }),
    );

    expect((await drawnNode("fn")).classList.contains("selected")).toBe(true);
    expect(queryRunExplanation()).toBeNull();
    expect(await arrowIsMarked("api-fn")).toBe(true);
  });

  // Fails if the message isn't in a live region that was already on the
  // page, names the component from the project (which no longer has it),
  // or the finding marks something on the diagram anyway.
  it("says so when the finding's component has gone since the run", async () => {
    const { change } = await renderRun();
    change(withoutTable());
    const regions = within(runExplanation()).getAllByRole("status");
    expect(regions.every((region) => region.textContent === "")).toBe(true);

    fireEvent.click(firstFinding());

    const said = regions.map((region) => region.textContent);
    expect(said).toContain("Table isn't in the project any more.");
    expect(document.querySelector(".react-flow__node.selected")).toBeNull();
  });
});
