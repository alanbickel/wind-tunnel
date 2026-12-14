import { limitExhausted } from "../../domain/metrics/limit-exhausted";
import { IMPLICIT_ACCOUNT_ID } from "../../domain/model/project";
import type {
  LimitUse,
  MetricsSnapshot,
  RateLimitUse,
} from "../../domain/metrics/metrics-snapshot";
import {
  handleKind,
  type KindHandlers,
} from "../../domain/shared/kind-handlers";
import type { RunSoFar } from "./run-so-far";

/** Who has a limit: one component, or the components of a type sharing an account. */
export type LimitOwner =
  | { readonly kind: "component"; readonly componentId: string }
  | {
      readonly kind: "account";
      readonly accountId: string;
      /** The component type whose components share the limit. */
      readonly type: string;
    };

/** What the implicit account, the one holding the components in no group, is called. */
export const DEFAULT_ACCOUNT_LABEL = "the default account";

/** One of a component's or an account's limits, and the most of it used so far. */
export interface LimitPeak {
  /**
   * The owner's ID and the limit's name, e.g. `orders-db connections`; an
   * account's has its type between them, `prod lambda concurrency`.
   */
  readonly id: string;
  readonly owner: LimitOwner;
  /**
   * What names the owner: a component's name, or an account's: "the default
   * account" for the implicit one, the group's name otherwise.
   */
  readonly ownerLabel: string;
  /** The limit's name, e.g. `connections`. */
  readonly name: string;
  readonly kind: LimitUse["kind"];
  /** Whether the limit refuses work when full, or makes it wait. */
  readonly whenFull: LimitUse["whenFull"];
  /** Slots for a concurrency limit; the bucket's size for a rate limit. */
  readonly limit: number;
  /**
   * The most used at once so far, in the limit's unit: slots held, or
   * tokens drawn out of a full bucket.
   */
  readonly peak: number;
  /** `peak / limit`, from 0 to 1. Undefined for a limit of 0. */
  readonly peakShare: number | undefined;
  /**
   * Whether the limit ran out in any second so far, so a request arriving
   * then waited or was rejected. A bucket can run out short of a
   * `peakShare` of 1; see `limitExhausted`.
   */
  readonly exhausted: boolean;
  /** A rate limit's flow; undefined for a concurrency limit. */
  readonly flow: RateFlow | undefined;
}

/**
 * How fast a rate limit's bucket refills and empties. Taking tokens faster
 * than `ratePerSec` drains the bucket; slower, and it refills.
 */
export interface RateFlow {
  readonly ratePerSec: number;
  /** The busiest second's tokens taken so far. */
  readonly busiestTakenPerSec: number;
}

/** A component's own limit, as `componentLimitPeaks` lists it. */
export interface ComponentLimitPeak extends LimitPeak {
  readonly owner: Extract<LimitOwner, { kind: "component" }>;
}

/** What `limitPeak` needs to find one limit's peak. */
interface LimitPeakContext<Owner extends LimitOwner> {
  readonly id: string;
  readonly owner: Owner;
  readonly ownerLabel: string;
  /** The limit's use in each snapshot that reports it. */
  readonly uses: readonly LimitUse[];
}

/** How to find one owner's limits in a snapshot. */
type LimitsIn = (snapshot: MetricsSnapshot) => readonly LimitUse[];

/**
 * Every component's limits in architecture order, then every account's
 * shared limits in the order the run built them, each with its highest use
 * in any second so far. A limit appears once a snapshot reports it, so the
 * list is empty before the first snapshot.
 */
export function limitPeaks(run: RunSoFar): LimitPeak[] {
  return [...componentLimitPeaks(run), ...accountLimitPeaks(run)];
}

/** Every component's own limits, as `limitPeaks` lists them, without the accounts'. */
export function componentLimitPeaks({
  project,
  snapshots,
}: RunSoFar): ComponentLimitPeak[] {
  const limitsIn =
    (id: string): LimitsIn =>
    (s) =>
      s.components[id]?.limits ?? [];
  const latest = snapshots.at(-1);
  return project.architecture.components.flatMap(({ id, name }) =>
    (latest?.components[id]?.limits ?? []).map((limit) =>
      limitPeak(limit, {
        id: `${id} ${limit.name}`,
        owner: { kind: "component", componentId: id },
        ownerLabel: name,
        uses: usesOf({ snapshots, limitsIn: limitsIn(id), name: limit.name }),
      }),
    ),
  );
}

/** An account's shared limit, as `accountLimitPeaks` lists it. */
export interface AccountLimitPeak extends LimitPeak {
  readonly owner: Extract<LimitOwner, { kind: "account" }>;
}

