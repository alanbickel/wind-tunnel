// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleRecord } from "../../application/testing/sample-record";
import { sampleSnapshot } from "../../application/testing/sample-snapshots";
import type { Project } from "../../domain/model/project";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import { revealButton } from "./testing/canvas-panels";
import {
  clickRun,
  dockPanel,
  renderOpenedProject as renderProject,
  runExplanation,
  runGroup,
  status,
  statusRegions,
} from "./testing/render-opened-project";

/** The sample project with its table component renamed to `name`. */
function withTableNamed(name: string): Project {
  const { architecture } = sampleRecord.project;
  const components = architecture.components.map((component) =>
    component.id === "table" ? { ...component, name } : component,
  );
  return {
    ...sampleRecord.project,
    architecture: { ...architecture, components },
  };
}

/** The sample project with its workloads renamed to `name`. */
function withWorkloadNamed(name: string): Project {
  const workloads = sampleRecord.project.workloads.map((workload) => ({
    ...workload,
    name,
  }));
  return { ...sampleRecord.project, workloads };
}

/** A second of the sample run in which the table throttles a read. */
function throttledSecond(second: number) {
  return sampleSnapshot({
    second,
    read: { started: 1, failed: 1, failures: { "table: throttled": 1 } },
    table: { arrivals: 1, rejected: 1 },
  });
}

const EARLIER_VERSION =
  "This run is of an earlier version of the project. Run again to see your changes.";

/** The explanation's headings, in order. */
function explanationHeadings(): (string | null)[] {
  return within(runExplanation())
    .getAllByRole("heading")
    .map((heading) => heading.textContent);
}

/** Runs the sample, the table throttling a read, to the end. */
async function renderThrottledRun(
  input: Parameters<typeof renderProject>[0] = {},
): Promise<ReturnType<typeof renderProject>> {
  const rendered = renderProject(input);
  clickRun();
  rendered.runner.send(throttledSecond(1));
  await rendered.runner.finish();
  return rendered;
}

