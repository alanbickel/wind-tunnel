import { count, seconds } from "./number-format";
import type { ComponentNames } from "./component-names";
import {
  accountLabel,
  accountLimitPeaks,
  type AccountLimitPeak,
} from "./limit-peaks";
import type { RunSoFar } from "./run-so-far";
import { exhaustedIn, refOfPeak, limitUseIn } from "./findings/limit-ref";
import { accountOf, membersOf } from "./findings/account-members";
import { spanOf } from "./findings/time-window";

/** How an account did in the run so far, from its own limits only. */
export type AccountStatus = "refused" | "waited" | undefined;

/** One limit an account's members share, as the inspector shows it after a run. */
export interface AccountRunLimit {
  readonly id: string;
  /** The component type whose members share it. */
  readonly type: string;
  /** "Lambda concurrency": the type's display name, then the limit's name. */
  readonly label: string;
  readonly peak: number;
  readonly limit: number;
  /** "1,000 of 1,000 · 100%", the percentage rounded down. */
  readonly readout: string;
  /** Whether all of it was used at the peak, which the gauge shows as danger. */
  readonly full: boolean;
  /**
   * For a concurrency limit that ran out: "All in use from 31 s to 44 s."
   * Undefined otherwise.
   */
  readonly fullWindow: string | undefined;
  /**
   * For a concurrency limit: each member's slots at the end of the first
   * second that ended with the account at its peak, largest first: "At the
   * peak: fn-orders 870, fn-authorizer 130." Undefined for a bucket, which has
   * no members' slots, or if no second ended at the peak.
   */
  readonly atThePeak: string | undefined;
  /** The members' slots the line quotes, in its order; they add up to `peak`. */
  readonly atPeak: readonly MemberAtPeak[];
}

/** One member's slots at the end of the second the account's limit ended at its peak. */
export interface MemberAtPeak {
  readonly componentId: string;
  /** Its requests in progress at the second's end: one slot each. */
  readonly inProgress: number;
}

/** What an account's inspector says of the run. */
export interface AccountInRun {
  readonly status: AccountStatus;
  /** "Refused 4,210 requests at its Lambda concurrency", for each limit that refused. */
  readonly refusals: readonly string[];
  /** Each of the account's limits in the run, in `limitPeaks`'s order. */
  readonly limits: readonly AccountRunLimit[];
}

/** How an account's run is worded. */
export interface AccountWords {
  /** A component type's display name. */
  readonly typeNameOf: (type: string) => string;
  /** How a member is named. */
  readonly nameOf: ComponentNames;
}

/** The run, and the account to describe. */
export interface AccountInRunInput {
  readonly run: RunSoFar;
  readonly accountId: string;
}

/**
 * What the run did to one account's limits: its status, the limits that
 * refused, and each limit's gauge. Every account that the run reported has
 * one, the default account included.
 */
export function accountInRun(
  { run, accountId }: AccountInRunInput,
  words: AccountWords,
): AccountInRun {
  const refused = refusedByLimit(run, peaksOf(run, accountId));
  return {
    status: statusOfPeaks(refused),
    refusals: refused
      .filter((r) => r.refused > 0)
      .map((r) => refusalLine(r, words)),
    limits: refused.map(({ peak }) => limitOfPeak({ run, peak }, words)),
  };
}

/** The account limits a component takes from, in a run. */
export interface SharedLimits {
  readonly accountId: string;
  /** The account's name in the run: "the default account", or the group's. */
  readonly accountName: string;
  readonly limits: readonly AccountRunLimit[];
}

/** The run, and the component whose shared limits to show. */
export interface SharedLimitsInput {
  readonly run: RunSoFar;
  readonly componentId: string;
}

/**
 * The gauges of the account limits a component takes from, for its In this
 * run; undefined if it takes from none: it isn't in the run, its type has no
 * account limits, or it has its own (a function with reserved concurrency).
 */
export function sharedLimitsOf(
  { run, componentId }: SharedLimitsInput,
  words: AccountWords,
): SharedLimits | undefined {
  const accountId = accountOf(run.project, componentId);
  const takes = takenBy({ run, componentId });
  const limits = accountInRun({ run, accountId }, words).limits.filter((l) =>
    takes.has(l.id),
  );
  if (limits.length === 0) return undefined;
  return {
    accountId,
    accountName: accountLabel(run.project, accountId),
    limits,
  };
}

/** The IDs of its account's limit peaks whose members include the component. */
function takenBy({ run, componentId }: SharedLimitsInput): Set<string> {
  const accountId = accountOf(run.project, componentId);
  const latest = run.snapshots.at(-1)?.accounts[accountId]?.limits ?? [];
  const types = new Set(
    latest.filter((u) => u.memberIds.includes(componentId)).map((u) => u.type),
  );
  const peaks = peaksOf(run, accountId).filter((p) => types.has(p.owner.type));
  return new Set(peaks.map((p) => p.id));
}

