// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DiagramCanvas } from "./DiagramCanvas";
import type {
  DiagramContent,
  DiagramGroup,
  DiagramGroupMove,
  DiagramItem,
  DiagramMarks,
} from "./diagram-model";
import { stubDiagramBrowserApis } from "./testing/stub-diagram-browser-apis";

const prod: DiagramGroup = {
  id: "prod",
  label: "prod",
  kind: "account",
  nodeIds: ["a", "b"],
};
const auth: DiagramGroup = {
  id: "auth",
  label: "auth",
  kind: "visual",
  nodeIds: ["a"],
};

function content(groups: readonly DiagramGroup[]): DiagramContent {
  const node = (id: string, x: number) => ({
    id,
    label: id,
    caption: "Lambda",
    icon: "lambda",
    position: { x, y: 0 },
    groupLabel: groups.find(
      (g) => g.kind === "visual" && g.nodeIds.includes(id),
    )?.label,
    accountLabel: groups.find(
      (g) => g.kind === "account" && g.nodeIds.includes(id),
    )?.label,
    inDefaultAccount: !groups.some(
      (g) => g.kind === "account" && g.nodeIds.includes(id),
    ),
  });
  return {
    nodes: [node("a", 0), node("b", 300), node("c", 600)],
    edges: [],
    groups,
  };
}

async function renderCanvas(
  groups: readonly DiagramGroup[],
  options: {
    marks?: DiagramMarks;
    onSelect?: (item: DiagramItem | undefined) => void;
    onGroupMove?: (move: DiagramGroupMove) => void;
  } = {},
) {
  render(
    <div style={{ width: 800, height: 400 }}>
      <DiagramCanvas
        content={content(groups)}
        marks={options.marks}
        onSelect={options.onSelect ?? (() => undefined)}
        onGroupMove={options.onGroupMove}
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

/** The boundary's wrapper for the group with this band text. */
function boundaryNamed(text: string): HTMLElement {
  const found = boundaries().find((b) => b.textContent.startsWith(text));
  if (found === undefined) throw new Error(`No boundary named ${text}`);
  return found;
}

describe("DiagramCanvas's account boundaries", () => {
  beforeEach(() => {
    stubDiagramBrowserApis();
  });
  afterEach(() => {
    cleanup();
  });

  // Fails if an account is drawn as a visual group, or its band lacks its
  // name or "Account", or its cloud icon is read out.
  it("draws an account's boundary with its name and 'Account' in the band", async () => {
    await renderCanvas([prod]);

    const wrapper = boundaryNamed("prod");
    const drawn = wrapper.querySelector("[data-kind]");
    expect(drawn?.getAttribute("data-kind")).toBe("account");
    expect(drawn?.textContent).toContain("prod");
    expect(drawn?.textContent).toContain("Account");
    expect(drawn?.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });

  // Fails if a visual group is given the account's look.
  it("draws a visual group's boundary as a visual one", async () => {
    await renderCanvas([auth]);

    expect(
      boundaryNamed("auth")
        .querySelector("[data-kind]")
        ?.getAttribute("data-kind"),
    ).toBe("visual");
  });

  // Fails if an account is drawn over a visual group, which hides the group's
  // band, though the account is larger or smaller.
  it("draws every account under every visual group", async () => {
    await renderCanvas([prod, auth]);

    const layer = (text: string) => Number(boundaryNamed(text).style.zIndex);
    expect(layer("prod")).toBeLessThan(layer("auth"));
    expect(layer("auth")).toBeLessThan(0);
  });

  // Fails if an account is layered by area alone: here the visual group is the
  // larger boundary, and it must still be above the account.
  it("draws an account under a visual group that is larger than it", async () => {
    const small: DiagramGroup = { ...prod, nodeIds: ["a"] };
    const wide: DiagramGroup = {
      id: "wide",
      label: "wide",
      kind: "visual",
      nodeIds: ["a", "b", "c"],
    };
    await renderCanvas([small, wide]);

    const layer = (text: string) => Number(boundaryNamed(text).style.zIndex);
    expect(layer("prod")).toBeLessThan(layer("wide"));
  });

  // Fails if an account's tab stop says it can be moved, or its boundary can
  // be dragged, while a visual group's can.
  it("describes an account without the move sentence and doesn't let it be dragged", async () => {
    await renderCanvas([prod, auth], { onGroupMove: () => undefined });

    const descriptionOf = (text: string) => {
      const id = boundaryNamed(text).getAttribute("aria-describedby") ?? "";
      return document.getElementById(id)?.textContent;
    };
    expect(descriptionOf("prod")).not.toContain("move it");
    expect(boundaryNamed("prod").classList.contains("draggable")).toBe(false);
    expect(descriptionOf("auth")).toContain("move it");
    expect(boundaryNamed("auth").classList.contains("draggable")).toBe(true);
  });

  // Fails if a box in a visual group and an account is drawn twice, or loses
  // one of the boundaries, or a click on a band selects the other group.
  it("draws a box in both once, and each band selects its own group", async () => {
    const selected: (DiagramItem | undefined)[] = [];
    await renderCanvas([prod, auth], { onSelect: (i) => selected.push(i) });

    expect(document.querySelectorAll(".react-flow__node-default")).toHaveLength(
      3,
    );
    expect(boundaries()).toHaveLength(2);
    fireEvent.click(boundaryNamed("prod"));
    fireEvent.click(boundaryNamed("auth"));
    expect(selected).toEqual([
      { kind: "group", id: "prod" },
      { kind: "group", id: "auth" },
    ]);
  });

  // Fails if the selected group of either kind isn't the only one marked.
  it.each(["prod", "auth"])("marks %s alone when it's selected", async (id) => {
    const marks: DiagramMarks = {
      selected: [{ kind: "group", id }],
      path: [],
      numbers: [],
    };
    await renderCanvas([prod, auth], { marks });

    const marked = boundaries()
      .filter((b) => b.classList.contains("selected"))
      .map((b) => b.getAttribute("data-group-id"));
    expect(marked).toEqual([id]);
  });

  // Fails if Enter on an account's tab stop doesn't select it.
  it("selects the account on Enter", async () => {
    const selected: (DiagramItem | undefined)[] = [];
    await renderCanvas([prod], { onSelect: (i) => selected.push(i) });

    fireEvent.keyDown(boundaryNamed("prod"), { key: "Enter" });

    expect(selected).toEqual([{ kind: "group", id: "prod" }]);
  });

  // Fails if the names or tab order drift from UX §5 and §10: accounts first,
  // a box saying its group then its account, and "the default account".
  it("names its tab stop and boxes, and tabs the accounts first", async () => {
    await renderCanvas([auth, prod]);

    const names = [...document.querySelectorAll(".react-flow__node")].map((n) =>
      n.getAttribute("aria-label"),
    );
    expect(names).toEqual([
      "prod, account of 2 components",
      "auth, group of 1 component",
      "a, Lambda, in auth, in account prod",
      "b, Lambda, in account prod",
      "c, Lambda, in the default account",
    ]);
  });
});
