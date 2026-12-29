// @vitest-environment jsdom
// The run's verdict and findings on a project screen, for real template
// runs. It sits outside the layers, as the composition root does, because
// it needs the templates and the in-process runner (adapters) and the
// screen (ui), which may not import each other.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { InProcessSimulationRunner } from "../adapters/simulation/in-process-simulation-runner";
import { formatFindings, formatVerdict } from "../adapters/cli/findings-report";
import { RUN_TIMEOUT_MS } from "../adapters/templates/testing/run-template";
import {
  projectA,
  projectB,
  projectC,
} from "../adapters/templates/testing/scenario-runs";
import type {
  SimulationOutcome,
  SimulationRunInput,
  SimulationRunner,
} from "../application/ports/simulation-runner";
import { createDetectors } from "../application/run-analysis/findings/create-detectors";
import { componentNames } from "../application/run-analysis/component-names";
import { createPhrasebook } from "../application/run-analysis/findings/create-phrasebook";
import { findRun } from "../application/run-analysis/findings/find-run";
import { suggestedFixes } from "../application/run-analysis/findings/suggested-fixes";
import { RunSimulation } from "../application/use-cases/run-simulation";
import { createAwsComponentRegistry } from "../domain/components/aws";
import type { MetricsSnapshot } from "../domain/metrics/metrics-snapshot";
import type { Project } from "../domain/model/project";
import { fakeUseCases } from "../ui/app/testing/fake-use-cases";
import { UseCasesProvider } from "../ui/app/UseCasesProvider";
import { sampleRecord } from "../application/testing/sample-record";
import { stubDiagramBrowserApis } from "../ui/diagram/testing/stub-diagram-browser-apis";
import { OpenedProject } from "../ui/project/OpenedProject";
import { TEST_SHELL } from "../ui/project/testing/canvas-panels";
import { stubWindowWidth } from "../ui/shared/testing/stub-window-width";

const registry = createAwsComponentRegistry();

/**
 * The in-process runner, stopped after `stopAfter` snapshots if given, as
 * a click on Stop would: the runner honors a signal fired from
 * `onSnapshot`. Keeps the snapshots it delivered, for the CLI to read.
 */
class RecordingRunner implements SimulationRunner {
  private readonly runner = new InProcessSimulationRunner({ registry });
  readonly snapshots: MetricsSnapshot[] = [];
  private readonly stopAfter: number | undefined;

  constructor(stopAfter?: number) {
    this.stopAfter = stopAfter;
  }

  run(input: SimulationRunInput): Promise<SimulationOutcome> {
    // Fires on the panel's Stop, or after `stopAfter` snapshots.
    const stop = new AbortController();
    input.stopSignal?.addEventListener("abort", () => {
      stop.abort();
    });
    return this.runner.run({
      ...input,
      stopSignal: stop.signal,
      onSnapshot: (snapshot) => {
        this.snapshots.push(snapshot);
        input.onSnapshot?.(snapshot);
        if (this.snapshots.length === this.stopAfter) stop.abort();
      },
    });
  }
}

/** A template's workload, by the start of its name, run in the panel. */
interface PanelRunInput {
  readonly project: Project;
  readonly workloadName: string;
  readonly stopAfter?: number;
}

/** What the panel was given to run, and what the CLI makes of it. */
interface PanelRun {
  readonly cliVerdict: string;
  readonly cliSummaries: string[];
  /** How many fixes the findings suggest, each counted once. */
  readonly cliFixCount: number;
}

/**
 * Renders the project in a wide window, picks the workload in the project
 * bar, runs it to the end (or the stop), and words the same snapshots as
 * the CLI does.
 */
async function runInPanel(input: PanelRunInput): Promise<PanelRun> {
  const { project, workloadName, stopAfter } = input;
  const runner = new RecordingRunner(stopAfter);
  const useCases = fakeUseCases({
    runSimulation: new RunSimulation({ runner, registry }),
  });
  stubDiagramBrowserApis();
  stubWindowWidth("wide");
  render(
    <UseCasesProvider useCases={useCases}>
      <OpenedProject
        record={{ ...sampleRecord, project, layout: { nodes: {}, groups: [] } }}
        shell={TEST_SHELL}
      />
    </UseCasesProvider>,
  );
  const workload = project.workloads.find((w) =>
    w.name.startsWith(workloadName),
  );
  if (workload === undefined) throw new Error(`No ${workloadName} workload`);
  fireEvent.change(screen.getByLabelText("Workload"), {
    target: { value: workload.id },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await Promise.resolve();
  });
  return cliReading({
    project,
    workloadId: workload.id,
    snapshots: runner.snapshots,
  });
}