/** Every account's shared limits, as `limitPeaks` lists them, without the components'. */
export function accountLimitPeaks({
  project,
  snapshots,
}: RunSoFar): AccountLimitPeak[] {
  const latest = snapshots.at(-1);
  return Object.entries(latest?.accounts ?? {}).flatMap(
    ([accountId, { limits }]) =>
      limits.map((limit) => {
        const { type } = limit;
        const limitsIn: LimitsIn = (s) =>
          (s.accounts[accountId]?.limits ?? []).filter((l) => l.type === type);
        const accountName = accountLabel(project, accountId);
        return limitPeak(limit, {
          id: `${accountId} ${type} ${limit.name}`,
          owner: { kind: "account", accountId, type },
          ownerLabel: accountName,
          uses: usesOf({ snapshots, limitsIn, name: limit.name }),
        });
      }),
  );
}

/**
 * Names the limit's owner for a reader: a component's name, or for an
 * account's limit the account and the type that shares it, e.g.
 * `the default account's Lambda`, with the type as `typeNameOf` words it.
 */
export function ownerName(
  { owner, ownerLabel }: LimitPeak,
  typeNameOf: (type: string) => string,
): string {
  if (owner.kind === "component") return ownerLabel;
  return `${ownerLabel}'s ${typeNameOf(owner.type)}`;
}

/** What a table calls the implicit account. */
const DEFAULT_ACCOUNT_TITLE = "Default account";

/**
 * Names a limit for a table row: a component's "orders-db connections", or
 * an account's "prod · Lambda concurrency", the type as `typeNameOf` words
 * it.
 */
export function limitTitle(
  peak: LimitPeak,
  typeNameOf: (type: string) => string,
): string {
  const { owner, ownerLabel, name } = peak;
  if (owner.kind === "component") return `${ownerLabel} ${name}`;
  const account =
    owner.accountId === IMPLICIT_ACCOUNT_ID
      ? DEFAULT_ACCOUNT_TITLE
      : ownerLabel;
  return `${account} · ${typeNameOf(owner.type)} ${name}`;
}

/** The implicit account's label, or the group's name. */
export function accountLabel(
  { architecture }: RunSoFar["project"],
  accountId: string,
): string {
  if (accountId === IMPLICIT_ACCOUNT_ID) return DEFAULT_ACCOUNT_LABEL;
  return (
    architecture.accountGroups.find((g) => g.id === accountId)?.name ??
    accountId
  );
}

function limitPeak<Owner extends LimitOwner>(
  limit: LimitUse,
  context: LimitPeakContext<Owner>,
): LimitPeak & { readonly owner: Owner } {
  const { id, owner, ownerLabel, uses } = context;
  const peak = Math.max(...uses.map((use) => use.peak));
  return {
    id,
    owner,
    ownerLabel,
    name: limit.name,
    kind: limit.kind,
    whenFull: limit.whenFull,
    limit: limit.limit,
    peak,
    peakShare: limit.limit === 0 ? undefined : peak / limit.limit,
    exhausted: uses.some((use) => limitExhausted(use)),
    flow: handleKind(FLOWS, limit)(uses),
  };
}

/** A rate limit's flow, given its use in each snapshot. */
const FLOWS: KindHandlers<
  LimitUse,
  (uses: readonly LimitUse[]) => RateFlow | undefined
> = {
  concurrency: () => () => undefined,
  rate: (limit) => (uses) => rateFlow(limit, uses),
};

/** The busiest second's flow, against the limit's rate. */
function rateFlow(limit: RateLimitUse, uses: readonly LimitUse[]): RateFlow {
  return {
    ratePerSec: limit.ratePerSec,
    busiestTakenPerSec: Math.max(...uses.map((use) => handleKind(TAKEN, use))),
  };
}

/** Tokens taken per second; a concurrency limit takes none. */
const TAKEN: KindHandlers<LimitUse, number> = {
  concurrency: () => 0,
  rate: ({ takenPerSec }) => takenPerSec,
};

/** Where to look for one limit across the snapshots. */
interface UsesOfInput {
  readonly snapshots: readonly MetricsSnapshot[];
  readonly limitsIn: LimitsIn;
  readonly name: string;
}

/** The limit's use in each snapshot that reports it. */
function usesOf({ snapshots, limitsIn, name }: UsesOfInput): LimitUse[] {
  return snapshots.flatMap((snapshot) =>
    limitsIn(snapshot).filter((limit) => limit.name === name),
  );
}
