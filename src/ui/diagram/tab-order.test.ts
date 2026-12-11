import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { DiagramGroup } from "./diagram-model";
import { groupNodeIdOf } from "./group-node";
import { inTabOrder } from "./tab-order";

function groupOf(
  id: string,
  nodeIds: readonly string[],
  kind: DiagramGroup["kind"] = "visual",
): DiagramGroup {
  return { id, label: id, kind, nodeIds };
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

  // Fails if an account is tabbed among the visual groups, or takes its members with it.
  it("tabs every account first, without its boxes, then the visual groups and boxes", () => {
    const groups = [
      groupOf("visual", ["a", "b"]),
      groupOf("acct-1", ["a", "c"], "account"),
      groupOf("acct-2", ["d"], "account"),
    ];
    const order = inTabOrder({
      groups,
      groupNodes: groups.map((group) => nodeOf(groupNodeIdOf(group.id))),
      boxNodes: ["a", "b", "c", "d"].map(nodeOf),
    });
    expect(order.map((node) => node.id)).toEqual([
      groupNodeIdOf("acct-1"),
      groupNodeIdOf("acct-2"),
      groupNodeIdOf("visual"),
      "a",
      "b",
      "c",
      "d",
    ]);
  });
});
