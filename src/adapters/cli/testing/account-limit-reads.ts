import { createAwsComponentRegistry } from "../../../domain/components/aws";
import type {
  AccountLimitUse,
  AccountMetrics,
  LimitUse,
  MetricsSnapshot,
} from "../../../domain/metrics/metrics-collector";
import { componentIn } from "../../../domain/metrics/testing/snapshot-lookups";
import {
  IMPLICIT_ACCOUNT_ID,
  type Component,
  type Project,
} from "../../../domain/model/project";

// What the reconciliation suites need to check an account's limits against
// its members: who the members are, and what each of them refused.

const registry = createAwsComponentRegistry();

export const sum = (values: readonly number[]) =>
  values.reduce((n, v) => n + v, 0);

/** The components of each account, by account ID: a group's, then those in no group. */
function accountMembers(project: Project): Map<string, Component[]> {
  const { components, accountGroups } = project.architecture;
  const byId = new Map(components.map((c) => [c.id, c]));
  const members = new Map<string, Component[]>(
    accountGroups.map((g) => [
      g.id,
      g.componentIds.flatMap((id) => byId.get(id) ?? []),
    ]),
  );
  const grouped = new Set(accountGroups.flatMap((g) => g.componentIds));
  members.set(
    IMPLICIT_ACCOUNT_ID,
    components.filter((c) => !grouped.has(c.id)),
  );
  return members;
}

/** The IDs of an account's components of one type. */
function memberIds(members: readonly Component[], type: string): string[] {
  return members.filter((c) => c.type === type).map((c) => c.id);
}

/** One limit an account's components share, in one snapshot. */
export interface AccountLimitInWindow {
  readonly snapshot: MetricsSnapshot;
  /** The IDs of the components of the limit's type in the account. */
  readonly members: readonly string[];
  readonly limit: AccountLimitUse;
  /** Names the limit and window in a failure message. */
  readonly where: string;
}

/** Every limit of every account in every snapshot. */
export function everyAccountLimit(
  project: Project,
  snapshots: readonly MetricsSnapshot[],
): AccountLimitInWindow[] {
  const members = accountMembers(project);
  return snapshots.flatMap((snapshot) =>
    Object.entries(snapshot.accounts).flatMap(([id, account]) =>
      account.limits.map((limit) => ({
        snapshot,
        members: memberIds(members.get(id) ?? [], limit.type),
        limit,
        where: `${id} ${limit.type} ${limit.name} at ${String(snapshot.endMs)} ms`,
      })),
    ),
  );
}

/** One rejection reason of one account's type in one snapshot, with what refused it. */
export interface AccountReason {
  /** The `refused` of every limit declaring the reason: the account's, and its members'. */
  readonly refused: number;
  /** The members' `rejected`, all of it this reason, since the type has no other. */
  readonly rejected: number;
  /** Whether limits are the only thing the type rejects with this reason for. */
  readonly onlyLimits: boolean;
  readonly where: string;
}

/**
 * Types whose every rejection with a reason comes from a limit that
 * declares it. A type not listed also rejects for something else, such as a
 * full line, so its limits may account for only some of the rejections.
 */
const LIMITS_ARE_ONLY_SOURCE: ReadonlySet<string> = new Set(["lambda"]);

/** The one reason a type rejects with; throws if it has none or several. */
function onlyReason(type: string): string {
  const reasons = Object.keys(registry.get(type)?.rejectionReasons ?? {});
  const [reason, ...others] = reasons;
  if (reason === undefined || others.length > 0) {
    throw new Error(`${type} has ${String(reasons.length)} rejection reasons`);
  }
  return reason;
}

/** The limits that refuse with `reason`. */
function declaring(limits: readonly LimitUse[], reason: string): LimitUse[] {
  return limits.filter(
    (l) => l.whenFull.kind === "refuse" && l.whenFull.reason === reason,
  );
}

/** One account's limits of a type, and the members that share them. */
interface AccountOfType {
  readonly snapshot: MetricsSnapshot;
  readonly account: AccountMetrics;
  readonly accountId: string;
  readonly type: string;
  readonly members: readonly string[];
}

function reasonOf(input: AccountOfType): AccountReason {
  const { snapshot, account, accountId, type, members } = input;
  const reason = onlyReason(type);
  const own = account.limits.filter((l) => l.type === type);
  const theirs = members.flatMap((m) => componentIn(snapshot, m).limits);
  return {
    refused: sum(declaring([...own, ...theirs], reason).map((l) => l.refused)),
    rejected: sum(members.map((m) => componentIn(snapshot, m).rejected)),
    onlyLimits: LIMITS_ARE_ONLY_SOURCE.has(type),
    where: `${accountId} ${type} ${reason} at ${String(snapshot.endMs)} ms`,
  };
}

/** Each reason of each account's types, with the refusals of the limits that declare it. */
export function everyAccountReason(
  project: Project,
  snapshot: MetricsSnapshot,
): AccountReason[] {
  const members = accountMembers(project);
  return Object.entries(snapshot.accounts).flatMap(([accountId, account]) =>
    [...new Set(account.limits.map((l) => l.type))].map((type) =>
      reasonOf({
        snapshot,
        account,
        accountId,
        type,
        members: memberIds(members.get(accountId) ?? [], type),
      }),
    ),
  );
}
