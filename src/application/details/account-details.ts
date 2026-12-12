import type {
  AccountGroup,
  Architecture,
  Component,
  Project,
} from "../../domain/model/project";
import { accountGroupOf } from "../edits/account-group-edits";
import type {
  AccountDetails,
  DefaultAccountDetails,
  GroupCandidate,
  GroupMember,
} from "./details";
import { quotaSections, type QuotaSectionsContext } from "./account-quotas";
import { accountSharing } from "./account-sharing";
import type { AccountIssueView } from "../run-checks/account-issue-views";
import { nameOf } from "./name-of";

/** An account group, in its project. */
export interface AccountDetailsInput {
  readonly project: Project;
  readonly group: AccountGroup;
  /** The project's account issues, shown under the quota they're about. */
  readonly issues?: readonly AccountIssueView[];
}

/**
 * An account's details (UX design §4, "Accounts"): its name, its components
 * by name, in its order, and every other component, which "Add a
 * component…" offers, each saying the account it's in, since adding it
 * moves it from there.
 */
export function accountDetails(
  { project, group, issues = [] }: AccountDetailsInput,
  context: QuotaSectionsContext,
): AccountDetails {
  const { architecture } = project;
  const sharing = accountSharing({ architecture, group, issues });
  const candidates = architecture.components
    .filter((c) => !group.componentIds.includes(c.id))
    .map((c) => candidate(architecture, c));
  return {
    kind: "account",
    groupId: group.id,
    name: group.name,
    members: group.componentIds.map((id) => memberOf(project, id)),
    candidates,
    quotaSections: quotaSections(
      {
        project,
        componentIds: group.componentIds,
        quotas: group.quotas,
        sharing,
      },
      context,
    ),
  };
}

/**
 * A component the account can add: "fn-orders, in staging", or
 * "orders-db" for one in the default account.
 */
function candidate(
  architecture: Architecture,
  component: Component,
): GroupCandidate {
  const current = accountGroupOf(architecture, component.id);
  const where = current === undefined ? "" : `, in ${current.name}`;
  return { componentId: component.id, label: `${component.name}${where}` };
}

/** What the default account's quotas are read from, and the project's account issues to show under them. */
export interface DefaultAccountContext extends QuotaSectionsContext {
  readonly issues?: readonly AccountIssueView[];
}

/**
 * The default account's details: the components in no account, by name, in
 * project order. None when every component is in an account.
 */
export function defaultAccountDetails(
  project: Project,
  context: DefaultAccountContext,
): DefaultAccountDetails {
  const { issues = [] } = context;
  const ids = defaultAccountIds(project);
  const sharing = accountSharing({
    architecture: project.architecture,
    group: undefined,
    issues,
  });
  return {
    kind: "default-account",
    members: ids.map((id) => memberOf(project, id)),
    quotaSections: quotaSections(
      { project, componentIds: ids, quotas: {}, sharing },
      context,
    ),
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
