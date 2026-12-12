// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  Group,
  ProjectRecord,
} from "../../application/ports/project-record";
import { sampleRecord } from "../../application/testing/sample-record";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import { dockRegion, pressUndo, revealButton } from "./testing/canvas-panels";
import {
  detailsHeading,
  queryDetailsHeading,
  renderOpenedProject,
  savedRecord,
} from "./testing/render-opened-project";

// The sample's layout has one group, Backend, of Function and Table; API
// is in none. A new group's id is "group-1".

/** Focuses a button and presses it, as Enter or Space does. */
function press(button: HTMLElement): void {
  button.focus();
  fireEvent.click(button);
}

/** Selects what a row of the dock's lists names. */
function select(name: string): void {
  press(revealButton(name));
}

/** Details, which holds the selection's inspector. */
function details(): HTMLElement {
  return screen.getByRole("region", { name: "Details" });
}

/** A button in Details, by its name. */
function detailsButton(name: string): HTMLElement {
  return within(details()).getByRole("button", { name });
}

/** Details' polite region, which says what an edit in it did. */
function detailsRegion(): HTMLElement {
  const region = detailsHeading()
    .closest("div[class]")
    ?.parentElement?.querySelector(':scope > [role="status"]');
  if (!(region instanceof HTMLElement)) throw new Error("No Details region");
  return region;
}

/** Picks an option in the labeled picker, then presses its Add. */
function pickAndAdd(label: string, option: string): HTMLElement {
  const picker = within(details()).getByRole<HTMLSelectElement>("combobox", {
    name: label,
  });
  const value = within(picker).getByRole<HTMLOptionElement>("option", {
    name: option,
  }).value;
  fireEvent.change(picker, { target: { value } });
  const add = picker.parentElement?.querySelector("button");
  if (add == null) throw new Error(`No Add beside ${label}`);
  press(add);
  return add;
}

/** The Name field of the group's inspector. */
function nameField(): HTMLInputElement {
  return within(details()).getByRole("textbox", { name: "Name" });
}

