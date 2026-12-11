import type { AccountGroup, Project } from "../../domain/model/project";
import type {
  AccountDetails,
  DefaultAccountDetails,
  GroupMember,
} from "./details";
import { nameOf } from "./name-of";

/** An account's details (UX design §4, "Accounts"): its name, and its components by name, in its order. */
export function accountDetails(
  project: Project,
  group: AccountGroup,
): AccountDetails {
  return {
    kind: "account",
    groupId: group.id,
    name: group.name,
    members: group.componentIds.map((id) => memberOf(project, id)),
  };
}

/**
 * The default account's details: the components in no account, by name, in
 * project order. None when every component is in an account.
 */
export function defaultAccountDetails(project: Project): DefaultAccountDetails {
  return {
    kind: "default-account",
    members: defaultAccountIds(project).map((id) => memberOf(project, id)),
  };
}

/** The ids of the components in no account, in project order. */
export function defaultAccountIds({ architecture }: Project): string[] {
  const inAccount = new Set(
    architecture.accountGroups.flatMap((g) => g.componentIds),
  );
  return architecture.components
    .map((c) => c.id)
    .filter((id) => !inAccount.has(id));
}

function memberOf(project: Project, componentId: string): GroupMember {
  return { componentId, name: nameOf(project, componentId) };
}