/** The status of every account that has one, by account ID. */
export function accountStatuses(
  run: RunSoFar,
): ReadonlyMap<string, Exclude<AccountStatus, undefined>> {
  const ids = new Set(accountLimitPeaks(run).map((p) => p.owner.accountId));
  const statuses = [...ids].flatMap((id) => {
    const status = statusOfPeaks(refusedByLimit(run, peaksOf(run, id)));
    return status === undefined ? [] : [[id, status] as const];
  });
  return new Map(statuses);
}

/** The account's limit peaks, in `limitPeaks`'s order. */
function peaksOf(run: RunSoFar, accountId: string): AccountLimitPeak[] {
  return accountLimitPeaks(run).filter((p) => p.owner.accountId === accountId);
}

/** Each limit with the requests it refused. */
function refusedByLimit(
  run: RunSoFar,
  peaks: readonly AccountLimitPeak[],
): PeakRefused[] {
  return peaks.map((peak) => ({ peak, refused: refusedIn(run, peak) }));
}

/** A limit and the requests it refused over the run. */
interface PeakRefused {
  readonly peak: AccountLimitPeak;
  readonly refused: number;
}

/** Refused if any limit refused; else waited if any made work wait; else none. */
function statusOfPeaks(peaks: readonly PeakRefused[]): AccountStatus {
  if (peaks.some((p) => p.refused > 0)) return "refused";
  const waited = peaks.some(
    ({ peak }) => peak.whenFull.kind === "wait" && peak.exhausted,
  );
  return waited ? "waited" : undefined;
}

/** Requests the limit refused, summed over the run so far. */
function refusedIn(run: RunSoFar, peak: AccountLimitPeak): number {
  const ref = refOfPeak(peak);
  return run.snapshots.reduce(
    (n, snapshot) => n + (limitUseIn(snapshot, ref)?.refused ?? 0),
    0,
  );
}

function labelOf(peak: AccountLimitPeak, words: AccountWords): string {
  return `${words.typeNameOf(peak.owner.type)} ${peak.name}`;
}

function refusalLine(
  { peak, refused }: PeakRefused,
  words: AccountWords,
): string {
  const noun = refused === 1 ? "request" : "requests";
  return `Refused ${count(refused)} ${noun} at its ${labelOf(peak, words)}`;
}

/** The run, and the limit to show. */
interface LimitOfPeakInput {
  readonly run: RunSoFar;
  readonly peak: AccountLimitPeak;
}

function limitOfPeak(
  { run, peak }: LimitOfPeakInput,
  words: AccountWords,
): AccountRunLimit {
  const share = peak.peakShare;
  const percent = share === undefined ? 0 : Math.floor(100 * share + 1e-9);
  const concurrent = peak.kind === "concurrency";
  const atPeak = concurrent ? membersAtPeak(run, peak) : [];
  return {
    id: peak.id,
    type: peak.owner.type,
    label: labelOf(peak, words),
    peak: peak.peak,
    limit: peak.limit,
    readout: `${count(Math.round(peak.peak))} of ${count(peak.limit)} · ${String(percent)}%`,
    full: peak.limit > 0 && peak.peak >= peak.limit,
    fullWindow: concurrent ? fullWindowOf(run, peak) : undefined,
    atThePeak: atThePeakOf(atPeak, words),
    atPeak,
  };
}

/** "From 31 s to 44 s": the first second the limit ran out to the end of the last. */
function fullWindowOf(
  run: RunSoFar,
  peak: AccountLimitPeak,
): string | undefined {
  const ref = refOfPeak(peak);
  const out = run.snapshots.flatMap((s, i) => (exhaustedIn(s, ref) ? [i] : []));
  const first = out[0];
  const last = out.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const { fromMs, toMs } = spanOf({ snapshots: run.snapshots, first, last });
  return `All in use from ${seconds(fromMs)} s to ${seconds(toMs)} s.`;
}

/**
 * The members' slots at the end of the first second that ended with the
 * account at its peak, largest first. A member's slots are its requests in
 * progress, so they add up to the account's. The peak is the most held at
 * once, which a second need not end at; then there's no such second, and none.
 */
function membersAtPeak(run: RunSoFar, peak: AccountLimitPeak): MemberAtPeak[] {
  const ref = refOfPeak(peak);
  const second = run.snapshots.find(
    (s) => limitUseIn(s, ref)?.current === peak.peak,
  );
  if (second === undefined) return [];
  const owner = { accountId: peak.owner.accountId, type: peak.owner.type };
  return membersOf({ run, owner })
    .map(({ componentId }) => ({
      componentId,
      inProgress: second.components[componentId]?.inProgress ?? 0,
    }))
    .filter((m) => m.inProgress > 0)
    .sort((a, b) => b.inProgress - a.inProgress);
}

function atThePeakOf(
  members: readonly MemberAtPeak[],
  { nameOf }: AccountWords,
): string | undefined {
  if (members.length === 0) return undefined;
  const parts = members.map(
    (m) => `${nameOf(m.componentId)} ${count(m.inProgress)}`,
  );
  return `At the peak: ${parts.join(", ")}.`;
}
