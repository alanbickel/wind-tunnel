import { useLayoutEffect, useRef } from "react";
import type { GroupDetails } from "../../../application/details/details";
import { checkGroupName } from "../../../application/details/group-name";
import type { DraftCheck } from "../../../application/details/number-draft";
import { renameGroup } from "../../../application/edits/group-edits";
import type { Layout } from "../../../application/ports/project-record";
import type { Edit } from "../useProjectEdits";
import type { ProjectSelection } from "../useSelection";
import type { FieldProps } from "./field-parts";
import { TextField } from "./TextField";
import { useDraft } from "./useDraft";

export interface GroupNameFieldProps {
  /** The layout whose other groups' names the draft must differ from. */
  readonly layout: Layout;
  readonly details: GroupDetails;
  /** Saves the rename, once the draft passes. */
  readonly onEdit: (edit: Edit) => void;
  readonly announce: FieldProps["announce"];
  /** Whether to take the focus, with the name selected: just after it's made. */
  readonly takeFocus: ProjectSelection["takeFocus"];
}

/**
 * A group's name. A draft that's empty, or that another group already
 * uses, stays in the field with its message and doesn't save (UX design
 * §4, §6). Takes the focus with its text selected when `takeFocus` says
 * so, so a new group, named "Group N", can be named by typing.
 */
export function GroupNameField(props: GroupNameFieldProps) {
  const { layout, details, takeFocus } = props;
  const draft = useDraft(details.name);
  const inputRef = useRef<HTMLInputElement>(null);
  // A layout effect, as Details' heading takes the focus.
  useLayoutEffect(() => {
    if (!takeFocus("name")) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [takeFocus]);
  const check = checkGroupName({
    layout,
    groupId: details.groupId,
    text: draft.value,
  });
  return (
    <TextField
      label="Name"
      inputRef={inputRef}
      draft={draft}
      message={check.status === "fails" ? check.message : undefined}
      onCommit={() => {
        commitGroupName({ ...props, check, reset: draft.reset });
      }}
    />
  );
}

interface CommitGroupNameInput extends GroupNameFieldProps {
  readonly check: DraftCheck<string>;
  /** Puts back the saved name. */
  readonly reset: () => void;
}

/**
 * Renames the group if the draft passes; announces its message if not.
 * The same name with spaces around it renames nothing, and shows the name
 * as it was.
 */
function commitGroupName(input: CommitGroupNameInput): void {
  const { check, details, onEdit, announce, reset } = input;
  if (check.status === "fails") {
    announce(check.message);
    return;
  }
  if (check.value === details.name) {
    reset();
    return;
  }
  const rename = { groupId: details.groupId, name: check.value };
  onEdit({
    command: (record) => renameGroup(record, rename),
    describe: () => `Rename ${details.name} to ${rename.name}`,
  });
}
