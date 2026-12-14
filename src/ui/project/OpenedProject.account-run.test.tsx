// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleRecord } from "../../application/testing/sample-record";
import { sampleSnapshot } from "../../application/testing/sample-snapshots";
import type { AccountLimitUse } from "../../domain/metrics/metrics-snapshot";
import type { Project } from "../../domain/model/project";
import { preloadBeforeAll } from "../shared/testing/preload-before-all";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import { PROD, press, select } from "./testing/account-panels";
import {
  clickRun,
  detailsHeading,
  inspector,
  renderOpenedProject,
  runExplanation,
  selectTheRun,
  type RenderedProject,
} from "./testing/render-opened-project";

// UX design §4's "After a run" and §5's finding at an account's limit, as
// the screen shows them; what the account's part holds is tested in Node, in
// `application/run-analysis/account-in-run.test.ts`. PROD's prod (acct-1)
// holds API and Function; Table is in the default account.

/** The default account's ID: ui/ may import only types from domain/. */
const IMPLICIT_ACCOUNT_ID = "implicit-account";

/** Lambda concurrency of 3, all held, that refused one of Function's requests. */
const FULL: AccountLimitUse = {
  type: "lambda",
  memberIds: ["fn"],
  kind: "concurrency",
  name: "concurrency",
  whenFull: { kind: "refuse", reason: "throttled" },
  limit: 3,
  current: 3,
  peak: 3,
  refused: 1,
};

/** A second in which the account's concurrency throttles one of Function's calls. */
function throttledSecond(accountId: string) {
  return sampleSnapshot({
    second: 1,
    read: { started: 4, failed: 1, failures: { "fn: throttled": 1 } },
    fn: { arrivals: 4, rejected: 1, peakInProgress: 3, inProgress: 3 },
    accounts: { [accountId]: { limits: [FULL] } },
  });
}

/** Runs `project` to the end, its account `accountId` throttling Function. */
async function renderThrottled(
  project: Project,
  accountId: string,
): Promise<RenderedProject> {
  const rendered = renderOpenedProject({ project });
  clickRun();
  rendered.runner.send(throttledSecond(accountId));
  await rendered.runner.finish();
  return rendered;
}

function inThisRun(): HTMLElement {
  return within(inspector()).getByRole("region", { name: "In this run" });
}

/** The run's explanation's first finding, whose button starts with its number. */
function firstFinding(): HTMLElement {
  const [first] = within(runExplanation()).getAllByRole("button", {
    name: /^\d+(\.\d+)*\. /,
  });
  if (first === undefined) throw new Error("The run has a finding");
  return first;
}

/** The canvas element drawn for a box or a group's boundary. */
async function drawn(selector: string): Promise<Element> {
  return waitFor(() => {
    const found = document.querySelector(selector);
    if (found === null) throw new Error(`Nothing drawn for ${selector}`);
    return found;
  });
}

async function isMarked(selector: string): Promise<boolean> {
  return (await drawn(selector)).classList.contains("selected");
}

/** Opens the first finding's details, where its reasons name the account. */
function openFindingDetails(): HTMLElement {
  fireEvent.click(
    within(runExplanation()).getByRole("button", { name: "About finding 1" }),
  );
  return runExplanation();
}

/** Whether the explanation's selected finding is shown. */
function selectedFindingIsShown(): void {
  expect(firstFinding().getAttribute("aria-current")).toBe("true");
}

