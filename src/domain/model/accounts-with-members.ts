import {
  IMPLICIT_ACCOUNT_ID,
  type AccountQuotas,
  type Architecture,
  type Component,
} from "./project";

/** One account's members, and the quotas its group stores for their types. */
export interface AccountMembers {
  readonly accountId: string;
  /** In the order they're listed (a group's) or in the project (the implicit account's). */
  readonly components: readonly Component[];
  readonly quotas: Readonly<Record<string, AccountQuotas>>;
}

/**
 * The accounts that have members, in the order their shared state is built
 * (ADR-0027 decision 3.1): account groups in the project's order, then the
 * implicit account, which holds the components in no group, at the types'
 * default quotas.
 */
export function accountsWithMembers({
  components,
  accountGroups,
}: Architecture): AccountMembers[] {
  const byId = new Map(components.map((c) => [c.id, c]));
  const grouped = new Set(accountGroups.flatMap((g) => g.componentIds));
  const groups = accountGroups.map((group) => ({
    accountId: group.id,
    components: group.componentIds.flatMap((id) => byId.get(id) ?? []),
    quotas: group.quotas,
  }));
  const implicit = {
    accountId: IMPLICIT_ACCOUNT_ID,
    components: components.filter((c) => !grouped.has(c.id)),
    quotas: {},
  };
  return implicit.components.length === 0 ? groups : [...groups, implicit];
}

/** Components by type, types in the order their first component appears. */
export function membersByType(
  components: readonly Component[],
): Map<string, Component[]> {
  const byType = new Map<string, Component[]>();
  for (const component of components) {
    const members = byType.get(component.type) ?? [];
    members.push(component);
    byType.set(component.type, members);
  }
  return byType;
}
