import type { DiagramNode } from "./diagram-model";

/** A box's accessible name: "fn-authorizer, Lambda", then ", in auth" for a box in a group. */
export function boxNameOf(node: DiagramNode): string {
  const name = `${node.label}, ${node.caption}`;
  return node.groupLabel === undefined
    ? name
    : `${name}, in ${node.groupLabel}`;
}

/** A group's accessible name: "auth, group of 2 components", or "of 1 component". */
export function groupNameOf(label: string, memberCount: number): string {
  const noun = memberCount === 1 ? "component" : "components";
  return `${label}, group of ${String(memberCount)} ${noun}`;
}
