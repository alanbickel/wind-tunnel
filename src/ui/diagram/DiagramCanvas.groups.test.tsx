// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DiagramCanvas } from "./DiagramCanvas";
import type {
  DiagramContent,
  DiagramGroup,
  DiagramItem,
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

const first: DiagramGroup = {
  id: "first",
  label: "First",
  kind: "visual",
  nodeIds: ["a"],
};
const second: DiagramGroup = {
  id: "second",
  label: "Second",
  kind: "visual",
  nodeIds: ["c", "b"],
};

/** The boxes' group names, as `diagramOf` fills them: the first group that holds the box. */
function groupLabelOf(
  groups: readonly DiagramGroup[],
  id: string,
): string | undefined {
  return groups.find((g) => g.nodeIds.includes(id))?.label;
}

function contentOf(groups: readonly DiagramGroup[]): DiagramContent {
  const boxes = [box("a", 0), box("b", 300), box("c", 600), box("z", 900)];
  return {
    nodes: boxes.map((b) => ({ ...b, groupLabel: groupLabelOf(groups, b.id) })),
    edges: [],
    groups,
  };
}

/** The accessible names of the nodes, in DOM order. */
function names(): (string | null)[] {
  return [...document.querySelectorAll(".react-flow__node")].map((n) =>
    n.getAttribute("aria-label"),
  );
}

async function renderCanvas(
  groups: readonly DiagramGroup[],
  marks?: DiagramMarks,
  selectable = true,
  onSelect: (item: DiagramItem | undefined) => void = () => undefined,
) {
  render(
    <div style={{ width: 800, height: 400 }}>
      <DiagramCanvas
        content={contentOf(groups)}
        marks={marks}
        onSelect={selectable ? onSelect : undefined}
      />
    </div>,
  );
  await waitFor(() => {
    expect(document.querySelectorAll(".react-flow__node-default")).toHaveLength(
      4,
    );
  });
}

/** The name in a boundary's band: the boundary also holds its hidden description. */
function labelOf(boundary: HTMLElement): string | null | undefined {
  return boundary.firstElementChild?.firstElementChild?.textContent;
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

    expect(boundaries().map(labelOf)).toEqual(["Backend", "Auth"]);
  });

  // Fails if the larger boundary isn't drawn under the smaller, whatever the
  // order they're listed in, or if either goes over the boxes (at 0).
  it("draws the smaller boundary over the larger, both under the boxes", async () => {
    await renderCanvas([inner, outer]);

    const layers = new Map(
      boundaries().map((b) => [labelOf(b), Number(b.style.zIndex)]),
    );
    expect(layers.get("Backend")).toBeLessThan(layers.get("Auth") ?? NaN);
    expect(layers.get("Auth")).toBeLessThan(0);
  });

  // Fails if a selectable group is left out of the tab stops or hidden, or a
  // read-only one takes a stop or is read out.
  it("takes a tab stop when it can be selected, and is inert when it can't", async () => {
    await renderCanvas([outer]);
    expect(boundaries()[0]?.getAttribute("tabindex")).toBe("0");
    expect(boundaries()[0]?.getAttribute("aria-hidden")).toBeNull();
    cleanup();

    await renderCanvas([outer], undefined, false);
    expect(boundaries()[0]?.getAttribute("tabindex")).toBeNull();
    expect(boundaries()[0]?.getAttribute("aria-hidden")).toBe("true");
  });

  // Fails if the names aren't "<name>, group of N component(s)" with the
  // singular for one, or a box in a group doesn't say which after its type.
  it("names a group by its count, and a box by its type and group", async () => {
    await renderCanvas([outer, inner]);

    expect(names()).toContain("Backend, group of 3 components");
    expect(names()).toContain("Auth, group of 1 component");
    expect(names()).toContain("a, Lambda, in Backend");
    expect(names()).toContain("z, Lambda");
  });

  // Fails if the tab order isn't each group then its boxes in the group's
  // order, then the boxes in no group.
  it("tabs through each group and its boxes, then the boxes in none", async () => {
    await renderCanvas([second, first]);

    expect(names()).toEqual([
      "Second, group of 2 components",
      "c, Lambda, in Second",
      "b, Lambda, in Second",
      "First, group of 1 component",
      "a, Lambda, in First",
      "z, Lambda",
    ]);
  });

  // Fails if a group's description is a box's (which offers to connect), or
  // isn't the one its wrapper points at.
  it("describes a group by selecting only, not connecting", async () => {
    await renderCanvas([outer]);

    const [boundary] = boundaries();
    const id = boundary?.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(id)?.textContent).toBe(
      "Press Enter to show its details. The Components tab in the dock lists the same items.",
    );
  });

  // Fails if clicking a group's band doesn't select the group, or clicking a
  // box in it selects the group instead of the box.
  it("selects the group on a click, and the box on a click in a box", async () => {
    const selected: (DiagramItem | undefined)[] = [];
    await renderCanvas([outer, inner], undefined, true, (i) =>
      selected.push(i),
    );

    const [backend, auth] = boundaries();
    fireEvent.click(backend as HTMLElement);
    fireEvent.click(auth as HTMLElement);
    fireEvent.click(
      document.querySelector(".react-flow__node-default") as HTMLElement,
    );

    expect(selected).toEqual([
      { kind: "group", id: "outer" },
      { kind: "group", id: "inner" },
      { kind: "node", id: "a" },
    ]);
  });

  // Fails if Enter on a focused group doesn't select it.
  it("selects the group on Enter", async () => {
    const selected: (DiagramItem | undefined)[] = [];
    await renderCanvas([outer], undefined, true, (i) => selected.push(i));

    fireEvent.keyDown(boundaries()[0] as HTMLElement, { key: "Enter" });

    expect(selected).toEqual([{ kind: "group", id: "outer" }]);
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
      boundaries().map((b) => [labelOf(b), b.classList.contains("selected")]),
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
