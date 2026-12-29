// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleSnapshot } from "../../application/testing/sample-snapshots";
import type { CacheMetrics } from "../../domain/metrics/metrics-snapshot";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import { withAuthorizer } from "./testing/authorizer-failed-run";
import { revealButton } from "./testing/canvas-panels";
import {
  clickRun,
  inspector,
  renderOpenedProject as renderProject,
  type RenderedProject,
} from "./testing/render-opened-project";

// UX design §9's "A cache's results are on its step": the step's part of the
// run, its owner's line, and the Run tab's Caches table. What the words say is
// tested in Node, in `application/run-analysis/cache-in-run.test.ts`.

/** The authorizer step's cache, API Gateway's, over 10 lookups of which 9 hit. */
function authorizerCache(overrides: Partial<CacheMetrics> = {}): CacheMetrics {
  const workflow = withAuthorizer().workflows[0];
  return {
    stepId: "auth",
    ownerId: "api",
    workflowId: workflow?.id ?? "",
    componentId: "fn",
    ttlSeconds: 60,
    hitRatio: 0.9,
    plannedRequestsPerSec: 10,
    keyCount: 100,
    state: "caching",
    lookups: 10,
    hits: 9,
    misses: 1,
    missesBy: { cold: 0, expired: 1, inFlight: 0 },
    ...overrides,
  };
}

async function renderCachedRun(cache: CacheMetrics): Promise<RenderedProject> {
  const rendered = renderProject({ project: withAuthorizer() });
  clickRun();
  rendered.runner.send({ ...sampleSnapshot({ second: 1 }), caches: [cache] });
  await rendered.runner.finish();
  return rendered;
}

function inThisRun(): HTMLElement {
  return within(inspector()).getByRole("region", { name: "In this run" });
}

describe("OpenedProject's cache results", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if the owner's In this run leaves out its cache's lines, or the
  // line isn't the got share against the expected one.
  it("gives the owner a line on each of its caches", async () => {
    await renderCachedRun(authorizerCache());

    fireEvent.click(revealButton(/^API \(/));

    expect(within(inThisRun()).getByText(/^Its cache of /).textContent).toMatch(
      /got 90\.0% of 10 lookups, against 90\.0% expected\./,
    );
  });

  // Fails if the owner's line for an off cache says anything but that every
  // request called the component, or it has no link to the step.
  it("says an owner's cache was off, so every request made the call", async () => {
    await renderCachedRun(
      authorizerCache({
        state: "disabled",
        ttlSeconds: 0,
        keyCount: undefined,
        lookups: 0,
        hits: 0,
        misses: 0,
        missesBy: { cold: 0, expired: 0, inFlight: 0 },
      }),
    );

    fireEvent.click(revealButton(/^API \(/));

    expect(within(inThisRun()).getByText(/^Its cache of /).textContent).toMatch(
      /was off, so every request called/,
    );
    expect(
      within(inThisRun()).getByRole("button", { name: /^See the step for / }),
    ).toBeTruthy();
  });

  // Fails if the step's In this run shows no Expected and Got labels, or
  // its lookups, hits, and misses aren't the run's.
  it("shows a step's lookups, hits, misses, and its expected and got shares", async () => {
    await renderCachedRun(authorizerCache());
    fireEvent.click(revealButton(/^API \(/));

    fireEvent.click(
      within(inThisRun()).getByRole("button", { name: /^See the step for / }),
    );

    const part = inThisRun();
    const cells = [...part.querySelectorAll("tbody td")].map(
      (cell) => cell.textContent,
    );
    expect(cells).toEqual(["10", "9", "1"]);
    expect(part.textContent).toContain("Expected: 90.0%. Got: 90.0%.");
  });

  // Fails if the Run tab has no Caches table for a run with a cache, a row's
  // hits and misses don't add up to its lookups, or the off note shows for
  // a cache that's on.
  it("adds a Caches table to the Run tab whose rows add up", async () => {
    await renderCachedRun(authorizerCache());

    const table = screen.getByRole("table", { name: "Caches (run totals)" });

    const rows = [...table.querySelectorAll("tbody tr")].map((row) =>
      [...row.querySelectorAll("td")].map((cell) => Number(cell.textContent)),
    );
    expect(rows).toHaveLength(1);
    for (const [, lookups = 0, hits = 0, misses = 0] of rows) {
      expect(hits + misses).toBe(lookups);
    }
    expect(screen.getByText("Hits + misses = lookups.")).toBeTruthy();
    expect(screen.queryByText(/With its cache off/)).toBeNull();
  });

  // Fails if the off note is missing when a step's cache is off.
  it("says what an off cache does under the Caches table", async () => {
    await renderCachedRun(
      authorizerCache({
        state: "disabled",
        lookups: 0,
        hits: 0,
        misses: 0,
        missesBy: { cold: 0, expired: 0, inFlight: 0 },
      }),
    );

    expect(
      screen.getByText(
        "With its cache off, a step makes every call, and looks nothing up.",
      ),
    ).toBeTruthy();
  });

  // Fails if a run with no caches still gets a Caches table.
  it("has no Caches table for a run without caches", async () => {
    const rendered = renderProject({ project: withAuthorizer() });
    clickRun();
    rendered.runner.send(sampleSnapshot({ second: 1 }));
    await rendered.runner.finish();

    expect(
      screen.queryByRole("table", { name: "Caches (run totals)" }),
    ).toBeNull();
  });
});
