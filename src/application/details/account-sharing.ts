import type { ComponentType } from "../../domain/components/component-registry";
import { accountsWithMembers } from "../../domain/model/accounts-with-members";
import {
  IMPLICIT_ACCOUNT_ID,
  type AccountGroup,
  type Architecture,
} from "../../domain/model/project";
import type { AccountIssueView } from "../run-checks/account-issue-views";
import { accountGroupOf } from "../edits/account-group-edits";
import type { AccountSharing } from "./account-quotas";
import { valueAt } from "./config-value";
import type { SettingDetails } from "./details";
import {
  DEFAULT_ACCOUNT_NAME,
  leavesNote,
  lambdaReservations,
} from "./lambda-reservations";

/** An account (a group, or undefined for the default account), and the project's account issues. */
export interface AccountSharingInput {
  readonly architecture: Architecture;
  readonly group: AccountGroup | undefined;
  readonly issues: readonly AccountIssueView[];
}

/** The account's members, name, and issues, as its quota lines read them. */
export function accountSharing({
  architecture,
  group,
  issues,
}: AccountSharingInput): AccountSharing {
  const accountId = group?.id ?? IMPLICIT_ACCOUNT_ID;
  const found = accountsWithMembers(architecture).find(
    (a) => a.accountId === accountId,
  );
  return {
    accountId,
    accountName: group?.name ?? DEFAULT_ACCOUNT_NAME,
    members: found?.components ?? [],
    issues,
  };
}

/** A Lambda function's own Reserved concurrency setting, and where it sits. */
export interface ReservedSettingInput {
  readonly setting: SettingDetails;
  readonly componentId: string;
  readonly type: ComponentType | undefined;
  readonly architecture: Architecture;
  readonly issues: readonly AccountIssueView[];
}

/**
 * The setting with what its reservation leaves its account, or with the
 * account issue it's part of: a function that reserves too much shows the
 * issue instead of the line.
 */
export function withReservationNotes(
  input: ReservedSettingInput,
): SettingDetails {
  const { setting, componentId, type, architecture, issues } = input;
  if (setting.key !== "reservedConcurrency" || type === undefined) {
    return setting;
  }
  const group = accountGroupOf(architecture, componentId);
  const sharing = accountSharing({ architecture, group, issues });
  const stored = group?.quotas[type.type] ?? {};
  const concurrency = valueAt(type.parseQuotas(stored), "concurrency");
  if (typeof concurrency !== "number") return setting;
  const reservations = lambdaReservations({
    members: sharing.members.filter((m) => m.type === type.type),
    concurrency,
    accountName: sharing.accountName,
  });
  const mine = reservations.reserving.some(
    (m) => m.componentId === componentId,
  );
  const issue = mine
    ? issues.find(
        (i) =>
          i.accountId === sharing.accountId && i.componentType === type.type,
      )
    : undefined;
  return { ...setting, note: leavesNote(reservations, componentId), issue };
}
