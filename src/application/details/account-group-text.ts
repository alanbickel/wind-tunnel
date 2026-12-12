import type {
  AddToAccountGroupInput,
  RemoveAccountGroupInput,
  RemoveFromAccountGroupInput,
} from "../edits/account-group-edits";
import { accountGroupById, accountGroupOf } from "../edits/account-group-edits";
import { firstFreeGroupName } from "../edits/group-edits";
import { accountName, accountNameOf } from "../edits/account-group-step-names";
import type { ProjectRecord } from "../ports/project-record";
import { DEFAULT_ACCOUNT_LABEL } from "../run-analysis/limit-peaks";
import { goneGroupsText } from "./group-text";
import { nameOf } from "./name-of";

// What a screen reader hears after an account edit (UX design §10), worded
// from the record before the edit, as the undo steps' names are
// (`account-group-step-names.ts`): the edit may take away what it names.

/**
 * "Moved fn-orders to prod, from the default account.", or "…, from
 * staging." when it leaves another account.
 */
export function addedToAccountText(
  record: ProjectRecord,
  { groupId, componentId }: AddToAccountGroupInput,
): string {
  const component = nameOf(record.project, componentId);
  const to = accountName(record, groupId);
  const from = accountNameOf(record, componentId);
  return `Moved ${component} to ${to}, from ${from}.`;
}

/**
 * "Made Account 1 from the default account's 3 components.", or "…'s
 * component." for one; worded from the record before the edit.
 */
export function madeAccountOfDefaultText(record: ProjectRecord): string {
  const { architecture } = record.project;
  const groups = architecture.accountGroups;
  const count = architecture.components.filter(
    (c) => accountGroupOf(architecture, c.id) === undefined,
  ).length;
  const name = firstFreeGroupName({ label: "Account", groups });
  const members = count === 1 ? "component" : `${String(count)} components`;
  return `Made ${name} from ${DEFAULT_ACCOUNT_LABEL}'s ${members}.`;
}

/** "Moved fn-orders to the default account, from prod." */
export function removedFromAccountText(
  record: ProjectRecord,
  { componentId }: RemoveFromAccountGroupInput,
): string {
  const component = nameOf(record.project, componentId);
  const from = accountNameOf(record, componentId);
  return `Moved ${component} to ${DEFAULT_ACCOUNT_LABEL}, from ${from}.`;
}

/**
 * "Removed prod. Its 3 components are in the default account.", or "Its
 * component is…" for one.
 */
export function removedAccountText(
  record: ProjectRecord,
  { groupId }: RemoveAccountGroupInput,
): string {
  const group = accountGroupById(record.project.architecture, groupId);
  const count = group?.componentIds.length ?? 0;
  const members =
    count === 1 ? "Its component is" : `Its ${String(count)} components are`;
  const name = group?.name ?? groupId;
  return `Removed ${name}. ${members} in ${DEFAULT_ACCOUNT_LABEL}.`;
}

/** The records before and after an account edit. */
export interface AccountRecordChange {
  readonly before: ProjectRecord;
  readonly after: ProjectRecord;
}

/**
 * " prod is gone: it had no other boxes.", for each account the edit left
 * empty, so took away; "" if none went.
 */
export function goneAccountsText({
  before,
  after,
}: AccountRecordChange): string {
  return goneGroupsText({
    before: before.project.architecture.accountGroups,
    after: after.project.architecture.accountGroups,
  });
}