/** The CLI's verdict, and each finding's numbered first line. */
function cliReading(run: Parameters<typeof findRun>[0]): PanelRun {
  const detectors = createDetectors();
  const findings = findRun(run, detectors);
  const wording = {
    phrasebook: createPhrasebook({ project: run.project, detectors }),
    nameOf: componentNames(run.project, createAwsComponentRegistry()),
  };
  const summaries = formatFindings(findings, wording)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[\d.]+\. (Failure|Warning|Note): /.test(line));
  return {
    cliVerdict: formatVerdict(findings.verdict, wording),
    cliSummaries: summaries,
    cliFixCount: suggestedFixes(findings).length,
  };
}

/** The run's status: the run group's first status region. */
function runStatus(): string | null | undefined {
  const group = screen.getByRole("group", { name: "Run" });
  return within(group).getAllByRole("status")[0]?.textContent;
}

/** The section the verdict's title names. */
function verdictRegion(): HTMLElement {
  return screen.getByRole("region", { name: /^(Healthy|Degraded|Failing)/ });
}

/** The verdict as the CLI prints it: "<title>. <summary>", then its lines. */
function panelVerdict(): string {
  const region = verdictRegion();
  const title = region.querySelector("h4")?.textContent ?? "";
  const lines = [
    ...(region.querySelector("div")?.querySelectorAll("p") ?? []),
  ].map((p) => p.textContent);
  const [summary, ...rest] = lines;
  return [`${title}. ${String(summary)}`, ...rest].join("\n");
}

/** Each finding's summary line, in order, causes after what they explain. */
function panelSummaries(): string[] {
  return within(verdictRegion())
    .queryAllByRole("button", { name: /^About finding/ })
    .map(
      (button) => button.closest("li")?.querySelector("p")?.textContent ?? "",
    );
}

/** The list item of the finding numbered `number`, e.g. "1.1". */
function findingItem(number: string): HTMLElement {
  const button = screen.getByRole("button", {
    name: `About finding ${number}`,
  });
  const item = button.closest("li");
  if (item === null) throw new Error(`finding ${number} isn't in a list`);
  return item;
}

