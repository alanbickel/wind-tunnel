import { IMPLICIT_ACCOUNT_ID, type Project } from "../../domain/model/project";
import type { AccountDetails, DefaultAccountDetails } from "./details";
import type { Selection } from "./selection";

/** The ID the run reports an account's limits under: the group's, or the implicit account's. */
export function accountIdOfDetails(
  details: AccountDetails | DefaultAccountDetails,
): string {
  return details.kind === "account" ? details.groupId : IMPLICIT_ACCOUNT_ID;
}

/**
 * The selection of an account a run named, by its ID: the default account
 * for the implicit one, the group for a group. Undefined if the project no
 * longer has the group, since the run was worded from its own copy of the
 * project (ADR-0018).
 */
export function accountSelection(
  project: Project,
  accountId: string,
): Selection | undefined {
  if (accountId === IMPLICIT_ACCOUNT_ID) return { kind: "default-account" };
  const group = project.architecture.accountGroups.find(
    (g) => g.id === accountId,
  );
  return group && { kind: "group", groupId: group.id };
}
