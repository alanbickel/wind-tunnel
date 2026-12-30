// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project } from "../../domain/model/project";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import {
  details,
  PROD,
  press,
  select,
  undoText,
} from "./testing/account-panels";
import { dockRegion } from "./testing/canvas-panels";
import {
  cantRunRegion,
  clickRun,
  overview,
  renderOpenedProject,
  savedRecord,
  statusRegions,
} from "./testing/render-opened-project";

/** Types into the field and leaves it, as a user tabbing on would. */
function typeAndLeave(input: HTMLInputElement, text: string): void {
  input.focus();
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

/** PROD (API and Function in prod), plus Authorizer (Lambda) in prod, each reserving what's given. */
function withReservations(
  reservations: Readonly<Record<string, number | undefined>>,
): Project {
  const { architecture } = PROD;
  const fn = architecture.components.find((c) => c.id === "fn");
  if (fn === undefined) throw new Error("the sample has fn");
  const authorizer = { ...fn, id: "authorizer", name: "Authorizer" };
  const components = [...architecture.components, authorizer].map((c) => {
    const reserved = reservations[c.id];
    if (reserved === undefined) return c;
    return { ...c, config: { ...c.config, reservedConcurrency: reserved } };
  });
  const [prod] = architecture.accountGroups;
  if (prod === undefined) throw new Error("PROD has an account");
  const accountGroups = [
    { ...prod, componentIds: [...prod.componentIds, "authorizer"] },
  ];
  return {
    ...PROD,
    architecture: { ...architecture, components, accountGroups },
  };
}

/** Function and Authorizer, neither reserving. */
const NONE = withReservations({});

/** Function reserving 950, which leaves prod's other function under the 100 AWS keeps. */
const OVER = withReservations({ fn: 950 });

/** A Lambda component's Reserved concurrency field, in Details. */
function reservedField(): HTMLInputElement {
  return within(details()).getByRole<HTMLInputElement>("textbox", {
    name: "Reserved concurrency",
  });
}

/** What the elements a field's `aria-describedby` names say. */
function described(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" | ");
}

const OVER_SENTENCE =
  "In prod, the Lambda functions reserve 950 in all, but at most 900 can be reserved: AWS keeps 100 unreserved.";

// A Lambda function's reserved concurrency, what it leaves its account, and
// reserving too much (UX §4, "Accounts"; ADR-0027 decision 5.3).

