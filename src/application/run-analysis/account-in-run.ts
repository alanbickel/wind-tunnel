import { count, seconds } from "./number-format";
import type { ComponentNames } from "./component-names";
import {
  accountLabel,
  accountLimitPeaks,
  type AccountLimitPeak,
} from "./limit-peaks";
import type { RunSoFar } from "./run-so-far";
import {
  exhaustedIn,
  refOfPeak,
  limitUseIn,
} from "./findings/limit-ref";
import {
  accountOf,
  membersOf,
  type AccountMember,
} from "./findings/account-members";
import { spanOf } from "./findings/time-window";
import type { MetricsSnapshot } from "../../domain/metrics/metrics-snapshot";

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
   * For a concurrency limit: each member's peak in progress in the second of
   * the account's peak, largest first: "At the peak: fn-orders 870,
   * fn-authorizer 130." Undefined for a bucket, which has no members' slots.
   */
  readonly atThePeak: string | undefined;
  /** The members' peaks the line quotes, in the order it does. */
  readonly members: readonly AccountMember[];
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

/**
 * What the run did to one account's limits: its status, the limits that
 * refused, and each limit's gauge. Every account that the run reported has
 * one, the default account included.
 */
export function accountInRun(
  run: RunSoFar,
  accountId: string,
  words: AccountWords,
): AccountInRun {
  const refused = refusedByLimit(run, accountLimitPeaks(run), accountId);
  return {
    status: statusOfPeaks(refused),
    refusals: refused
      .filter((r) => r.refused > 0)
      .map(({ peak, refused: n }) => refusalLine(peak, n, words)),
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

/**
 * The gauges of the account limits a component's type shares in its account,
 * for its In this run; undefined if the component isn't in the run or its
 * type has no account limits.
 */
export function sharedLimitsOf(
  run: RunSoFar,
  componentId: string,
  words: AccountWords,
): SharedLimits | undefined {
  const component = run.project.architecture.components.find(
    (c) => c.id === componentId,
  );
  if (component === undefined) return undefined;
  const accountId = accountOf(run.project, componentId);
  const limits = accountInRun(run, accountId, words).limits.filter(
    (l) => l.type === component.type,
  );
  if (limits.length === 0) return undefined;
  return { accountId, accountName: accountLabel(run.project, accountId), limits };
}

/** The status of every account that has one, by account ID. */
export function accountStatuses(
  run: RunSoFar,
): ReadonlyMap<string, Exclude<AccountStatus, undefined>> {
  const peaks = accountLimitPeaks(run);
  const ids = new Set(peaks.map((p) => p.owner.accountId));
  const statuses = [...ids].flatMap((id) => {
    const status = statusOfPeaks(refusedByLimit(run, peaks, id));
    return status === undefined ? [] : [[id, status] as const];
  });
  return new Map(statuses);
}

/** Each of the account's limits with the requests it refused. */
function refusedByLimit(
  run: RunSoFar,
  peaks: readonly AccountLimitPeak[],
  accountId: string,
): PeakRefused[] {
  return peaks
    .filter((p) => p.owner.accountId === accountId)
    .map((peak) => ({ peak, refused: refusedIn(run, peak) }));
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
  peak: AccountLimitPeak,
  refused: number,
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
  const members = concurrent ? membersAtPeak(run, peak) : [];
  return {
    id: peak.id,
    type: peak.owner.type,
    label: labelOf(peak, words),
    peak: peak.peak,
    limit: peak.limit,
    readout: `${count(Math.round(peak.peak))} of ${count(peak.limit)} · ${String(percent)}%`,
    full: peak.limit > 0 && peak.peak >= peak.limit,
    fullWindow: concurrent ? fullWindowOf(run, peak) : undefined,
    atThePeak: atThePeakOf(members, words),
    members,
  };
}

/** "From 31 s to 44 s": the first second the limit ran out to the end of the last. */
function fullWindowOf(
  run: RunSoFar,
  peak: AccountLimitPeak,
): string | undefined {
  const ref = refOfPeak(peak);
  const out = run.snapshots.flatMap((s, i) =>
    exhaustedIn(s, ref) ? [i] : [],
  );
  const first = out[0];
  const last = out.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const { fromMs, toMs } = spanOf({ snapshots: run.snapshots, first, last });
  return `All in use from ${seconds(fromMs)} s to ${seconds(toMs)} s.`;
}

/** The members' parts in the first second the limit was at its peak, largest first. */
function membersAtPeak(
  run: RunSoFar,
  peak: AccountLimitPeak,
): AccountMember[] {
  const ref = refOfPeak(peak);
  const index = run.snapshots.findIndex(
    (s: MetricsSnapshot) => limitUseIn(s, ref)?.peak === peak.peak,
  );
  if (index < 0) return [];
  const owner = { accountId: peak.owner.accountId, type: peak.owner.type };
  return membersOf({ run, owner, seconds: [index] })
    .filter((m) => m.peakInProgress > 0)
    .sort((a, b) => b.peakInProgress - a.peakInProgress);
}

function atThePeakOf(
  members: readonly AccountMember[],
  { nameOf }: AccountWords,
): string | undefined {
  if (members.length === 0) return undefined;
  const parts = members.map(
    (m) => `${nameOf(m.componentId)} ${count(Math.round(m.peakInProgress))}`,
  );
  return `At the peak: ${parts.join(", ")}.`;
}
