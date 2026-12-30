// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiCalling,
  authorizerProject,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../application/testing/authorizer-project";
import { sampleRecord } from "../../application/testing/sample-record";
import type { Project, Step } from "../../domain/model/project";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import { revealButton } from "./testing/canvas-panels";
import { renderOpenedProject } from "./testing/render-opened-project";

// A step's run issue marked with ▲ where the canvas can show it (UX design
// §7): on its arrow, or, for a step with no arrow, on its component's box.
// Over the authorizer project: workflow "W", api calling auth-fn and handler.

/** A project that drops components, with the edges that touch them, and edges. */
interface Removal {
  readonly components?: readonly string[];
  readonly edges?: readonly string[];
}

function projectWith(root: Step, removed: Removal = {}): Project {
  const base = authorizerProject(root);
  const gone = removed.components ?? [];
  const { components, edges } = base.architecture;
  return {
    ...base,
    id: sampleRecord.project.id,
    architecture: {
      ...base.architecture,
      components: components.filter((c) => !gone.includes(c.id)),
      edges: edges.filter(
        (e) =>
          !gone.includes(e.from) &&
          !gone.includes(e.to) &&
          !(removed.edges ?? []).includes(`${e.from}>${e.to}`),
      ),
    },
  };
}

async function render(project: Project, { select = true } = {}) {
  renderOpenedProject({ project });
  if (select) {
    const row = revealButton(/^W\b/);
    row.focus();
    fireEvent.click(row);
  }
  await waitFor(() => {
    expect(
      document.querySelectorAll(".react-flow__node-default").length,
    ).toBeGreaterThan(0);
  });
}

/** The ▲s drawn on the canvas's boxes, by what they say. */
function boxMarks(): string[] {
  // A role query would compute every box's accessible name; this is quicker.
  return [...document.querySelectorAll('[role="img"][aria-label]')]
    .map((mark) => mark.getAttribute("aria-label") ?? "")
    .filter((name) => /has a problem|have problems/.test(name));
}

/**
 * The rows of one of the Components tab's lists, as text. It shows the tab,
 * then the Workflows tab again.
 */
function rowsOf(list: "Components" | "Connections"): string[] {
  const dock = screen.getByRole("region", { name: "Dock" });
  fireEvent.click(within(dock).getByRole("tab", { name: "Components" }));
  const rows = within(within(dock).getByRole("list", { name: list }))
    .getAllByRole("listitem")
    .map((row) => row.textContent);
  fireEvent.click(within(dock).getByRole("tab", { name: "Workflows" }));
  return rows;
}

/**
 * The Components tab's Connections list, which says in words what each
 * arrow's label does (jsdom draws no arrows: React Flow never measures a
 * box there).
 */
function connections(): string {
  return rowsOf("Connections").join("\n");
}

function outline(): HTMLElement {
  return screen.getByRole("list", { name: "Steps" });
}

function press(name: RegExp): void {
  const button = within(outline()).getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
}

describe("OpenedProject's ▲ on a step's problem", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if Move down on an authorizer doesn't put ▲ on its arrow (call 3)
  // and in its outline row, or Move up doesn't clear both.
  it("marks an authorizer moved off first on its arrow and its row, and clears both when it's first again", async () => {
    await render(projectWith(apiCalling(LAMBDA_AUTHORIZER, HANDLER)));
    expect(connections()).not.toContain("▲");

    press(/^Move down 1\.1 /);

    expect(connections()).toContain("api → auth-fn (call 3 ▲ has a problem)");
    expect(outline().textContent).toContain("after api's other calls");
    expect(boxMarks()).toEqual([]);

    press(/^Move up 1\.2 /);

    expect(connections()).not.toContain("▲");
    expect(outline().textContent).not.toContain("after api's other calls");
  });

  // Fails if a root step's issue isn't marked on its box, a call whose edge
  // was removed isn't, a mark shows with no workflow selected, or a mark
  // also lands on an arrow that has the issue's step, or the Components
  // tab's row for the box drops the ▲ note or puts it on another row.
  it("marks a root step's box, and a call with no edge's, only while its workflow is selected", async () => {
    const rootNotACall: Step = { ...apiCalling(HANDLER), role: "authorizer" };
    await render(projectWith(rootNotACall));
    expect(boxMarks()).toEqual(["W's step 1 has a problem"]);
    expect(connections()).not.toContain("▲");
    const marked = rowsOf("Components").filter((row) => row.includes("▲"));
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatch(/^api.*▲ W's step 1 has a problem$/);
    cleanup();

    const noEdge = { edges: ["handler>table"] };
    await render(projectWith(apiCalling(HANDLER), noEdge));
    expect(boxMarks()).toEqual(["W's step 1.1.1 has a problem"]);
    expect(connections()).not.toContain("▲");
    cleanup();

    await render(projectWith(rootNotACall), { select: false });
    expect(boxMarks()).toEqual([]);
  });

  // Fails if a call to a removed component gets a ▲ on the canvas (it has no
  // box), or loses its issue in the outline.
  it("shows a call to a removed component in the outline only", async () => {
    await render(projectWith(apiCalling(HANDLER), { components: ["table"] }));

    expect(outline().textContent).toContain("isn't in the architecture");
    expect(boxMarks()).toEqual([]);
    expect(connections()).not.toContain("▲");
  });

  // Fails if a box with two marked steps gets two ▲s, or its text doesn't
  // name both steps.
  it("gives a box with two marked steps one ▲ naming both", async () => {
    const apiTwice: Step = {
      ...apiCalling({ id: "api-again", componentId: "api", action: "invoke" }),
      role: "authorizer",
    };
    await render(projectWith(apiTwice));

    expect(boxMarks()).toEqual(["W's steps 1 and 1.1 have problems"]);
  });
});
