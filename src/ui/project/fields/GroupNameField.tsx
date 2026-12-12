import { useLayoutEffect, useRef } from "react";
import type {
  AccountDetails,
  GroupDetails,
} from "../../../application/details/details";
import { checkGroupName } from "../../../application/details/group-name";
import type { DraftCheck } from "../../../application/details/number-draft";
import {
  renameAccountGroup,
  type RenameAccountGroupInput,
} from "../../../application/edits/account-group-edits";
import { renameAccountGroupName } from "../../../application/edits/account-group-step-names";
import type { GroupHomes } from "../../../application/edits/find-group";
import {
  renameGroup,
  type RenameGroupInput,
} from "../../../application/edits/group-edits";
import { editGroups } from "../useGroupEdits";
import type { Edit } from "../useProjectEdits";
import type { ProjectSelection } from "../useSelection";
import type { FieldProps } from "./field-parts";
import { TextField } from "./TextField";
import { useDraft } from "./useDraft";

export interface GroupNameFieldProps {
  /** The record's groups of both kinds, whose other names the draft must differ from. */
  readonly homes: GroupHomes;
  /** A visual group's details, or an account's. */
  readonly details: GroupDetails | AccountDetails;
  /** Saves the rename, once the draft passes. */
  readonly onEdit: (edit: Edit) => void;
  readonly announce: FieldProps["announce"];
  /** Whether to take the focus, with the name selected: just after it's made. */
  readonly takeFocus: ProjectSelection["takeFocus"];
}

/**
 * A visual group's or an account's name. A draft that's empty, or that
 * another group of either kind already uses, stays in the field with its
 * message and doesn't save (UX design §4, §6). Takes the focus with its
 * text selected when `takeFocus` says so, so a new group, named "Group N",
 * or a new account, "Account N", can be named by typing.
 */
export function GroupNameField(props: GroupNameFieldProps) {
  const { homes, details, takeFocus } = props;
  const draft = useDraft(details.name);
  const inputRef = useRef<HTMLInputElement>(null);
  // A layout effect, as Details' heading takes the focus.
  useLayoutEffect(() => {
    if (!takeFocus("name")) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [takeFocus]);
  const check = checkGroupName({
    homes,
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
  RENAMES[details.kind](onEdit, { ...rename, was: details.name });
}

/** A rename, and the name it had, which a visual group's undo step names. */
interface Rename extends RenameGroupInput, RenameAccountGroupInput {
  readonly was: string;
}

/** Each kind's rename, saved through `onEdit` as one undo step. */
const RENAMES: Record<
  (GroupDetails | AccountDetails)["kind"],
  (onEdit: (edit: Edit) => void, rename: Rename) => void
> = {
  group: (onEdit, rename) => {
    onEdit({
      command: (record) => renameGroup(record, rename),
      describe: () => `Rename ${rename.was} to ${rename.name}`,
    });
  },
  account: (onEdit, rename) => {
    editGroups(onEdit, {
      command: (record) => renameAccountGroup(record, rename),
      name: (record) => renameAccountGroupName(record, rename),
    });
  },
};