describe("the run panel's findings, Template A, lunch rush", () => {
  let cli: PanelRun;
  beforeAll(async () => {
    cli = await runInPanel({ project: projectA, workloadName: "Lunch rush" });
  }, RUN_TIMEOUT_MS);
  afterAll(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if the panel words the verdict or a finding other than the CLI
  // does, or lists the findings in another order.
  it("says what the CLI says", () => {
    expect(panelVerdict()).toBe(cli.cliVerdict);
    expect(panelSummaries()).toEqual(cli.cliSummaries);
  });

  // Fails if the explanation isn't headed by the run's workload, its parts
  // are out of order, or Try lists a fix twice or drops one, against the
  // count `suggestedFixes` gives for the same snapshots.
  it("explains the run under its workload: the verdict, Why, then Try, each fix once", () => {
    const explanation = screen.getByRole("region", { name: /^Run: / });
    const headings = within(explanation)
      .getAllByRole("heading")
      .map((heading) => heading.textContent);
    expect(headings[0]).toMatch(/^Run: Lunch rush/);
    expect(headings.slice(1)).toEqual(["Failing", "Why", "Try"]);
    const tryList = within(explanation).getByRole("heading", { name: "Try" })
      .nextElementSibling as HTMLElement;
    const fixes = within(tryList)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(fixes.length).toBeGreaterThan(0);
    expect(fixes).toHaveLength(cli.cliFixCount);
    expect(new Set(fixes).size).toBe(fixes.length);
  });

  // Fails if the run isn't read as failing, the connections failure isn't
  // first, or the queryWorkers note isn't nested beneath it.
  it("is failing, with the connections failure first and its cause beneath it", () => {
    expect(verdictRegion().querySelector("h4")?.textContent).toBe("Failing");
    const first = findingItem("1");
    expect(first.querySelector("p")?.textContent).toMatch(
      /^1\. Failure: 28,841 requests failed with orders-db: too-many-connections/,
    );
    const cause = findingItem("1.1");
    expect(first.contains(cause)).toBe(true);
    expect(cause.querySelector("p")?.textContent).toMatch(
      /^1\.1\. Note: .*orders-db's queryWorkers/,
    );
  });

  // Fails if the run's status stops announcing the verdict's title.
  it("announces the verdict in the run's status", () => {
    expect(runStatus()).toBe(
      "Finished Lunch rush, 20 s at 2,000 requests/s. Failing.",
    );
  });
});

/** The fixes the run's explanation lists under Try, in order. */
function tryFixes(): string[] {
  const explanation = screen.getByRole("region", { name: /^Run: / });
  const tryList = within(explanation).getByRole("heading", { name: "Try" })
    .nextElementSibling as HTMLElement;
  return within(tryList)
    .getAllByRole("listitem")
    .map((li) => li.textContent);
}

describe("the run panel's findings, Template C, lunch rush", () => {
  let cli: PanelRun;
  beforeAll(async () => {
    cli = await runInPanel({ project: projectC, workloadName: "Lunch rush" });
  }, RUN_TIMEOUT_MS);
  afterAll(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if the panel words the verdict or a finding other than the CLI.
  it("says what the CLI says", () => {
    expect(panelVerdict()).toBe(cli.cliVerdict);
    expect(panelSummaries()).toEqual(cli.cliSummaries);
  });

  // Fails if the failure stops leading with where the requests failed and
  // then naming the policy store's refusal as its cause, or API Gateway's
  // advice for authorizer-failed stops coming first, so Try no longer leads
  // with the template's fix.
  it("is failing at the authorizer, and Try leads with the authorizer's cache", () => {
    expect(verdictRegion().querySelector("h4")?.textContent).toBe("Failing");
    expect(findingItem("1").querySelector("p")?.textContent).toBe(
      "1. Failure: 53,898 requests failed at API Gateway from 11 s to 52 s: its authorizer failed, because policy-store refused it: throttled.",
    );
    expect(tryFixes()[0]).toMatch(/turn the authorizer's result cache on/);
  });

  // Fails if the cache fix stops following its AWS words with links to the
  // authorizer steps it's about, or lists a fix that isn't about one.
  it("follows the cache fix's words with links to the authorizer steps", () => {
    const linked = tryFixes().filter((fix) => fix.includes("In this project"));
    expect(linked).toHaveLength(2);
    expect(linked[0]).toMatch(/turn the authorizer's result cache on/);
    expect(linked[1]).toMatch(/^In AWS: Cache decisions in the Lambda/);
    for (const fix of linked) {
      expect(fix).toMatch(/In this project: Get order's, Create order's \(/);
    }
  });
});

describe("the run panel's findings, Template C, steady day", () => {
  let cli: PanelRun;
  beforeAll(async () => {
    cli = await runInPanel({ project: projectC, workloadName: "Steady day" });
  }, RUN_TIMEOUT_MS);
  afterAll(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if the panel words the verdict or a finding other than the CLI,
  // or reads a run with a handful of failures as anything but failing.
  it("is failing, with the authorizer failure first and the drained bucket after it", () => {
    expect(panelVerdict()).toBe(cli.cliVerdict);
    expect(panelSummaries()).toEqual(cli.cliSummaries);
    expect(verdictRegion().querySelector("h4")?.textContent).toBe("Failing");
    expect(panelSummaries()).toEqual([
      expect.stringMatching(
        /^1\. Failure: 4 requests failed at API Gateway from 55 s to 57 s: its authorizer failed/,
      ),
      expect.stringMatching(
        /^2\. Note: policy-store's isAuthorizedWithTokenRate bucket drained/,
      ),
    ]);
  });
});

describe("the run panel's findings, Template B, long rush", () => {
  let cli: PanelRun;
  beforeAll(async () => {
    cli = await runInPanel({ project: projectB, workloadName: "Long rush" });
  }, RUN_TIMEOUT_MS);
  afterAll(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if the panel words the verdict or a finding other than the CLI.
  it("says what the CLI says", () => {
    expect(panelVerdict()).toBe(cli.cliVerdict);
    expect(panelSummaries()).toEqual(cli.cliSummaries);
  });

  // Fails if a degraded verdict stops naming its top warning in the short
  // form, the late-async-work finding's.
  it("is degraded, and the verdict names the late-async-work warning", () => {
    expect(verdictRegion().querySelector("h4")?.textContent).toBe("Degraded");
    expect(panelVerdict()).toContain(
      "All 273,539 answered requests succeeded, but work queued in orders-queue finished past the 29 s API Gateway waits for fn-api;",
    );
    expect(findingItem("1").querySelector("p")?.textContent).toMatch(
      /^1\. Warning: Work queued in orders-queue finished/,
    );
  });
});

describe("the run panel's findings, Template A, steady day", () => {
  let cli: PanelRun;
  beforeAll(async () => {
    cli = await runInPanel({ project: projectA, workloadName: "Steady day" });
  }, RUN_TIMEOUT_MS);
  afterAll(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if a healthy run loses its closest-to-failing line, or shows a
  // finding where the CLI has none.
  it("is healthy, with a closest-to-failing line and no findings", () => {
    expect(panelVerdict()).toBe(cli.cliVerdict);
    expect(verdictRegion().querySelector("h4")?.textContent).toBe("Healthy");
    expect(panelVerdict()).toMatch(
      /\nClosest to failing: orders-db connections/,
    );
    expect(panelSummaries()).toEqual([]);
    expect(within(verdictRegion()).getByText("None.")).toBeTruthy();
  });
});

describe("the run panel's findings, a run stopped early", () => {
  beforeAll(async () => {
    await runInPanel({
      project: projectA,
      workloadName: "Lunch rush",
      stopAfter: 30,
    });
  }, RUN_TIMEOUT_MS);
  afterAll(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if a run that didn't reach its workload's end reads as finished.
  it("reads 'so far'", () => {
    expect(verdictRegion().querySelector("h4")?.textContent).toBe(
      "Failing so far",
    );
    expect(runStatus()).toMatch(
      /^Stopped Lunch rush.* after 30 of 60 simulated seconds\. Failing so far\.$/,
    );
  });
});