describe("OpenedProject's reserved concurrency", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(cleanup);

  // Fails if the field has no placeholder while unset, shows a default note
  // or Reset for a setting whose default is unset, doesn't say what a
  // reservation leaves once set, or setting it leaves the run's out-of-date
  // mark off.
  it("sets a reservation and shows what it leaves, with the field empty and no Reset while unset", async () => {
    const { projects, runner } = renderOpenedProject({ project: NONE });
    clickRun();
    await runner.finish();
    select(/^Function \(Lambda\)/);
    expect(statusRegions()[1].textContent).not.toBe("Out of date");

    expect(reservedField().value).toBe("");
    expect(reservedField().placeholder).toBe("Unreserved");
    expect(
      within(details()).queryByRole("button", {
        name: "Reset to default: Reserved concurrency",
      }),
    ).toBeNull();

    typeAndLeave(reservedField(), "100");

    const saved = await savedRecord(projects, (r) =>
      r.project.architecture.components.some(
        (c) => c.id === "fn" && "reservedConcurrency" in c.config,
      ),
    );
    expect(
      saved.project.architecture.components.find((c) => c.id === "fn")?.config,
    ).toMatchObject({ reservedConcurrency: 100 });
    expect(undoText()).toBe("Undo change Function's reserved concurrency");
    expect(statusRegions()[1].textContent).toBe("Out of date");
    expect(described(reservedField())).toContain(
      "Leaves 900 of prod's 1,000 for its other function.",
    );
  });

  // Fails if emptying the field stores a value (null, 0) instead of dropping
  // the key, takes a step to undo different from the change, or leaves the
  // run's out-of-date mark off.
  it("clears a reservation by emptying the field, which stores no key", async () => {
    const reserved = withReservations({ fn: 100 });
    const { projects, runner } = renderOpenedProject({ project: reserved });
    clickRun();
    await runner.finish();
    select(/^Function \(Lambda\)/);
    expect(reservedField().value).toBe("100");
    expect(statusRegions()[1].textContent).not.toBe("Out of date");

    typeAndLeave(reservedField(), "");

    const saved = await savedRecord(
      projects,
      (r) =>
        r.project.architecture.components.find((c) => c.id === "fn")?.config[
          "reservedConcurrency"
        ] === undefined,
    );
    const fn = saved.project.architecture.components.find((c) => c.id === "fn");
    expect(Object.hasOwn(fn?.config ?? {}, "reservedConcurrency")).toBe(false);
    expect(undoText()).toBe("Undo clear Function's reserved concurrency");
    expect(statusRegions()[1].textContent).toBe("Out of date");
    expect(reservedField().value).toBe("");
  });

  // Fails if a draft that isn't a whole number saves, or says nothing.
  it("doesn't save a reservation that isn't a whole number", async () => {
    const { projects } = renderOpenedProject({ project: NONE });
    select(/^Function \(Lambda\)/);

    typeAndLeave(reservedField(), "1.5");

    expect(reservedField().getAttribute("aria-invalid")).toBe("true");
    expect((await projects.get(NONE.id)).status).toBe("missing");
  });

  // Fails if a box's Account limits keeps the plain line when a function in
  // its account reserves, or shows the wrong side of it for the one that
  // reserves and the one that shares.
  it("words a box's Account limits by what it reserves or shares", () => {
    renderOpenedProject({ project: withReservations({ fn: 100 }) });

    select(/^Function \(Lambda\)/);
    expect(details().textContent).toContain(
      "Concurrency: its own 100, reserved out of prod's 1,000",
    );
    expect(
      within(details()).getByRole("button", { name: "prod" }),
    ).toBeTruthy();

    select(/^Authorizer \(Lambda\)/);
    expect(details().textContent).toContain(
      "Concurrency: shares what prod leaves unreserved, 900 of 1,000",
    );
  });

  // Fails if an account with no reservations stops saying its quota shared,
  // or its Lambda section doesn't say who reserves and what's left.
  it("says on the account what its functions reserve", () => {
    const { change } = renderOpenedProject({ project: NONE });
    select(/^prod: /);
    expect(details().textContent).toContain(
      "None reserved: Function and Authorizer share all 1,000.",
    );

    change(withReservations({ authorizer: 100 }));

    expect(details().textContent).toContain(
      "Reserved: Authorizer 100. Leaves 900 for Function.",
    );
  });
});

