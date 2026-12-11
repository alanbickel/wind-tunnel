// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProjectRecord } from "../../application/ports/project-record";
import type { Project } from "../../domain/model/project";
import { sampleRecord } from "../../application/testing/sample-record";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import { pressUndo, revealButton } from "./testing/canvas-panels";
import {
  clickRun,
  detailsHeading,
  renderOpenedProject,
  savedRecord,
  statusRegions,
} from "./testing/render-opened-project";

// The sample has Backend (Function, Table) as a visual group; API is in
// none. These add an account, prod, of API and Function, so Table is in the
// default account.

function projectWithAccounts(componentIds: readonly string[][]): Project {
  const { project } = sampleRecord;
  const accountGroups = componentIds.map((ids, index) => ({
    id: `acct-${String(index + 1)}`,
    name: index === 0 ? "prod" : `acct-${String(index + 1)}`,
    componentIds: ids,
    quotas: {},
  }));
  return {
    ...project,
    architecture: { ...project.architecture, accountGroups },
  };
}

const PROD = projectWithAccounts([["api", "fn"]]);
const EVERYTHING = projectWithAccounts([["api", "fn", "table"]]);

function press(button: HTMLElement): void {
  button.focus();
  fireEvent.click(button);
}

/** Selects what a row of the dock's lists names. */
function select(name: string | RegExp): void {
  press(revealButton(name));
}

function details(): HTMLElement {
  return screen.getByRole("region", { name: "Details" });
}

/** The boundary on the canvas of the group with this id. */
async function boundary(id: string): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>(
      `[data-group-id="${id}"]`,
    );
    if (found === null) throw new Error(`No boundary for ${id}`);
    return found;
  });
}

/** The boxes on the canvas that are marked as the selection. */
function markedBoxes(): (string | null)[] {
  return [
    ...document.querySelectorAll(
      ".react-flow__node-default.selected[aria-label]",
    ),
  ].map((node) => node.getAttribute("aria-label"));
}

/** The default account's row in the Components tab. */
function defaultRow(): HTMLElement {
  return revealButton(/^Default account: /);
}

describe("OpenedProject's accounts", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(cleanup);

  // Fails if selecting an account's row doesn't show its inspector, mark the
  // boundary, or mark its row.
  it("selects an account from its row, marking its boundary and row", async () => {
    renderOpenedProject({ project: PROD });

    select(/^prod: /);

    expect(detailsHeading().textContent).toBe("prod · Account");
    expect(
      within(details())
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(expect.arrayContaining(["API", "Function"]));
    expect((await boundary("acct-1")).classList).toContain("selected");
    expect(
      screen
        .getAllByRole("button", { current: true })
        .map((b) => b.textContent),
    ).toEqual(["prod: API, Function"]);
  });

  // Fails if Enter on an account's tab stop, or a click on its band, doesn't
  // select the account.
  it("selects an account from its tab stop and its band", async () => {
    renderOpenedProject({ project: PROD });

    fireEvent.keyDown(await boundary("acct-1"), {
      key: "Enter",
    });
    expect(detailsHeading().textContent).toBe("prod · Account");
    cleanup();

    renderOpenedProject({ project: PROD });
    fireEvent.click(await boundary("acct-1"));
    expect(detailsHeading().textContent).toBe("prod · Account");
  });

  // Fails if a component in the account's inspector doesn't select its box.
  it("selects a component from the account's inspector", () => {
    renderOpenedProject({ project: PROD });
    select(/^prod: /);

    press(within(details()).getByRole("button", { name: "API" }));

    expect(detailsHeading().textContent).toContain("API");
    expect(detailsHeading().textContent).toContain("API Gateway");
  });

  // Fails if the default account isn't selectable, doesn't mark its boxes
  // instead of a boundary, or its inspector lacks its line and components.
  it("selects the default account, marking its boxes", async () => {
    renderOpenedProject({ project: PROD });

    select(/^Default account: /);

    expect(detailsHeading().textContent).toBe("Default account");
    expect(
      within(details()).getByText("Components in no account share this one."),
    ).toBeTruthy();
    expect(
      within(details()).getByRole("button", { name: "Table" }),
    ).toBeTruthy();
    expect(markedBoxes()).toEqual([
      "Table, DynamoDB, in Backend, in the default account",
    ]);
    expect((await boundary("acct-1")).classList).not.toContain("selected");
  });

  // Fails if the default account can't be selected, or says nothing, when
  // every component is in an account.
  it("keeps the default account selectable with no components in it", () => {
    renderOpenedProject({ project: EVERYTHING });

    select(/^Default account: /);

    expect(detailsHeading().textContent).toBe("Default account");
    expect(
      within(details()).getByText("Every component is in an account."),
    ).toBeTruthy();
    expect(markedBoxes()).toEqual([]);
  });

  // Fails if × doesn't clear a selected default account, or Escape in it.
  it("clears the default account with × and with Escape", () => {
    renderOpenedProject({ project: PROD });
    select(/^Default account: /);
    press(screen.getByRole("button", { name: "Close the details" }));
    expect(markedBoxes()).toEqual([]);
    expect(defaultRow().getAttribute("aria-current")).toBeNull();

    select(/^Default account: /);
    expect(defaultRow().getAttribute("aria-current")).toBe("true");
    fireEvent.keyDown(detailsHeading(), { key: "Escape" });
    expect(defaultRow().getAttribute("aria-current")).toBeNull();
  });

  // Fails if the overview leaves out the accounts, or the visual groups.
  it("counts groups and accounts in the overview", () => {
    renderOpenedProject({ project: PROD });

    expect(screen.getByText(/3 components, 1 group, 1 account,/)).toBeTruthy();
  });

  // Fails if the overview says "in" with nothing after it for a project without either.
  it("leaves the counts out when there are no groups or accounts", () => {
    renderOpenedProject({
      layout: { ...sampleRecord.layout, groups: [] },
    });

    expect(screen.getByText(/^3 components, 1 workflow/)).toBeTruthy();
  });
});

