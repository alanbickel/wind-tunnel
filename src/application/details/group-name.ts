import type { Layout } from "../ports/project-record";
import type { DraftCheck } from "./number-draft";
import { nameKey } from "./project-name";

/** A group's name field: what's typed, and which group it names. */
export interface GroupNameInput {
  /** What's typed. Spaces around it are dropped. */
  readonly text: string;
  /** The layout whose groups it must differ from. */
  readonly layout: Layout;
  /** The group being named, whose own name doesn't count against it. */
  readonly groupId: string;
}

/**
 * A group's name, checked: not empty, and not used by another group (UX
 * design §4, §6). Names are compared without the spaces around them and
 * ignoring case, as projects' are, so "auth" and "Auth" clash. Check it
 * before `renameGroup`, which takes the name as given.
 */
export function checkGroupName({
  text,
  layout,
  groupId,
}: GroupNameInput): DraftCheck<string> {
  const name = text.trim();
  if (name === "") {
    return { status: "fails", message: "A group needs a name." };
  }
  const key = nameKey(name);
  const taken = layout.groups.some(
    (g) => g.id !== groupId && nameKey(g.name) === key,
  );
  if (!taken) return { status: "passes", value: name };
  return {
    status: "fails",
    message:
      "Another group already uses this name. Please choose another name.",
  };
}
