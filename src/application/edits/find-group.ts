import type { AccountGroup } from "../../domain/model/project";
import type { Group, ProjectRecord } from "../ports/project-record";

/** A visual group, from the record's layout. */
export interface FoundVisualGroup {
  readonly kind: "visual";
  readonly group: Group;
}

/** An account, from the project's architecture. */
export interface FoundAccount {
  readonly kind: "account";
  readonly group: AccountGroup;
}

/** A group found by its id, and which home it was in. */
export type FoundGroup = FoundVisualGroup | FoundAccount;

/** What a lookup searches: both homes of a group. */
export type GroupHomes = Pick<ProjectRecord, "project" | "layout">;

/**
 * The group with an id, from either home, with its kind: the layout's
 * visual groups first, then the architecture's accounts. Group ids are
 * unique across both homes (ADR-0026), so at most one matches. Undefined if
 * there's none.
 *
 * The visual-group commands in `group-edits.ts` look only in the layout, so
 * given an account's id they change nothing.
 */
export function findGroup(
  { project, layout }: GroupHomes,
  groupId: string,
): FoundGroup | undefined {
  const visual = layout.groups.find((g) => g.id === groupId);
  if (visual !== undefined) return { kind: "visual", group: visual };
  const account = project.architecture.accountGroups.find(
    (g) => g.id === groupId,
  );
  return account === undefined
    ? undefined
    : { kind: "account", group: account };
}
