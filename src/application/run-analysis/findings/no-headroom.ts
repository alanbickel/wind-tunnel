import type { MetricsSnapshot } from "../../../domain/metrics/metrics-snapshot";
import type { RunSoFar } from "../run-so-far";
import { accountLabel } from "../limit-peaks";
import { membersOf, type AccountMember } from "./account-members";
import type { TimeWindow } from "./finding";
import {
  exhaustedIn,
  isAccountRef,
  reportedLimits,
  type LimitRef,
} from "./limit-ref";
import { spanOf } from "./time-window";

/**
 * Limits of one component that refuse when full, ran out, and refused work
 * while they were out, in a run where no request failed: every refusal was
 * retried by a caller or tried again by a queue (findings.md §3.4). They
 * have no headroom left, so the verdict names them instead of quoting
 * their share.
 */
export interface RefusingLimits {
  readonly componentId: string;
  /** In the component's order. Two if both ran out (DynamoDB's buckets). */
  readonly limitNames: readonly string[];
  /** Seconds in which at least one of them was out. */
  readonly secondsOut: number;
  /** From the first of those seconds to the last. */
  readonly window: TimeWindow;
  /**
   * Attempts the component refused in those seconds. `rejected` doesn't
   * split refusals by limit, so one count covers all of `limitNames`.
   */
  readonly rejected: number;
}

/**
 * The limits an account's components of one type share, that refuse when
 * full, ran out, and refused work while they were out, in a run where no
 * request failed. Its members are each one's part in those seconds.
 */
export interface RefusingAccountLimits extends Omit<
  RefusingLimits,
  "componentId"
> {
  readonly accountId: string;
  /** The component type that shares the limits. */
  readonly type: string;
  /** The account's name: "the default account", or the group's name. */
  readonly account: string;
  /**
   * `rejected` is every member's refusals in those seconds, summed. It
   * doesn't split refusals by reason, so a member's own limit's refusals
   * count too.
   */
  readonly members: readonly AccountMember[];
}

/** A component's refusing limits, or an account's. */
export type NoHeadroomEntry = RefusingLimits | RefusingAccountLimits;

/** Whether the entry is an account's. */
export function isAccountEntry(
  entry: NoHeadroomEntry,
): entry is RefusingAccountLimits {
  return "accountId" in entry;
}

/**
 * Each owner's refusing limits that ran out in a second in which it
 * refused at least one attempt, in project order. A limit that reached
 * its size but refused nothing isn't here: it keeps the "closest to
 * failing" line, at 100.0%.
 */
export function noHeadroom(run: RunSoFar): NoHeadroomEntry[] {
  const byOwner = new Map<string, LimitRef[]>();
  for (const { ref, use } of reportedLimits(run)) {
    if (use.whenFull.kind !== "refuse") continue;
    const key = ownerKey(ref);
    byOwner.set(key, [...(byOwner.get(key) ?? []), ref]);
  }
  return [...byOwner.values()].flatMap((refs) => refusingLimits(run, refs));
}

/** What the limits of one entry have in common: a component, or an account and type. */
function ownerKey(ref: LimitRef): string {
  if (isAccountRef(ref)) return `account ${ref.accountId} ${ref.type}`;
  return `component ${ref.componentId}`;
}

/** The owner's limits that refused, if any, as one entry. */
function refusingLimits(
  run: RunSoFar,
  refs: readonly LimitRef[],
): NoHeadroomEntry[] {
  const refused = refs.filter((ref) => rejectedWhileOut(run, [ref]) > 0);
  const first = refused[0];
  if (first === undefined) return [];
  const seconds = secondsOut(run, refused);
  const shared = {
    limitNames: refused.map((r) => r.name),
    secondsOut: seconds.length,
    window: spanOf({
      snapshots: run.snapshots,
      first: seconds[0] ?? 0,
      last: seconds.at(-1) ?? 0,
    }),
    rejected: rejectedWhileOut(run, refused),
  };
  if (!isAccountRef(first))
    return [{ componentId: first.componentId, ...shared }];
  return [
    {
      accountId: first.accountId,
      type: first.type,
      account: accountLabel(run.project, first.accountId),
      ...shared,
      members: membersOf({ run, owner: first, seconds }),
    },
  ];
}

/** Indexes of the seconds in which any of the limits was out. */
function secondsOut(run: RunSoFar, refs: readonly LimitRef[]): number[] {
  return run.snapshots.flatMap((snapshot, index) =>
    anyOut(snapshot, refs) ? [index] : [],
  );
}

function anyOut(snapshot: MetricsSnapshot, refs: readonly LimitRef[]): boolean {
  return refs.some((ref) => exhaustedIn(snapshot, ref));
}

/**
 * Attempts refused in the seconds any of the limits was out: by their
 * component, or by every member of their account.
 */
function rejectedWhileOut(run: RunSoFar, refs: readonly LimitRef[]): number {
  const first = refs[0];
  if (first === undefined) return 0;
  const refusers = refusersOf(run, first);
  return run.snapshots
    .filter((snapshot) => anyOut(snapshot, refs))
    .reduce(
      (n, s) =>
        refusers.reduce(
          (sum, id) => sum + (s.components[id]?.rejected ?? 0),
          n,
        ),
      0,
    );
}

/** The components whose refusals the limit counts. */
function refusersOf(run: RunSoFar, ref: LimitRef): string[] {
  if (!isAccountRef(ref)) return [ref.componentId];
  return membersOf({ run, owner: ref, seconds: [] }).map((m) => m.componentId);
}
