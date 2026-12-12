import { nameOf } from "../details/name-of";
import type { ProjectRecord } from "../ports/project-record";
import { DEFAULT_ACCOUNT_LABEL } from "../run-analysis/limit-peaks";
import {
  accountGroupById,
  accountGroupOf,
  type AddToAccountGroupInput,
  type MakeAccountGroupInput,
  type RemoveAccountGroupInput,
  type RemoveFromAccountGroupInput,
  type RenameAccountGroupInput,
} from "./account-group-edits";
import { firstFreeGroupName } from "./group-edits";

// What each account group command is called as an undo step (UX design
// §4, "Accounts"). Each takes the record before the command and the
// command's input, so it can name what the command will take away, as the
// visual group commands' names do (`group-step-names.ts`).

/** "Make Account 1 with fn-orders", with the name `makeAccountGroup` gives it. */
export function makeAccountGroupName(
  record: ProjectRecord,
  { componentId }: MakeAccountGroupInput,
): string {
  const groups = record.project.architecture.accountGroups;
  const name = firstFreeGroupName({ label: "Account", groups });
  return `Make ${name} with ${nameOf(record.project, componentId)}`;
}

/** "Make Account 1 from the default account". */
export function makeAccountOfDefaultName(record: ProjectRecord): string {
  const groups = record.project.architecture.accountGroups;
  const name = firstFreeGroupName({ label: "Account", groups });
  return `Make ${name} from ${DEFAULT_ACCOUNT_LABEL}`;
}

/** "Move fn-orders to prod". */
export function addToAccountGroupName(
  record: ProjectRecord,
  { groupId, componentId }: AddToAccountGroupInput,
): string {
  const component = nameOf(record.project, componentId);
  return `Move ${component} to ${accountName(record, groupId)}`;
}

/** "Move fn-orders to the default account". */
export function removeFromAccountGroupName(
  record: ProjectRecord,
  { componentId }: RemoveFromAccountGroupInput,
): string {
  const component = nameOf(record.project, componentId);
  return `Move ${component} to ${DEFAULT_ACCOUNT_LABEL}`;
}

/** "Rename prod to production". */
export function renameAccountGroupName(
  record: ProjectRecord,
  { groupId, name }: RenameAccountGroupInput,
): string {
  return `Rename ${accountName(record, groupId)} to ${name}`;
}

/** "Remove account prod". */
export function removeAccountGroupName(
  record: ProjectRecord,
  { groupId }: RemoveAccountGroupInput,
): string {
  return `Remove account ${accountName(record, groupId)}`;
}

/** The account group's name, or its id if there's no such group, as `nameOf` does. */
export function accountName(record: ProjectRecord, groupId: string): string {
  return (
    accountGroupById(record.project.architecture, groupId)?.name ?? groupId
  );
}

/** The name of the account a component is in: its group's, or "the default account". */
export function accountNameOf(
  record: ProjectRecord,
  componentId: string,
): string {
  const group = accountGroupOf(record.project.architecture, componentId);
  return group?.name ?? DEFAULT_ACCOUNT_LABEL;
}
