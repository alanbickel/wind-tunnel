import { findGroup, type GroupHomes } from "../edits/find-group";
import type { DraftCheck } from "./number-draft";
import { nameKey } from "./project-name";

/** A group's name field: what's typed, and which group it names. */
export interface GroupNameInput {
  /** What's typed. Spaces around it are dropped. */
  readonly text: string;
  /** The record's groups of both kinds, whose names it must differ from. */
  readonly homes: GroupHomes;
  /** The group being named, whose own name doesn't count against it. */
  readonly groupId: string;
}

/**
 * A visual group's or an account's name, checked: not empty, and not used
 * by another group of either kind (UX design §4, §6). Names are compared
 * without the spaces around them and ignoring case, as projects' are, so
 * "auth" and "Auth" clash, and so do a visual group and an account both
 * called "prod". Check it before `renameGroup` or `renameAccountGroup`,
 * which take the name as given.
 */
export function checkGroupName({
  text,
  homes,
  groupId,
}: GroupNameInput): DraftCheck<string> {
  const name = text.trim();
  if (name === "") {
    return { status: "fails", message: emptyMessage(homes, groupId) };
  }
  const key = nameKey(name);
  const taken = otherNames(homes, groupId).some((n) => nameKey(n) === key);
  if (!taken) return { status: "passes", value: name };
  return {
    status: "fails",
    message:
      "Another group or account already uses this name. Please choose another name.",
  };
}

/** "An account needs a name." for an account; "A group needs a name." otherwise. */
function emptyMessage(homes: GroupHomes, groupId: string): string {
  return findGroup(homes, groupId)?.kind === "account"
    ? "An account needs a name."
    : "A group needs a name.";
}

/** The names of every visual group and account but this one. */
function otherNames(
  { project, layout }: GroupHomes,
  groupId: string,
): string[] {
  return [...layout.groups, ...project.architecture.accountGroups]
    .filter((g) => g.id !== groupId)
    .map((g) => g.name);
}
