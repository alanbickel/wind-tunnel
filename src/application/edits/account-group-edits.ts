import {
  IMPLICIT_ACCOUNT_ID,
  type AccountGroup,
  type Architecture,
  type Component,
} from "../../domain/model/project";
import type { ProjectRecord } from "../ports/project-record";
import { firstFreeGroupName } from "./group-edits";

// Account group commands (ADR-0026, ADR-0027). Account groups are in the
// architecture, so unlike the visual group commands each of these makes a
// run out of date (ADR-0018). They keep the architecture's rules for
// groups: a component is in at most one account group, and a group is
// never empty, so a command that takes out a group's last component
// removes the group too, in the same step. A group holds quotas only for
// types it has a component of, so taking out its last component of a type
// drops that type's quotas. A command that changes nothing returns the
// record it was given, so nothing saves. `SaveProject` checks the rest.

/** The account group that lists a component; undefined if it's in the implicit account. */
export function accountGroupOf(
  architecture: Architecture,
  componentId: string,
): AccountGroup | undefined {
  return architecture.accountGroups.find((g) =>
    g.componentIds.includes(componentId),
  );
}

/** The account group with an id, or undefined if there's none. */
export function accountGroupById(
  architecture: Architecture,
  groupId: string,
): AccountGroup | undefined {
  return architecture.accountGroups.find((g) => g.id === groupId);
}

/** A new account group, and the component it starts with. */
export interface MakeAccountGroupInput {
  /**
   * A new id, from the `IdGenerator` port, so it's unique among visual
   * groups too.
   */
  readonly groupId: string;
  readonly componentId: string;
}

/**
 * Makes an account group holding one component, with no quotas, named
 * with the first free "Account N". The component leaves the account group
 * it was in, as `addToAccountGroup` has it. Unchanged if the project has
 * no such component, the component is alone in its group already, or the
 * ID is the implicit account's, which no group can have.
 */
export function makeAccountGroup(
  record: ProjectRecord,
  { groupId, componentId }: MakeAccountGroupInput,
): ProjectRecord {
  const { architecture } = record.project;
  if (groupId === IMPLICIT_ACCOUNT_ID) return record;
  if (componentOf(architecture, componentId) === undefined) return record;
  const current = accountGroupOf(architecture, componentId);
  if (current?.componentIds.length === 1) return record;
  const left = withoutAccountMember(architecture, componentId);
  const groups = left.accountGroups;
  const group: AccountGroup = {
    id: groupId,
    name: firstFreeGroupName({ label: "Account", groups }),
    componentIds: [componentId],
    quotas: {},
  };
  return withArchitecture(record, {
    ...left,
    accountGroups: [...groups, group],
  });
}

/** The new account group that takes the implicit account's components. */
export interface MakeAccountOfDefaultInput {
  /** A new id, from the `IdGenerator` port, as `makeAccountGroup` takes. */
  readonly groupId: string;
}

/**
 * Moves every component in the implicit account into one new account group,
 * named with the first free "Account N", with no quotas, in one step. The
 * members still share every quota at its default, so a run of the project
 * gives the same result. Unchanged if the implicit account is empty, or the
 * ID is the implicit account's.
 */
export function makeAccountOfDefault(
  record: ProjectRecord,
  { groupId }: MakeAccountOfDefaultInput,
): ProjectRecord {
  const { architecture } = record.project;
  if (groupId === IMPLICIT_ACCOUNT_ID) return record;
  const componentIds = architecture.components
    .map((c) => c.id)
    .filter((id) => accountGroupOf(architecture, id) === undefined);
  if (componentIds.length === 0) return record;
  const group: AccountGroup = {
    id: groupId,
    name: firstFreeGroupName({
      label: "Account",
      groups: architecture.accountGroups,
    }),
    componentIds,
    quotas: {},
  };
  return withArchitecture(record, {
    ...architecture,
    accountGroups: [...architecture.accountGroups, group],
  });
}

/** An account group, and its new name. */
export interface RenameAccountGroupInput {
  readonly groupId: string;
  readonly name: string;
}

/** Renames an account group. Unchanged if there's no such group, or it has the name already. */
export function renameAccountGroup(
  record: ProjectRecord,
  { groupId, name }: RenameAccountGroupInput,
): ProjectRecord {
  const group = accountGroupById(record.project.architecture, groupId);
  if (group === undefined || group.name === name) return record;
  return withAccountGroup(record, { ...group, name });
}

/** An account group, and a component to put in it. */
export interface AddToAccountGroupInput {
  readonly groupId: string;
  readonly componentId: string;
}

