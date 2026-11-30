import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { DiagramGroup } from "./diagram-model";
import { groupNodeIdOf } from "./group-node";
import { inTabOrder } from "./tab-order";

function groupOf(id: string, nodeIds: readonly string[]): DiagramGroup {
  return { id, label: id, kind: "visual", nodeIds };
}

function nodeOf(id: string): Node {
  return { id, position: { x: 0, y: 0 }, data: {} };
}

describe("inTabOrder", () => {
  // Fails if the `taken` set is dropped: box "b" then appears under both
  // groups, which gives React Flow a duplicate node id.
  it("tabs a box in two groups once, under the first group", () => {
    const groups = [
      groupOf("first", ["a", "b"]),
      groupOf("second", ["b", "c"]),
    ];
    const order = inTabOrder({
      groups,
      groupNodes: groups.map((group) => nodeOf(groupNodeIdOf(group.id))),
      boxNodes: ["a", "b", "c", "d"].map(nodeOf),
    });
    expect(order.map((node) => node.id)).toEqual([
      groupNodeIdOf("first"),
      "a",
      "b",
      groupNodeIdOf("second"),
      "c",
      "d",
    ]);
  });
});
