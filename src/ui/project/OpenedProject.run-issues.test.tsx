// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiCalling,
  authorizerProject,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../application/testing/authorizer-project";
import { revealButton } from "./testing/canvas-panels";
import { projectWithRunIssue } from "../../application/testing/project-with-run-issue";
import { sampleRecord } from "../../application/testing/sample-record";
import type { Project } from "../../domain/model/project";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import {
  cantRunRegion,
  clickRun,
  detailsHeading,
  renderOpenedProject as renderProject,
  status,
} from "./testing/render-opened-project";

const WRITE_RUSH_REASON =
  "Write rush can't run yet: Write item's step calls a component that isn't in the architecture any more.";

/** The sample project with its one workflow reading a table that isn't there. */
function withReadOfMissingTable(): Project {
  const [read] = sampleRecord.project.workflows;
  if (read === undefined) throw new Error("The sample has a workflow");
  const root = {
    id: "api-invoke",
    componentId: "api",
    action: "invoke" as const,
    calls: [
      {
        id: "orders-db-read",
        componentId: "orders-db",
        action: "read" as const,
      },
    ],
  };
  return { ...sampleRecord.project, workflows: [{ ...read, root }] };
}

function picker(): HTMLSelectElement {
  return screen.getByRole<HTMLSelectElement>("combobox", { name: "Workload" });
}

function runButton(): HTMLElement {
  return screen.getByRole("button", { name: "Run" });
}

/** The text of the element Run is described by, if any. */
function runDescription(): string | undefined {
  const id = runButton().getAttribute("aria-describedby");
  if (id === null) return undefined;
  return document.getElementById(id)?.textContent ?? undefined;
}

describe("OpenedProject's workloads that can't run", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if RunControls stops marking a workload whose checks fail.
  it("marks a workload that can't run in the picker", () => {
    renderProject({ project: projectWithRunIssue });

    const options = [...picker().options].map((option) => option.text);

    expect(options).toEqual(["Steady", "Write rush (can't run yet)"]);
  });

  // Fails if Run stays usable for a workload that can't run, or the bar
  // doesn't say why.
  it("makes Run wait, and says why, while that workload is picked", () => {
    const { runner } = renderProject({ project: projectWithRunIssue });
    expect(runButton().getAttribute("aria-disabled")).toBe("false");
    expect(cantRunRegion().textContent).toBe("");

    fireEvent.change(picker(), { target: { value: "write-rush" } });

    expect(runButton().getAttribute("aria-disabled")).toBe("true");
    expect(cantRunRegion().textContent).toBe(WRITE_RUSH_REASON);
    clickRun();
    expect(status()).toBe("");
    expect(runner.runs).toBe(0);
  });

  // Fails if Run doesn't point to the reason, so a screen reader on Run
  // isn't told why when the project opens with that workload picked.
  it("describes Run by the reason from the start, and only then", () => {
    const { workloads } = projectWithRunIssue;
    const project = {
      ...projectWithRunIssue,
      workloads: workloads.toReversed(),
    };
    renderProject({ project });

    expect(runDescription()).toBe(WRITE_RUSH_REASON);

    fireEvent.change(picker(), { target: { value: "steady" } });

    expect(runDescription()).toBeUndefined();
  });

  // Fails if the reason's live region is mounted only once there's a
  // reason, which many screen readers wouldn't announce (UX §4.4), or the
  // reason doesn't follow a change to the project.
  it("announces it when a change stops the picked workload running", () => {
    const { change } = renderProject();
    const region = cantRunRegion();
    expect(region.textContent).toBe("");

    change(withReadOfMissingTable());

    expect(cantRunRegion()).toBe(region);
    expect(region.textContent).toBe(
      "Steady can't run yet: Read item's step calls a component that isn't in the architecture any more.",
    );
    expect(runButton().getAttribute("aria-disabled")).toBe("true");
  });

  // Fails if Move down on an authorizer doesn't stop Run with a reason that
  // names the step as a link, the link doesn't select that step in its
  // workflow, or Move up doesn't clear the reason.
  it("names a step's issue in the reason as a link that selects the step", () => {
    const authorized = authorizerProject(
      apiCalling(LAMBDA_AUTHORIZER, HANDLER),
    );
    const project = { ...authorized, id: sampleRecord.project.id };
    renderProject({ project });
    expect(cantRunRegion().textContent).toBe("");
    const row = revealButton(/^W\b/);
    row.focus();
    fireEvent.click(row);

    pressStep(/^Move down 1\.1 /);

    expect(cantRunRegion().textContent).toMatch(
      /^Load can't run yet: W's auth-fn step calls auth-fn as an authorizer after api's other calls/,
    );
    pressStep(/^1 /);
    const steps = screen.getByRole("list", { name: "Steps" });
    expect(
      within(steps)
        .getByRole("button", { name: /^1\.2 / })
        .getAttribute("aria-current"),
    ).toBeNull();

    fireEvent.click(
      within(cantRunRegion()).getByRole("button", {
        name: "W's auth-fn step",
      }),
    );

    expect(
      within(steps)
        .getByRole("button", { name: /^1\.2 / })
        .getAttribute("aria-current"),
    ).toBe("true");
    expect(detailsHeading().textContent).toContain("Step 1.2 of W");

    pressStep(/^Move up 1\.2 /);

    expect(cantRunRegion().textContent).toBe("");
  });
});

/** Presses a button in the workflow's outline. */
function pressStep(name: RegExp): void {
  const steps = screen.getByRole("list", { name: "Steps" });
  const button = within(steps).getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
}