// Moving a box between accounts, from its Account menu (UX §4, "Moving a
// box"). TWO adds acct-2, of Table alone, beside prod. A new account's id
// is "account-1".

const TWO = projectWithAccounts([["api", "fn"], ["table"]]);

/** The account groups the saved record has, as their names and members. */
function accountsOf(record: ProjectRecord): [string, readonly string[]][] {
  return record.project.architecture.accountGroups.map((g) => [
    g.name,
    g.componentIds,
  ]);
}

/** The selected box's Account menu button. */
function accountButton(): HTMLElement {
  return within(details()).getByRole("button", { name: /^Account: / });
}

/** The open Account menu's items, radio or not. */
function items(): HTMLElement[] {
  const menu = within(details()).getByRole("menu", { name: "Account" });
  return [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
}

/** An item's text, without its check mark. */
function itemText(item: HTMLElement): string {
  return item.textContent.replace("✓", "");
}

/** The open Account menu's items, by their text, the checked one marked. */
function menuItems(): string[] {
  return items().map((item) => {
    const checked = item.getAttribute("aria-checked") === "true";
    return `${checked ? "✓ " : ""}${itemText(item)}`;
  });
}

/** The open Account menu's item, by its text. */
function menuItem(name: string): HTMLElement {
  const found = items().find((item) => itemText(item) === name);
  if (found === undefined) throw new Error(`No menu item ${name}`);
  return found;
}

/** Details' polite region, which says what an edit in it did. */
function detailsRegion(): HTMLElement {
  const region = detailsHeading()
    .closest("div[class]")
    ?.parentElement?.querySelector(':scope > [role="status"]');
  if (!(region instanceof HTMLElement)) throw new Error("No Details region");
  return region;
}

/** The top bar's Undo, named for the step it would undo. */
function undoText(): string | null {
  return within(screen.getByRole("banner")).getByRole("button", {
    name: /^Undo\b/,
  }).textContent;
}

/** Presses a key on whatever has the focus. */
function key(name: string): void {
  if (document.activeElement === null) throw new Error("Nothing focused");
  fireEvent.keyDown(document.activeElement, { key: name });
}

describe("OpenedProject's Account menu", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(cleanup);

  // Fails if the menu doesn't list the accounts in order, then the default
  // account, the box's own checked, then New account; or New account
  // doesn't save one step that takes API out of prod, select the new
  // account with the focus on its heading, and name its undo step.
  it("makes a new account of a box, with the mouse", async () => {
    const { projects } = renderOpenedProject({ project: TWO });
    select("API (API Gateway)");
    expect(accountButton().textContent).toContain("prod");

    fireEvent.click(accountButton());
    expect(menuItems()).toEqual([
      "✓ prod",
      "acct-2",
      "The default account",
      "New account",
    ]);
    fireEvent.click(menuItem("New account"));

    const saved = await savedRecord(
      projects,
      (r) => accountsOf(r).length === 3,
    );
    expect(accountsOf(saved)).toEqual([
      ["prod", ["fn"]],
      ["acct-2", ["table"]],
      ["Account 1", ["api"]],
    ]);
    expect(detailsHeading().textContent).toBe("Account 1 · Account");
    expect(document.activeElement).toBe(detailsHeading());
    expect(undoText()).toBe("Undo make Account 1 with API");
  });

  // Fails if Down doesn't open the menu on the checked item, the arrows,
  // Home, and End don't move, picking another account doesn't move the box
  // in one named step, or the focus doesn't go back to the menu button.
  it("moves a box to another account, from the keyboard alone", async () => {
    const { projects } = renderOpenedProject({ project: TWO });
    select("Function (Lambda)");
    accountButton().focus();

    key("ArrowDown");
    expect(document.activeElement).toBe(menuItem("prod"));
    key("End");
    expect(document.activeElement).toBe(menuItem("New account"));
    key("Home");
    key("ArrowDown");
    expect(document.activeElement).toBe(menuItem("acct-2"));
    press(menuItem("acct-2"));

    const saved = await savedRecord(projects, (r) =>
      accountsOf(r).some(([, ids]) => ids.includes("fn") && ids.length === 2),
    );
    expect(accountsOf(saved)).toEqual([
      ["prod", ["api"]],
      ["acct-2", ["table", "fn"]],
    ]);
    expect(detailsRegion().textContent).toBe(
      "Moved Function to acct-2, from prod.",
    );
    expect(document.activeElement).toBe(accountButton());
    expect(accountButton().textContent).toContain("acct-2");
    expect(undoText()).toBe("Undo move Function to acct-2");
  });

  // Fails if Escape doesn't close the menu with the focus on its button,
  // or lets the inspector clear the selection; or picking the checked
  // account saves anything.
  it("closes on Escape, and on the checked account, changing nothing", () => {
    renderOpenedProject({ project: TWO });
    select("Function (Lambda)");
    press(accountButton());

    key("Escape");
    expect(within(details()).queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(accountButton());
    expect(detailsHeading().textContent).toContain("Function");

    press(accountButton());
    press(menuItem("prod"));
    expect(within(details()).queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(accountButton());
    expect(detailsRegion().textContent).toBe("");
  });

  // Fails if New account is offered for a box alone in its account, or
  // moving that box out doesn't remove the account and say so, or the move
  // to the default account isn't named for it.
  it("moves a box alone in its account to the default account, which takes the account away", async () => {
    const { projects } = renderOpenedProject({ project: TWO });
    select("Table (DynamoDB)");
    press(accountButton());
    expect(menuItems()).toEqual(["prod", "✓ acct-2", "The default account"]);

    press(menuItem("The default account"));

    const saved = await savedRecord(
      projects,
      (r) => accountsOf(r).length === 1,
    );
    expect(accountsOf(saved)).toEqual([["prod", ["api", "fn"]]]);
    expect(detailsRegion().textContent).toBe(
      "Moved Table to the default account, from acct-2. acct-2 is gone: it had no other boxes.",
    );
    expect(accountButton().textContent).toContain("The default account");
    expect(document.activeElement).toBe(accountButton());
    expect(undoText()).toBe("Undo move Table to the default account");
  });

  // Fails if an account edit doesn't change the project, so the run stays
  // current, or Undo doesn't put back the project that ran, so it stays out
  // of date.
  it.each([
    ["New account", "API"],
    ["acct-2", "Function"],
    ["The default account", "Function"],
  ])(
    "marks a run out of date after %s, and current again after Undo",
    async (item, box) => {
      const { runner } = renderOpenedProject({ project: TWO });
      clickRun();
      await runner.finish();
      select(new RegExp(`^${box} \\(`));
      press(accountButton());

      press(menuItem(item));

      await waitFor(() => {
        expect(statusRegions()[1].textContent).toBe("Out of date");
      });
      pressUndo();
      await waitFor(() => {
        expect(statusRegions()[1].textContent).toBe("");
      });
    },
  );
});