describe("OpenedProject's run when the project changes", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if useRunFindings words the findings from the project as it is
  // now, not the run's copy: they would read "Orders".
  it("words the run's findings from the project it ran", async () => {
    const { runner, change } = renderProject();
    clickRun();
    runner.send(throttledSecond(1));
    await runner.finish();
    expect(
      within(runExplanation()).queryAllByText(/Table/).length,
    ).toBeGreaterThan(0);

    change(withTableNamed("Orders"));

    expect(
      within(runExplanation()).queryAllByText(/Table/).length,
    ).toBeGreaterThan(0);
    expect(within(runExplanation()).queryByText(/Orders/)).toBeNull();
  });

  // Fails if a change to the project after a run doesn't mark it out of
  // date in the run group, the run's explanation, and the dock's Run overlay, whose tables
  // are of that version too, or the findings go with it.
  it("says the run is out of date, and keeps its findings", async () => {
    const { runner, change } = renderProject();
    clickRun();
    runner.send(throttledSecond(1));
    await runner.finish();
    expect(within(runExplanation()).queryByText(EARLIER_VERSION)).toBeNull();
    expect(within(dockPanel("Run")).queryByText(EARLIER_VERSION)).toBeNull();

    change(withTableNamed("Orders"));

    expect(statusRegions()[1].textContent).toBe("Out of date");
    expect(within(runExplanation()).getByText(EARLIER_VERSION)).toBeTruthy();
    expect(within(dockPanel("Run")).getByText(EARLIER_VERSION)).toBeTruthy();
    expect(status()).toBe("Finished Steady. Failing so far.");
    expect(
      within(runExplanation()).getByRole("heading", { name: "Failing so far" }),
    ).toBeTruthy();
  });

  // Fails if the run group draws no verdict chip beside Run once a run has
  // finished, if the chip is drawn inside a `role=status` region (it would
  // announce twice), or if it doesn't carry "Out of date" after an edit.
  it("shows the verdict chip in the run group, with Out of date after an edit", async () => {
    const { runner, change } = renderProject();
    expect(within(runGroup()).queryByText(/Failing/)).toBeNull();
    clickRun();
    runner.send(throttledSecond(1));
    await runner.finish();

    const chip = within(runGroup()).getByText(/^Failing so far · \d+\.\d%$/);
    expect(chip.closest("[data-level]")?.getAttribute("data-level")).toBe(
      "failing",
    );
    expect(chip.closest("[role=status]")).toBeNull();

    change(withTableNamed("Orders"));

    expect(chip.parentElement?.textContent).toContain("Out of date");
  });

  // Fails if a finished run puts no status on the components (useProjectRun
  // or OpenedProject drops `badges`), takes it from the wrong component, or
  // an edit after the run doesn't mark the status as from an earlier
  // version.
  it("shows each component's status from the run, and marks it out of date after an edit", async () => {
    const { runner, change } = renderProject();
    clickRun();
    runner.send(throttledSecond(1));
    await runner.finish();

    expect(revealButton("Table (DynamoDB): refused")).toBeTruthy();
    expect(revealButton("Function (Lambda): ok")).toBeTruthy();

    change(withTableNamed("Orders"));

    expect(
      revealButton(
        "Orders (DynamoDB): refused, from an earlier version of the project",
      ),
    ).toBeTruthy();
    expect(
      revealButton(
        "Function (Lambda): ok, from an earlier version of the project",
      ),
    ).toBeTruthy();
  });

  // Fails if the run picks up the changed project while it runs (the
  // later throttle would be worded "Orders"), or isn't shown out of date
  // until it ends.
  it("shows a run out of date as soon as the project changes, and finishes it with its copy", async () => {
    const { runner, change } = renderProject();
    clickRun();
    runner.send(sampleSnapshot({ second: 1, read: { started: 1 } }));

    change(withTableNamed("Orders"));
    expect(statusRegions()[1].textContent).toBe("Out of date");
    runner.send(throttledSecond(2));
    await runner.finish();

    expect(status()).toBe("Finished Steady. Failing so far.");
    expect(
      within(runExplanation()).queryAllByText(/Table/).length,
    ).toBeGreaterThan(0);
    expect(within(runExplanation()).queryByText(/Orders/)).toBeNull();
  });

  // Fails if the out-of-date region mounts with its text (screen readers
  // skip a region that appears with its text in it), its text isn't "Out
  // of date", or the change moves the focus.
  it("announces it from a region that was there, empty, before", async () => {
    const { runner, change } = renderProject();
    const [, region] = statusRegions();
    expect(region.textContent).toBe("");
    clickRun();
    await runner.finish();
    expect(region.textContent).toBe("");
    const run = screen.getByRole("button", { name: "Run" });
    run.focus();

    change(withTableNamed("Orders"));

    expect(statusRegions()[1]).toBe(region);
    expect(region.textContent).toBe("Out of date");
    expect(document.activeElement).toBe(run);
  });

  // Fails if freshness is a count of changes, not a comparison: changing
  // the project back would leave the run out of date.
  it("is current again once the project changes back", async () => {
    const { runner, change } = renderProject();
    clickRun();
    await runner.finish();
    change(withTableNamed("Orders"));

    change(withTableNamed("Table"));

    expect(statusRegions()[1].textContent).toBe("");
    expect(within(runExplanation()).queryByText(EARLIER_VERSION)).toBeNull();
  });

  // Fails if the run keeps the picker's workload, picked before the
  // project changed, not the project's own: it would say "Steady".
  it("runs and names the workload as the project has it", () => {
    const { change } = renderProject();
    change(withWorkloadNamed("Steady 6 s"));

    clickRun();

    expect(status()).toBe("Running Steady 6 s… Healthy so far.");
  });

  // Fails if the picker keeps showing a workload the project no longer
  // has, so Run would fail naming it, or if the fallback is hidden: the
  // picker must show the workload Run runs, the project's first.
  it("shows and runs the project's first workload once the picked one is gone", () => {
    const { change } = renderProject();
    const [steady] = sampleRecord.project.workloads;
    if (steady === undefined) throw new Error("the sample has a workload");
    const spike = { ...steady, id: "spike", name: "Spike" };
    change({ ...sampleRecord.project, workloads: [spike] });

    const picked = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Workload",
    }).selectedOptions[0];
    clickRun();

    expect(picked?.textContent).toBe("Spike");
    expect(status()).toBe("Running Spike… Healthy so far.");
  });

  // Fails if useSimulationRun drops a cant-run result's reasons: the
  // status would say the run failed, but not why.
  it("fails with the reasons when the workload can't run as the run starts", async () => {
    const reasons = ["Write item calls gone.", "Read item calls gone."];
    const runSimulation = {
      execute: () => {
        const { project } = sampleRecord;
        const [workload] = project.workloads;
        if (workload === undefined)
          throw new Error("the sample has a workload");
        const check = {
          workloadId: workload.id,
          canRun: false,
          issues: [],
          ownIssues: [],
          problems: undefined,
          reasons,
          summary: "",
          ownSummary: "",
          cantRunLead: "",
          ownReasons: [],
          accountIssues: [],
        };
        return Promise.resolve({
          status: "cant-run" as const,
          project,
          workload,
          check,
        });
      },
    };
    renderProject({ runSimulation });

    clickRun();

    await waitFor(() => {
      expect(status()).toBe(`Steady failed: ${reasons.join(" ")}`);
    });
  });

  // Fails if the narrow window's explanation isn't handed outOfDate: the
  // notice would show only in the wide window's inspector.
  it("says the run is out of date in a narrow window", async () => {
    const { runner, change } = renderProject({ width: "narrow" });
    clickRun();
    await runner.finish();

    change(withTableNamed("Orders"));

    expect(within(runExplanation()).getByText(EARLIER_VERSION)).toBeTruthy();
  });
});

describe.each(["wide", "narrow"] as const)(
  "OpenedProject's run explanation, %s",
  (width) => {
    beforeEach(stubDiagramBrowserApis);
    afterEach(() => {
      cleanup();
      vi.unstubAllGlobals();
    });

    // Fails if the explanation is in tabs, its parts are out of order, or
    // the heading doesn't name the workload the run ran. The throttling
    // finding suggests no fix, so there's no Try: the Template A run in
    // run-panel-findings.test.tsx checks Try, after Why.
    it("heads the run with its workload, then the verdict and Why, without tabs", async () => {
      await renderThrottledRun({ width });

      expect(explanationHeadings()).toEqual([
        "Run: Steady",
        "Failing so far",
        "Why",
      ]);
      expect(within(runExplanation()).queryByRole("tablist")).toBeNull();
    });

    // Fails if the heading names the workload from the project as it is
    // now, not from the run's own copy (ADR-0018).
    it("keeps the name the workload had when it ran, after a rename", async () => {
      const { change } = await renderThrottledRun({ width });

      change(withWorkloadNamed("Lunch rush"));

      expect(explanationHeadings()[0]).toBe("Run: Steady");
    });

    // Fails if the out-of-date line comes anywhere but first, before the
    // heading, once the project changes since the run.
    it("opens with the out-of-date line once the project changes", async () => {
      const { change } = await renderThrottledRun({ width });

      change(withTableNamed("Orders"));

      expect(runExplanation().textContent).toMatch(
        new RegExp(`^${EARLIER_VERSION}Run: Steady`),
      );
    });
  },
);
