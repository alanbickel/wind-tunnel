// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectRecord } from "../../application/ports/project-record";
import { sampleRecord } from "../../application/testing/sample-record";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import {
  cantRunRegion,
  detailsHeading,
  queryDetailsHeading,
  renderOpenedProject,
  savedRecord,
} from "./testing/render-opened-project";

import {
  addComponent as add,
  dockRegion,
  revealButton,
} from "./testing/canvas-panels";

function componentIds(record: ProjectRecord): string[] {
  return record.project.architecture.components.map((c) => c.id);
}

/** Selects a component from the diagram's text version. */
function select(name: string): void {
  const button = revealButton(name);
  button.focus();
  fireEvent.click(button);
}

/** The Components tab's list, which the focus goes to after a remove. */
function componentsList(): HTMLElement {
  return screen.getByRole("group", {
    name: "Components, connections, groups, and accounts",
  });
}

/** The polite region in the dock, which says what a remove took. */
function removedRegion(): HTMLElement {
  return dockRegion();
}

/** Remove's confirmation, by its question. */
function confirmation(question: string): HTMLElement {
  return screen.getByRole("group", { name: question });
}

const TABLE_QUESTION = "Remove Table and its edge from Function?";

describe("OpenedProject's adding and removing components", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if an add doesn't save, doesn't select the new component, or
  // leaves the focus anywhere but its name field, with the name selected
  // so typing replaces it.
  it("adds a component, saves it, and focuses its name", async () => {
    const { projects } = renderOpenedProject();

    add("DynamoDB");

    const saved = await savedRecord(projects, (r) =>
      componentIds(r).includes("new-1"),
    );
    expect(saved.project.architecture.components.at(-1)?.name).toBe(
      "dynamodb-1",
    );
    expect(detailsHeading().textContent).toBe("dynamodb-1 · DynamoDB");
    const name = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Name",
    });
    expect(document.activeElement).toBe(name);
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, 10]);
    expect(screen.getByText(/^Called by: nothing yet\./).textContent).toContain(
      "A component does nothing until a workflow step calls it.",
    );
  });

  // Fails if the project screen doesn't open on the Library tab, or an add
  // moves the dock off it, so the next one isn't a click away.
  it("opens on the Library, and an add leaves the dock on it", () => {
    renderOpenedProject();
    const library = screen.getByRole("tab", { name: "Library" });
    expect(library.getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("button", { name: "Add component" })).toBeNull();

    add("DynamoDB");

    expect(detailsHeading().textContent).toBe("dynamodb-1 · DynamoDB");
    expect(
      screen
        .getByRole("tab", { name: "Library" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    add("DynamoDB");
    expect(detailsHeading().textContent).toBe("dynamodb-2 · DynamoDB");
  });

  // Fails if the confirmation doesn't name the component's edge or count
  // the steps calling it, or the remove doesn't save, keeps the edge,
  // leaves the selection, or loses the focus; or if the workload whose
  // workflow called it isn't stopped, with the reason, after it.
  it("confirms a remove, then saves it, and the workload can't run", async () => {
    const { projects } = renderOpenedProject();
    select("Table (DynamoDB)");

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    const asking = confirmation(TABLE_QUESTION);
    expect(asking.textContent).toContain(
      "1 workflow step calls it, and won't run until you change it.",
    );
    expect(document.activeElement).toBe(
      within(asking).getByRole("button", { name: "Cancel" }),
    );
    fireEvent.click(within(asking).getByRole("button", { name: "Remove" }));

    const saved = await savedRecord(
      projects,
      (r) => !componentIds(r).includes("table"),
    );
    expect(saved.project.architecture.edges.map((e) => e.id)).toEqual([
      "api-fn",
    ]);
    expect(saved.project.workflows).toEqual(sampleRecord.project.workflows);
    expect(queryDetailsHeading()).toBeNull();
    expect(document.activeElement).toBe(componentsList());
    expect(cantRunRegion().textContent).toBe(
      "Steady can't run yet: Read item's step calls a component that isn't in the architecture any more.",
    );
  });

  // Fails if a remove isn't announced, or is announced from a region that
  // appears with its text in it, which many screen readers skip (UX §4.4).
  it("announces a remove from a region that was there, empty, before", () => {
    renderOpenedProject();
    const region = removedRegion();
    expect(region.textContent).toBe("");
    select("Function (Lambda)");

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    const asking = screen.getByRole("group", { name: /^Remove Function/ });
    fireEvent.click(within(asking).getByRole("button", { name: "Remove" }));

    expect(removedRegion()).toBe(region);
    expect(region.textContent).toBe("Removed Function.");
  });

  // Fails if a remove with the dock folded unfolds it or changes its tab
  // (UX §5 rule 2), or loses the focus to the hidden list, instead of
  // moving it to Unfold, with the removal still announced.
  it("leaves a folded dock folded, the focus on Unfold", () => {
    renderOpenedProject();
    select("Function (Lambda)");
    const dock = screen.getByRole("region", { name: "Dock" });
    fireEvent.click(
      within(dock).getByRole("button", { name: "Fold the dock" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    const asking = screen.getByRole("group", { name: /^Remove Function/ });
    fireEvent.click(within(asking).getByRole("button", { name: "Remove" }));

    const unfold = within(dock).getByRole("button", {
      name: "Unfold the dock",
    });
    expect(document.activeElement).toBe(unfold);
    expect(unfold.getAttribute("aria-expanded")).toBe("false");
    expect(removedRegion().textContent).toBe("Removed Function.");
  });

  // Fails if Cancel or Escape removes anything, Escape also closes
  // Details, or the focus isn't returned to Remove.
  it("keeps the component on Cancel or Escape", () => {
    renderOpenedProject();
    select("Table (DynamoDB)");
    const remove = () => screen.getByRole("button", { name: "Remove" });

    fireEvent.click(remove());
    fireEvent.click(
      within(confirmation(TABLE_QUESTION)).getByRole("button", {
        name: "Cancel",
      }),
    );
    expect(document.activeElement).toBe(remove());

    fireEvent.click(remove());
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });

    expect(screen.queryByRole("group", { name: TABLE_QUESTION })).toBeNull();
    expect(document.activeElement).toBe(remove());
    expect(detailsHeading().textContent).toBe("Table · DynamoDB");
    expect(
      screen.getByRole("button", { name: "Table (DynamoDB)" }),
    ).toBeTruthy();
  });
});
