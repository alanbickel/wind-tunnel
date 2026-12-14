import { IMPLICIT_ACCOUNT_ID } from "../../../domain/model/project";
import type { AccountLimitUse } from "../../../domain/metrics/metrics-snapshot";
import type { RunSoFar } from "../run-so-far";

/**
 * One component of an account that shares a limit, and its part in a window,
 * from its own metrics (ADR-0027 decision 6.3).
 */
export interface AccountMember {
  readonly componentId: string;
  /** Requests that reached it (its `arrivals`), summed over the window. */
  readonly started: number;
  /** The most it had in progress at once in the window. */
  readonly peakInProgress: number;
}

/** Which account and type share a limit. */
export interface AccountOwner {
  readonly accountId: string;
  readonly type: string;
}

/** The ID of the account a component is in: its group's, or the implicit one. */
export function accountOf(
  { architecture }: RunSoFar["project"],
  componentId: string,
): string {
  const group = architecture.accountGroups.find((g) =>
    g.componentIds.includes(componentId),
  );
  return group?.id ?? IMPLICIT_ACCOUNT_ID;
}

/** The account's limits that the component's type shares, as the latest snapshot reports. */
export function accountLimitsOf(
  run: RunSoFar,
  componentId: string,
): { owner: AccountOwner; use: AccountLimitUse }[] {
  const type = run.project.architecture.components.find(
    (c) => c.id === componentId,
  )?.type;
  if (type === undefined) return [];
  const accountId = accountOf(run.project, componentId);
  const limits = run.snapshots.at(-1)?.accounts[accountId]?.limits ?? [];
  return limits
    .filter((use) => use.type === type && use.memberIds.includes(componentId))
    .map((use) => ({ owner: { accountId, type }, use }));
}

/** The window to total over: indexes into `run.snapshots`; every second if omitted. */
export interface MembersInput {
  readonly run: RunSoFar;
  readonly owner: AccountOwner;
  readonly seconds?: readonly number[];
}

/**
 * The account's members of the type, in project order, each with its share of
 * the window: the components of the type in the group, or in no group for the
 * implicit account, that take from the shared limits as the run recorded them
 * (a function with reserved concurrency doesn't).
 */
export function membersOf({
  run,
  owner,
  seconds,
}: MembersInput): AccountMember[] {
  const snapshots =
    seconds === undefined
      ? run.snapshots
      : seconds.flatMap((i) => run.snapshots[i] ?? []);
  const takers =
    run.snapshots
      .at(-1)
      ?.accounts[owner.accountId]?.limits.find((u) => u.type === owner.type)
      ?.memberIds ?? [];
  return run.project.architecture.components
    .filter(
      (c) =>
        c.type === owner.type &&
        accountOf(run.project, c.id) === owner.accountId &&
        takers.includes(c.id),
    )
    .map(({ id }) => {
      const metrics = snapshots.flatMap((s) => s.components[id] ?? []);
      return {
        componentId: id,
        started: metrics.reduce((n, m) => n + m.arrivals, 0),
        peakInProgress: Math.max(0, ...metrics.map((m) => m.peakInProgress)),
      };
    });
}