describe("OpenedProject's reserving too much", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(cleanup);

  // Fails if the account's band doesn't say it's over-reserved, or says it
  // while the reservations fit.
  it("marks the account's band", () => {
    const { change } = renderOpenedProject({ project: NONE });
    expect(screen.queryByText("over-reserved")).toBeNull();

    change(OVER);

    expect(screen.getAllByText("over-reserved").length).toBeGreaterThan(0);
  });

  // Fails if the reserving function's field isn't tied to the sentence by
  // aria-describedby, is marked invalid (the value saved), or the account's
  // name isn't a link that selects the account.
  it("shows the sentence under the reserving function's field, with the account as a link", () => {
    renderOpenedProject({ project: OVER });
    select(/^Function \(Lambda\)/);

    const field = reservedField();
    expect(field.getAttribute("aria-invalid")).toBe("false");
    expect(described(field)).toContain(OVER_SENTENCE);
    expect(described(field)).toContain("Runs stop until it's fixed.");
    // The note on what it leaves gives way to the problem.
    expect(described(field)).not.toContain("Leaves");

    const note = within(details()).getByText(/Runs stop until it's fixed/);
    press(within(note).getByRole("button", { name: "prod" }));

    expect(
      within(details()).getByRole("textbox", { name: "Name" }),
    ).toBeTruthy();
  });

  // Fails if the account's Concurrency quota doesn't show the sentence too,
  // or shows it for a function that doesn't reserve.
  it("shows the sentence under the account's Concurrency quota", () => {
    renderOpenedProject({ project: OVER });
    select(/^prod: /);

    const quota = within(details()).getByRole<HTMLInputElement>("textbox", {
      name: "Concurrency",
    });
    expect(described(quota)).toContain(OVER_SENTENCE);
  });

  // Fails if the overview lists the account's issue more than once, lists
  // the workload whose only problem it is, or doesn't select the account.
  it("lists it once in the overview, selecting the account, and not the workload", () => {
    renderOpenedProject({ project: OVER });

    const problems = within(overview());
    expect(problems.getAllByText(/reserve 950 in all/)).toHaveLength(1);
    expect(problems.queryByText(/can't run yet/)).toBeNull();

    press(problems.getByRole("button", { name: "prod" }));

    expect(
      within(details()).getByRole("textbox", { name: "Name" }),
    ).toBeTruthy();
  });

  // Fails if Run can be pressed, or the reason beside Run isn't "Can't run:
  // prod's functions reserve too much" with the name as a button that
  // selects the account, or the reason gains a link of any other kind.
  it("stops Run, with the reason beside it", () => {
    const { runner } = renderOpenedProject({ project: OVER });
    const run = screen.getByRole("button", { name: "Run" });

    expect(run.getAttribute("aria-disabled")).toBe("true");
    expect(cantRunRegion().textContent).toBe(
      "▲ Can't run: prod's functions reserve too much",
    );
    const links = within(cantRunRegion()).getAllByRole("button");
    expect(links.map((link) => link.textContent)).toEqual(["prod"]);
    fireEvent.click(run);
    expect(runner.runs).toBe(0);

    press(within(cantRunRegion()).getByRole("button", { name: "prod" }));

    expect(
      within(details()).getByRole("textbox", { name: "Name" }),
    ).toBeTruthy();
  });

  // Fails if lowering a reservation leaves any of the marks, the reason
  // beside Run, or the problem in the overview behind.
  it("clears everywhere when a reservation is lowered", () => {
    const { change } = renderOpenedProject({ project: OVER });

    change(withReservations({ fn: 100 }));

    expect(screen.queryByText("over-reserved")).toBeNull();
    expect(cantRunRegion().textContent).toBe("");
    expect(within(overview()).queryByText(/reserve 950/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Run" }).getAttribute("aria-disabled"),
    ).toBe("false");
  });

  // Fails if raising the account's quota doesn't end the problem as lowering
  // a reservation does.
  it("clears when the account's quota is raised", () => {
    const { change } = renderOpenedProject({ project: OVER });
    const [prod] = OVER.architecture.accountGroups;
    if (prod === undefined) throw new Error("PROD has an account");
    const raised: Project = {
      ...OVER,
      architecture: {
        ...OVER.architecture,
        accountGroups: [{ ...prod, quotas: { lambda: { concurrency: 2000 } } }],
      },
    };

    change(raised);

    expect(screen.queryByText("over-reserved")).toBeNull();
    expect(cantRunRegion().textContent).toBe("");
  });

  // Fails if starting the problem isn't announced politely with what stops,
  // or ending it isn't announced as fitting again.
  it("announces when it starts and when it ends", () => {
    const { change } = renderOpenedProject({ project: NONE });
    expect(dockRegion().textContent).toBe("");

    change(OVER);
    expect(dockRegion().textContent).toBe(
      "prod's functions now reserve too much: runs are stopped until it's fixed.",
    );

    change(withReservations({ fn: 100 }));
    expect(dockRegion().textContent).toBe("prod's reservations fit again.");
    expect(statusRegions()).toHaveLength(2);
  });
});