describe("OpenedProject's accounts after a run", () => {
  preloadBeforeAll(() => import("../diagram/DiagramCanvas"));
  preloadBeforeAll(() => import("../charts/ChartPlot"));
  beforeEach(stubDiagramBrowserApis);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if the account's In this run lacks its refused line or its gauge,
  // or the gauge isn't a meter named by the limit with its peak and limit.
  it("shows an account's refused line and a meter for each limit", async () => {
    await renderThrottled(PROD, "acct-1");

    select(/^prod: /);

    const part = inThisRun();
    expect(
      within(part).getByText("Refused 1 request at its Lambda concurrency"),
    ).toBeTruthy();
    const meter = within(part).getByRole("meter", {
      name: "Lambda concurrency",
    });
    expect(meter.getAttribute("aria-valuenow")).toBe("3");
    expect(meter.getAttribute("aria-valuemax")).toBe("3");
    expect(within(part).getByText("3 of 3 · 100%")).toBeTruthy();
    expect(within(part).getByText(/At the peak: Function 3\.$/)).toBeTruthy();
  });

  // Fails if the default account's inspector has no In this run, or its
  // gauge is missing.
  it("gives the default account the same In this run", async () => {
    await renderThrottled(sampleRecord.project, IMPLICIT_ACCOUNT_ID);

    select(/^Default account: /);

    expect(
      within(inThisRun()).getByRole("meter", { name: "Lambda concurrency" }),
    ).toBeTruthy();
  });

  // Fails if a member's In this run lacks the "Shared in" heading or the
  // shared gauge, or the account's name in it doesn't select the account.
  it("shows a member's shared gauge, headed by a link to its account", async () => {
    await renderThrottled(PROD, "acct-1");
    select(/^Function \(/);

    const heading = within(inThisRun()).getByRole("heading", {
      name: "Shared in prod",
    });
    expect(
      within(inThisRun()).getByRole("meter", { name: "Lambda concurrency" }),
    ).toBeTruthy();
    fireEvent.click(within(heading).getByRole("button", { name: "prod" }));

    expect(detailsHeading().textContent).toBe("prod · Account");
  });

  // Fails if selecting a finding at an account's limit doesn't mark the
  // account's boundary, or doesn't mark the member it names.
  it("marks the account and its named members for a finding at its limit", async () => {
    await renderThrottled(PROD, "acct-1");

    fireEvent.click(firstFinding());

    selectedFindingIsShown();
    expect(await isMarked('[data-group-id="acct-1"]')).toBe(true);
    expect(await isMarked('.react-flow__node[data-id="fn"]')).toBe(true);
    expect(await isMarked('.react-flow__node[data-id="table"]')).toBe(false);
  });

  // Fails if a finding at the default account's limit marks anything but
  // the members it names: it has no boundary to mark.
  it("marks only the members for a finding at the default account's limit", async () => {
    await renderThrottled(sampleRecord.project, IMPLICIT_ACCOUNT_ID);

    fireEvent.click(firstFinding());

    selectedFindingIsShown();
    expect(await isMarked('.react-flow__node[data-id="fn"]')).toBe(true);
    expect(document.querySelector("[data-group-id].selected")).toBeNull();
  });

  // Fails if the account's name in a finding isn't a button, or the mouse or
  // the keyboard on it doesn't select the account.
  it("selects the account from its name in a finding, by mouse and keyboard", async () => {
    await renderThrottled(PROD, "acct-1");
    const name = () =>
      within(openFindingDetails()).getByRole("button", { name: "prod" });

    fireEvent.click(name());
    expect(detailsHeading().textContent).toBe("prod · Account");

    selectTheRun();
    press(name());
    expect(detailsHeading().textContent).toBe("prod · Account");
  });

  // Fails if the default account's name in a finding doesn't select it.
  it("selects the default account from its name in a finding", async () => {
    await renderThrottled(sampleRecord.project, IMPLICIT_ACCOUNT_ID);

    const name = within(openFindingDetails()).getByRole("button", {
      name: "the default account",
    });
    fireEvent.click(name);

    expect(detailsHeading().textContent).toBe("Default account");
  });

  // Fails if the name of an account the project no longer has is still a
  // button, or is dropped from the finding.
  it("leaves a gone account's name as plain text", async () => {
    const { change } = await renderThrottled(PROD, "acct-1");

    change(sampleRecord.project);

    const explanation = openFindingDetails();
    expect(
      within(explanation).queryByRole("button", { name: "prod" }),
    ).toBeNull();
    expect(explanation.textContent).toContain("prod's Lambda concurrency");
  });
});
