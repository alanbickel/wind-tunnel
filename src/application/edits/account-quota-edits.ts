import type {
  ComponentRegistry,
  ComponentType,
} from "../../domain/components/component-registry";
import type { AccountGroup, AccountQuotas } from "../../domain/model/project";
import type { ProjectRecord } from "../ports/project-record";
import { valueAt } from "../details/config-value";
import { sameContent } from "../run-analysis/same-content";
import { accountGroupById, withAccountGroup } from "./account-group-edits";

// An account group command (ADR-0019, ADR-0027 decision 4) for one quota.
// Like `setStepSetting`, it checks the value itself and stores only what
// differs from the type's default, so it needs the type: the registry
// gives its defaults and its schema. It makes a run out of date, as every
// account group command does.

/** One quota of one type in one account group, and its new value. */
export interface SetAccountQuotaInput {
  readonly groupId: string;
  /** The component type the quota is for, e.g. `"lambda"`. */
  readonly type: string;
  /** The quota's key in the type's quota schema, e.g. `"concurrency"`. */
  readonly key: string;
  /** The new value; the type's default makes the group follow it again. */
  readonly value: unknown;
  /** The types: each one's quota schema and defaults. */
  readonly registry: ComponentRegistry;
}

/**
 * Sets one of an account group's quotas for a type. A group stores only
 * what it sets, so a value equal to the type's default removes its key,
 * and the type loses its entry when none is left. Returns the record as it
 * was for a group that isn't there, a type that declares no account
 * limits or that the group has no component of, a key the type's quotas
 * don't have, a value the schema refuses, and a change that leaves the
 * quotas as they were.
 */
export function setAccountQuota(
  record: ProjectRecord,
  input: SetAccountQuotaInput,
): ProjectRecord {
  const found = groupAndType(record, input);
  if (found === undefined) return record;
  const { group, type } = found;
  const current = group.quotas[input.type] ?? {};
  const next = nextQuotas({ ...input, current, type });
  if (next === undefined || sameContent(next, current)) return record;
  return withAccountGroup(record, withQuotas(group, { ...input, next }));
}

/** The group a change is to, and the type of its quotas. */
interface GroupAndType {
  readonly group: AccountGroup;
  readonly type: ComponentType;
}

/**
 * The change's group, and its type if the group may hold quotas for it:
 * the type declares account limits, and the group has a component of it.
 */
function groupAndType(
  record: ProjectRecord,
  { groupId, type: typeName, registry }: SetAccountQuotaInput,
): GroupAndType | undefined {
  const { architecture } = record.project;
  const group = accountGroupById(architecture, groupId);
  const type = registry.get(typeName);
  if (group === undefined || type?.declaresAccountLimits !== true) {
    return undefined;
  }
  const hasMember = architecture.components.some(
    (c) => c.type === typeName && group.componentIds.includes(c.id),
  );
  return hasMember ? { group, type } : undefined;
}

/** A change, the type's quotas the group holds now, and the type. */
interface NextQuotasInput extends Pick<SetAccountQuotaInput, "key" | "value"> {
  readonly current: AccountQuotas;
  readonly type: ComponentType;
}

/**
 * The quotas with the change, without the key if the value is the
 * default; undefined if the type has no such quota, or the schema refuses
 * the value. Only the changed key's issues count, so a quota stored wrong
 * elsewhere doesn't block fixing this one.
 */
function nextQuotas(input: NextQuotasInput): AccountQuotas | undefined {
  const { current, type, key, value } = input;
  const defaults = type.parseQuotas({});
  if (!Object.hasOwn(defaults, key)) return undefined;
  const others = Object.entries(current).filter(([k]) => k !== key);
  const isDefault = sameContent(value, valueAt(defaults, key));
  const next = Object.fromEntries(
    isDefault ? others : [...others, [key, value]],
  );
  const issues = type
    .checkQuotas(next)
    .filter((issue) => issue.path[0] === key);
  return issues.length === 0 ? next : undefined;
}

/** A type, and the quotas the group is to hold for it. */
interface WithQuotasInput {
  readonly type: string;
  readonly next: AccountQuotas;
}

/** The group holding `next` for the type; no entry for it if `next` is empty. */
function withQuotas(
  group: AccountGroup,
  { type, next }: WithQuotasInput,
): AccountGroup {
  const others = Object.entries(group.quotas).filter(([t]) => t !== type);
  const entries: [string, AccountQuotas][] =
    Object.keys(next).length === 0 ? others : [...others, [type, next]];
  return { ...group, quotas: Object.fromEntries(entries) };
}
