// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sampleRecord } from "../../application/testing/sample-record";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import {
  accountsOf,
  details,
  detailsRegion,
  nameField,
  press,
  PROD,
  select,
  TWO,
  undoText,
} from "./testing/account-panels";
import { dockRegion, pressUndo } from "./testing/canvas-panels";
import {
  clickRun,
  detailsHeading,
  queryDetailsHeading,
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

/** A button in Details, by its name. */
function detailsButton(name: string): HTMLElement {
  return within(details()).getByRole("button", { name });
}

/** The account inspector's Add a component picker. */
function addPicker(): HTMLSelectElement {
  return within(details()).getByRole<HTMLSelectElement>("combobox", {
    name: "Add a component",
  });
}

/** Picks an option in Add a component, then presses its Add. */
function pickAndAdd(option: string): HTMLElement {
  const picker = addPicker();
  const value = within(picker).getByRole<HTMLOptionElement>("option", {
    name: option,
  }).value;
  fireEvent.change(picker, { target: { value } });
  const add = picker.parentElement?.querySelector("button");
  if (add == null) throw new Error("No Add beside Add a component");
  press(add);
  return add;
}

/** The Components tab's list, which the focus goes to after a remove. */
function componentsList(): HTMLElement {
  return screen.getByRole("group", {
    name: "Components, connections, groups, and accounts",
  });
}

// An account's own inspector (UX §4, "Accounts"): its name, Remove from
// account on each component, Add a component…, and Remove. The sample's
// visual group is Backend.

describe("OpenedProject's account inspector", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(cleanup);

  // Fails if a rename doesn't save, or an empty name, or one a visual group
  // uses, saves instead of staying in the field with its message.
  it("renames an account, but not to nothing or a group's name", async () => {
    const { projects } = renderOpenedProject({ project: PROD });
    select(/^prod: /);

    typeAndLeave(nameField(), " ");
    expect(nameField().getAttribute("aria-invalid")).toBe("true");
    expect(detailsRegion().textContent).toBe("An account needs a name.");
    typeAndLeave(nameField(), " backend ");
    expect(nameField().value).toBe(" backend ");
    expect(detailsRegion().textContent).toBe(
      "Another group or account already uses this name. Please choose another name.",
    );
    const unsaved = await projects.get(sampleRecord.project.id);
    expect(unsaved.status).toBe("missing");
    typeAndLeave(nameField(), "production");

    const saved = await savedRecord(
      projects,
      (r) => accountsOf(r)[0]?.[0] === "production",
    );
    expect(accountsOf(saved)).toEqual([["production", ["api", "fn"]]]);
    expect(detailsHeading().textContent).toBe("production · Account");
    expect(undoText()).toBe("Undo rename prod to production");
  });

  // Fails if Remove from account doesn't move the box to the default
  // account, isn't announced or named, or leaves the focus anywhere but the
  // next box's Remove from account, or the picker after the last box.
  it("moves a box to the default account, the focus moving on", async () => {
    const { projects } = renderOpenedProject({ project: PROD });
    select(/^prod: /);

    press(detailsButton("Remove API from prod"));

    const saved = await savedRecord(
      projects,
      (r) => accountsOf(r)[0]?.[1].length === 1,
    );
    expect(accountsOf(saved)).toEqual([["prod", ["fn"]]]);
    expect(detailsRegion().textContent).toBe(
      "Moved API to the default account, from prod.",
    );
    expect(document.activeElement).toBe(
      detailsButton("Remove Function from prod"),
    );
    expect(undoText()).toBe("Undo move API to the default account");
    pressUndo();
    select(/^prod: /);
    press(detailsButton("Remove Function from prod"));
    expect(document.activeElement).toBe(addPicker());
  });

  // Fails if Add a component offers a box already in the account, doesn't
  // add one from the default account, isn't announced and named, or, with
  // the last candidate gone and the picker with it, drops the focus to
  // <body> instead of the added box's Remove from account.
  it("adds a box from the default account", async () => {
    const { projects } = renderOpenedProject({ project: PROD });
    select(/^prod: /);
    expect(
      within(addPicker())
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Table"]);

    pickAndAdd("Table");

    const saved = await savedRecord(
      projects,
      (r) => accountsOf(r)[0]?.[1].length === 3,
    );
    expect(accountsOf(saved)).toEqual([["prod", ["api", "fn", "table"]]]);
    expect(detailsRegion().textContent).toBe(
      "Moved Table to prod, from the default account.",
    );
    expect(
      within(details()).getByText("Every component is in this account."),
    ).toBeTruthy();
    expect(document.activeElement).toBe(
      detailsButton("Remove Table from prod"),
    );
    expect(undoText()).toBe("Undo move Table to prod");
  });

  // Fails if a box in another account isn't offered saying so, or moving
  // it here takes more than one Undo to put back, the account it left
  // included.
  it("moves a box from another account as one undo step", async () => {
    const { projects } = renderOpenedProject({ project: TWO });
    select(/^prod: /);

    pickAndAdd("Table, in acct-2");

    const saved = await savedRecord(
      projects,
      (r) => accountsOf(r).length === 1,
    );
    expect(accountsOf(saved)).toEqual([["prod", ["api", "fn", "table"]]]);
    expect(detailsRegion().textContent).toBe(
      "Moved Table to prod, from acct-2. acct-2 is gone: it had no other boxes.",
    );
    pressUndo();
    const undone = await savedRecord(
      projects,
      (r) => accountsOf(r).length === 2,
    );
    expect(accountsOf(undone)).toEqual([
      ["prod", ["api", "fn"]],
      ["acct-2", ["table"]],
    ]);
  });

  // Fails if Remove asks first, keeps the account, takes its components
  // out of the project, leaves it selected, loses the focus, isn't
  // announced or named, or Undo doesn't bring it back.
  it("removes an account at once, its boxes staying in the default account", async () => {
    const { projects } = renderOpenedProject({ project: TWO });
    select(/^prod: /);

    press(detailsButton("Remove"));

    const saved = await savedRecord(
      projects,
      (r) => accountsOf(r).length === 1,
    );
    expect(accountsOf(saved)).toEqual([["acct-2", ["table"]]]);
    expect(saved.project.architecture.components).toEqual(
      TWO.architecture.components,
    );
    expect(screen.queryByRole("group", { name: /^Remove / })).toBeNull();
    expect(queryDetailsHeading()).toBeNull();
    expect(document.activeElement).toBe(componentsList());
    expect(dockRegion().textContent).toBe(
      "Removed prod. Its 2 components are in the default account.",
    );
    expect(undoText()).toBe("Undo remove account prod");

    pressUndo();

    await savedRecord(projects, (r) => accountsOf(r).length === 2);
  });

  // Fails if taking the last box out leaves the gone account selected,
  // loses the focus with its Details, or says nothing of the account going.
  it("clears the selection when the last box out takes the account", async () => {
    const { projects } = renderOpenedProject({ project: TWO });
    select(/^acct-2: /);

    press(detailsButton("Remove Table from acct-2"));

    await savedRecord(projects, (r) => accountsOf(r).length === 1);
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
    expect(document.activeElement).toBe(componentsList());
    expect(dockRegion().textContent).toBe(
      "Moved Table to the default account, from acct-2. acct-2 is gone: it had no other boxes.",
    );
  });

  // Fails if renaming or removing an account doesn't change the project,
  // so the run stays current, or Undo doesn't put back the project that
  // ran, so it stays out of date.
  it.each([
    [
      "rename",
      () => {
        typeAndLeave(nameField(), "production");
      },
    ],
    [
      "remove",
      () => {
        press(detailsButton("Remove"));
      },
    ],
  ])(
    "marks a run out of date after %s, and current again after Undo",
    async (_, edit) => {
      const { runner } = renderOpenedProject({ project: TWO });
      clickRun();
      await runner.finish();
      select(/^prod: /);

      edit();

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
