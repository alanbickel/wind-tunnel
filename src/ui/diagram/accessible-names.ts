import type { DiagramGroupKind, DiagramNode } from "./diagram-model";

/**
 * A box's accessible name: "fn-authorizer, Lambda", then ", in auth" for a
 * box in a visual group, then ", in account prod" for one in an account. A
 * box in none, in a project that has an account, says ", in the default
 * account"; with no accounts, nothing is said.
 */
export function boxNameOf(node: DiagramNode): string {
  const parts = [`${node.label}, ${node.caption}`];
  if (node.groupLabel !== undefined) parts.push(`in ${node.groupLabel}`);
  if (node.accountLabel !== undefined) {
    parts.push(`in account ${node.accountLabel}`);
  }
  if (node.inDefaultAccount === true) parts.push("in the default account");
  return parts.join(", ");
}

/** What a group's accessible name needs. */
export interface GroupNameInput {
  readonly label: string;
  readonly kind: DiagramGroupKind;
  readonly memberCount: number;
}

/** What each kind of group is called in its accessible name. */
const KIND_WORDS: Record<DiagramGroupKind, string> = {
  visual: "group",
  account: "account",
};

/** A group's accessible name: "auth, group of 2 components", "prod, account of 1 component". */
export function groupNameOf({
  label,
  kind,
  memberCount,
}: GroupNameInput): string {
  const noun = memberCount === 1 ? "component" : "components";
  return `${label}, ${KIND_WORDS[kind]} of ${String(memberCount)} ${noun}`;
}