/**
 * Adds a component to the end of an account group's list. It leaves the
 * account group it was in, which goes too if that leaves it empty, and
 * which drops the component's type's quotas if it was the last of its type
 * there, so a move between accounts is one step. Unchanged if there's no
 * such group or component, or the component is in the group already.
 */
export function addToAccountGroup(
  record: ProjectRecord,
  { groupId, componentId }: AddToAccountGroupInput,
): ProjectRecord {
  const { architecture } = record.project;
  const group = accountGroupById(architecture, groupId);
  if (group === undefined) return record;
  if (componentOf(architecture, componentId) === undefined) return record;
  if (group.componentIds.includes(componentId)) return record;
  const left = withoutAccountMember(architecture, componentId);
  const componentIds = [...group.componentIds, componentId];
  return withArchitecture(record, {
    ...left,
    accountGroups: left.accountGroups.map((g) =>
      g.id === groupId ? { ...g, componentIds } : g,
    ),
  });
}

/** A component to take out of its account group. */
export interface RemoveFromAccountGroupInput {
  readonly componentId: string;
}

/**
 * Takes a component out of its account group, into the implicit account,
 * as `withoutAccountMember` does. Unchanged if it's in no account group.
 */
export function removeFromAccountGroup(
  record: ProjectRecord,
  { componentId }: RemoveFromAccountGroupInput,
): ProjectRecord {
  const { architecture } = record.project;
  if (accountGroupOf(architecture, componentId) === undefined) return record;
  return withArchitecture(
    record,
    withoutAccountMember(architecture, componentId),
  );
}

/** An account group to remove. */
export interface RemoveAccountGroupInput {
  readonly groupId: string;
}

/**
 * Removes an account group, with its quotas. Its components stay, in the
 * implicit account. Unchanged if there's no such group.
 */
export function removeAccountGroup(
  record: ProjectRecord,
  { groupId }: RemoveAccountGroupInput,
): ProjectRecord {
  const { architecture } = record.project;
  if (accountGroupById(architecture, groupId) === undefined) return record;
  const accountGroups = architecture.accountGroups.filter(
    (g) => g.id !== groupId,
  );
  return withArchitecture(record, { ...architecture, accountGroups });
}

/**
 * The architecture with a component in no account group: taken out of the
 * one that listed it, which goes if that leaves it empty, and drops the
 * quotas of the component's type if no other component of the type is
 * left in it. `removeComponent` uses it, so no account group lists a
 * component the project doesn't have.
 */
export function withoutAccountMember(
  architecture: Architecture,
  componentId: string,
): Architecture {
  const group = accountGroupOf(architecture, componentId);
  if (group === undefined) return architecture;
  const componentIds = group.componentIds.filter((id) => id !== componentId);
  const left = { ...group, componentIds };
  const type = componentOf(architecture, componentId)?.type;
  const kept = keepsType(architecture, { group: left, type });
  const next = kept ? left : withoutQuotasFor(left, type);
  const accountGroups = architecture.accountGroups
    .map((g) => (g === group ? next : g))
    .filter((g) => g.componentIds.length > 0);
  return { ...architecture, accountGroups };
}

/** A group, and a component type that may have left it. */
interface GroupTypeInput {
  readonly group: AccountGroup;
  readonly type: string | undefined;
}

/** True if the group still has a component of the type. */
function keepsType(
  architecture: Architecture,
  { group, type }: GroupTypeInput,
): boolean {
  return group.componentIds.some(
    (id) => componentOf(architecture, id)?.type === type,
  );
}

/** The group without its quotas for a type. */
function withoutQuotasFor(
  group: AccountGroup,
  type: string | undefined,
): AccountGroup {
  const quotas = Object.fromEntries(
    Object.entries(group.quotas).filter(([t]) => t !== type),
  );
  return { ...group, quotas };
}

function componentOf(
  architecture: Architecture,
  componentId: string,
): Component | undefined {
  return architecture.components.find((c) => c.id === componentId);
}

/** The record with this architecture. */
export function withArchitecture(
  record: ProjectRecord,
  architecture: Architecture,
): ProjectRecord {
  return { ...record, project: { ...record.project, architecture } };
}

/** The record with an account group, matched by id, replaced. */
export function withAccountGroup(
  record: ProjectRecord,
  group: AccountGroup,
): ProjectRecord {
  const { architecture } = record.project;
  const accountGroups = architecture.accountGroups.map((g) =>
    g.id === group.id ? group : g,
  );
  return withArchitecture(record, { ...architecture, accountGroups });
}