/** Types into the focused field and leaves it, as a user tabbing on would. */
function typeAndLeave(input: HTMLInputElement, text: string): void {
  input.focus();
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

/** The top bar's Undo, named for the step it would undo. */
function undoButton(): HTMLElement {
  return within(screen.getByRole("banner")).getByRole("button", {
    name: /^Undo\b/,
  });
}

/** The Components tab's list, which the focus goes to after a remove. */
function componentsList(): HTMLElement {
  return screen.getByRole("group", {
    name: "Components, connections, groups, and accounts",
  });
}

function groupsOf(record: ProjectRecord): readonly Group[] {
  return record.layout.groups;
}

const BACKEND_ROW = "Backend: Function, Table";

describe("OpenedProject's group edits, from the keyboard", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(cleanup);

  // Fails if New group doesn't save a group of the component, doesn't
  // select it, leaves the focus anywhere but its name field with the name
  // selected, or isn't one undo step that puts the layout back.
  it("makes a group, selects it, and focuses its name", async () => {
    const { projects } = renderOpenedProject();
    select("API (API Gateway)");

    pickAndAdd("Add to a group", "New group");

    const saved = await savedRecord(projects, (r) => groupsOf(r).length === 2);
    expect(groupsOf(saved)[1]).toEqual({
      id: "group-1",
      name: "Group 1",
      componentIds: ["api"],
    });
    expect(detailsHeading().textContent).toBe("Group 1 · Group");
    const name = nameField();
    expect(document.activeElement).toBe(name);
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, 7]);
    expect(undoButton().textContent).toBe("Undo group API");
    pressUndo();
    await savedRecord(projects, (r) => groupsOf(r).length === 1);
  });

  // Fails if a rename doesn't save, or a name another group uses saves
  // instead of staying in the field with its message.
  it("renames a group, but not to another group's name", async () => {
    const { projects } = renderOpenedProject();
    select("API (API Gateway)");
    pickAndAdd("Add to a group", "New group");

    typeAndLeave(nameField(), " backend ");
    expect(nameField().value).toBe(" backend ");
    expect(nameField().getAttribute("aria-invalid")).toBe("true");
    expect(detailsRegion().textContent).toBe(
      "Another group or account already uses this name. Please choose another name.",
    );
    typeAndLeave(nameField(), "Edge");

    const saved = await savedRecord(
      projects,
      (r) => groupsOf(r)[1]?.name === "Edge",
    );
    expect(groupsOf(saved).map((g) => g.name)).toEqual(["Backend", "Edge"]);
    expect(detailsHeading().textContent).toBe("Edge · Group");
    expect(undoButton().textContent).toBe("Undo rename Group 1 to Edge");
  });

  // Fails if Add to a group doesn't move the component, offers its own
  // group, doesn't name both groups when it moves, moves the focus off Add,
  // or takes more than one Undo to put back.
  it("moves a component to another group, naming both", async () => {
    const { projects } = renderOpenedProject();
    select("API (API Gateway)");
    pickAndAdd("Add to a group", "New group");
    select("Function (Lambda)");
    const picker = within(details()).getByRole("combobox", {
      name: "Add to a group",
    });
    expect(
      within(picker)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Group 1", "New group"]);

    const add = pickAndAdd("Add to a group", "Group 1");

    const saved = await savedRecord(
      projects,
      (r) => groupsOf(r)[1]?.componentIds.length === 2,
    );
    expect(groupsOf(saved).map((g) => g.componentIds)).toEqual([
      ["table"],
      ["api", "fn"],
    ]);
    expect(detailsRegion().textContent).toBe(
      "Moved Function from Backend to Group 1.",
    );
    expect(document.activeElement).toBe(add);
    expect(undoButton().textContent).toBe(
      "Undo move Function from Backend to Group 1",
    );
  });

  // Fails if Add a component doesn't add a component in no group, offers
  // one already in the group, or isn't one undo step.
  it("adds a component from the group's inspector", async () => {
    const { projects } = renderOpenedProject();
    select(BACKEND_ROW);
    const picker = within(details()).getByRole("combobox", {
      name: "Add a component",
    });
    expect(
      within(picker)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["API"]);

    pickAndAdd("Add a component", "API");

    const saved = await savedRecord(
      projects,
      (r) => groupsOf(r)[0]?.componentIds.length === 3,
    );
    expect(groupsOf(saved)[0]?.componentIds).toEqual(["fn", "table", "api"]);
    expect(detailsRegion().textContent).toBe("Added API to Backend.");
    expect(within(details()).getByText("Every component is in this group."));
    pressUndo();
    await savedRecord(
      projects,
      (r) => groupsOf(r)[0]?.componentIds.length === 2,
    );
  });

  // Fails if a group's Remove from group doesn't save, isn't announced, or
  // leaves the focus anywhere but the next box's Remove from group, or the
  // picker after the last box.
  it("removes a box from the group, the focus moving on", async () => {
    const { projects } = renderOpenedProject();
    select(BACKEND_ROW);

    press(detailsButton("Remove Function from Backend"));

    const saved = await savedRecord(
      projects,
      (r) => groupsOf(r)[0]?.componentIds.length === 1,
    );
    expect(groupsOf(saved)[0]?.componentIds).toEqual(["table"]);
    expect(detailsRegion().textContent).toBe("Removed Function from Backend.");
    expect(document.activeElement).toBe(
      detailsButton("Remove Table from Backend"),
    );
    expect(undoButton().textContent).toBe("Undo remove Function from Backend");
    pressUndo();
    select(BACKEND_ROW);
    press(detailsButton("Remove Table from Backend"));
    expect(document.activeElement).toBe(
      within(details()).getByRole("combobox", { name: "Add a component" }),
    );
  });

  // Fails if taking the last box out leaves the gone group selected, loses
  // the focus with its Details, or says nothing of the group going.
  it("clears the selection when the last box out takes the group", async () => {
    const { projects } = renderOpenedProject({
      layout: {
        ...sampleRecord.layout,
        groups: [{ id: "backend", name: "Backend", componentIds: ["table"] }],
      },
    });
    select("Backend: Table");

    press(detailsButton("Remove Table from Backend"));

    await savedRecord(projects, (r) => groupsOf(r).length === 0);
    // Details says "Nothing selected" for a selection that's gone, so the
    // Details region going, which clearing does, is what says it cleared.
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
    expect(document.activeElement).toBe(componentsList());
    expect(dockRegion().textContent).toBe(
      "Removed Table from Backend. Backend is gone: it had no other boxes.",
    );
  });

  // Fails if a component's Remove from group doesn't save, isn't
  // announced, or leaves the focus anywhere but Add to a group's picker.
  it("takes a component out of its group from its inspector", async () => {
    const { projects } = renderOpenedProject();
    select("Function (Lambda)");

    press(detailsButton("Remove Function from Backend"));

    await savedRecord(
      projects,
      (r) => groupsOf(r)[0]?.componentIds.length === 1,
    );
    expect(detailsRegion().textContent).toBe("Removed Function from Backend.");
    expect(within(details()).getByText("In no group."));
    expect(document.activeElement).toBe(
      within(details()).getByRole("combobox", { name: "Add to a group" }),
    );
  });

  // Fails if "In Backend" selects anything but the group, or a member's
  // name anything but its component.
  it("selects a component's group, and a group's component, by name", () => {
    renderOpenedProject();
    select("Function (Lambda)");

    press(detailsButton("Backend"));
    expect(detailsHeading().textContent).toBe("Backend · Group");

    press(detailsButton("Table"));
    expect(detailsHeading().textContent).toBe("Table · DynamoDB");
  });

  // Fails if a group's Remove asks first, keeps the group, keeps its
  // components out of the project, leaves it selected, loses the focus,
  // isn't announced, or Undo doesn't bring it back selected.
  it("removes a group at once, and Undo selects it again", async () => {
    const { projects } = renderOpenedProject();
    select(BACKEND_ROW);

    press(detailsButton("Remove"));

    const saved = await savedRecord(projects, (r) => groupsOf(r).length === 0);
    expect(saved.project).toEqual(sampleRecord.project);
    expect(screen.queryByRole("group", { name: /^Remove / })).toBeNull();
    expect(queryDetailsHeading()).toBeNull();
    expect(document.activeElement).toBe(componentsList());
    expect(dockRegion().textContent).toBe("Removed group Backend.");

    pressUndo();

    await savedRecord(projects, (r) => groupsOf(r).length === 1);
    expect(detailsHeading().textContent).toBe("Backend · Group");
  });

  // Fails if removing a component that was alone in its group doesn't say
  // the group went with it, which nothing else on the screen would.
  it("says a component's remove took its group", () => {
    renderOpenedProject({
      layout: {
        ...sampleRecord.layout,
        groups: [{ id: "backend", name: "Backend", componentIds: ["table"] }],
      },
    });
    select("Table (DynamoDB)");

    press(detailsButton("Remove"));
    const asking = screen.getByRole("group", { name: /^Remove Table/ });
    press(within(asking).getByRole("button", { name: "Remove" }));

    expect(dockRegion().textContent).toBe(
      "Removed Table. Backend is gone: it had no other boxes.",
    );
  });
});
