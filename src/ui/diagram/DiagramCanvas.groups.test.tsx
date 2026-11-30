// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DiagramCanvas } from "./DiagramCanvas";
import type {
  DiagramContent,
  DiagramGroup,
  DiagramMarks,
} from "./diagram-model";
import { stubDiagramBrowserApis } from "./testing/stub-diagram-browser-apis";

const box = (id: string, x: number) => ({
  id,
  label: id,
  caption: "Lambda",
  icon: "lambda",
  position: { x, y: 0 },
});

const outer: DiagramGroup = {
  id: "outer",
  label: "Backend",
  kind: "visual",
  nodeIds: ["a", "b", "c"],
};
const inner: DiagramGroup = {
  id: "inner",
  label: "Auth",
  kind: "visual",
  nodeIds: ["a"],
};

function contentOf(groups: readonly DiagramGroup[]): DiagramContent {
  return {
    nodes: [box("a", 0), box("b", 300), box("c", 600)],
    edges: [],
    groups,
  };
}

async function renderCanvas(
  groups: readonly DiagramGroup[],
  marks?: DiagramMarks,
) {
  render(
    <div style={{ width: 800, height: 400 }}>
      <DiagramCanvas
        content={contentOf(groups)}
        marks={marks}
        onSelect={() => undefined}
      />
    </div>,
  );
  await waitFor(() => {
    expect(document.querySelectorAll(".react-flow__node-default")).toHaveLength(
      3,
    );
  });
}

function boundaries(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(".group-boundary")];
}

describe("DiagramCanvas's group boundaries", () => {
  beforeEach(() => {
    stubDiagramBrowserApis();
  });
  afterEach(() => {
    cleanup();
  });

  // Fails if a group isn't drawn, or its name isn't in its band.
  it("draws a boundary with the group's name for each group", async () => {
    await renderCanvas([outer, inner]);

    expect(boundaries().map((b) => b.textContent)).toEqual(["Backend", "Auth"]);
  });

  // Fails if the larger boundary isn't drawn under the smaller, whatever the
  // order they're listed in, or if either goes over the boxes (at 0).
  it("draws the smaller boundary over the larger, both under the boxes", async () => {
    await renderCanvas([inner, outer]);

    const layers = Object.fromEntries(
      boundaries().map((b) => [b.textContent, Number(b.style.zIndex)]),
    );
    expect(layers["Backend"]).toBeLessThan(layers["Auth"] ?? NaN);
    expect(layers["Auth"]).toBeLessThan(0);
  });

  // Fails if a boundary takes a tab stop or is read out.
  it("takes no tab stop, and is hidden from screen readers", async () => {
    await renderCanvas([outer]);

    const [boundary] = boundaries();
    expect(boundary?.getAttribute("tabindex")).toBeNull();
    expect(boundary?.getAttribute("aria-hidden")).toBe("true");
  });

  // Fails if the selected group doesn't get the class that draws its bar, or
  // another group does.
  it("marks only the selected group as selected", async () => {
    const marks: DiagramMarks = {
      selected: [{ kind: "group", id: "inner" }],
      path: [],
      numbers: [],
    };
    await renderCanvas([outer, inner], marks);

    expect(
      boundaries().map((b) => [
        b.textContent,
        b.classList.contains("selected"),
      ]),
    ).toEqual([
      ["Backend", false],
      ["Auth", true],
    ]);
  });

  // Fails if a path fades or marks a boundary.
  it("never fades a boundary, even with a path marked", async () => {
    const marks: DiagramMarks = {
      selected: [],
      path: [{ kind: "node", id: "a" }],
      numbers: [],
    };
    await renderCanvas([outer], marks);

    const [boundary] = boundaries();
    expect(boundary?.classList.contains("faded")).toBe(false);
    expect(boundary?.classList.contains("on-path")).toBe(false);
  });
});
