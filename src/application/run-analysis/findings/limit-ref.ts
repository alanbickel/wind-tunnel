import { limitExhausted } from "../../../domain/metrics/limit-exhausted";
import {
  handleKind,
  lookup,
  type KindHandlers,
} from "../../../domain/shared/kind-handlers";
import type { WhenFull } from "../../../domain/components/component-behavior";
import { accountLabel, type LimitPeak } from "../limit-peaks";
import type { RunSoFar } from "../run-so-far";
import { account, count, say, type Message } from "./message";
import type { Vocabulary } from "./vocabulary";
import type {
  LimitUse,
  MetricsSnapshot,
} from "../../../domain/metrics/metrics-snapshot";

/** One limit of one component, by name. */
export interface ComponentLimitRef {
  readonly componentId: string;
  readonly name: string;
}

/**
 * One limit an account's components of one type share, by name (ADR-0027
 * decision 6.1): Lambda's `concurrency` in one account.
 */
export interface AccountLimitRef {
  readonly accountId: string;
  /** The component type whose components share the limit. */
  readonly type: string;
  readonly name: string;
}

/** A limit of a component, or of an account and a type. */
export type LimitRef = ComponentLimitRef | AccountLimitRef;

/** Whether the limit is an account's. */
export function isAccountRef(ref: LimitRef): ref is AccountLimitRef {
  return "accountId" in ref;
}

/** The limit's use in the snapshot, or undefined if it doesn't report it. */
export function limitUseIn(
  snapshot: MetricsSnapshot | undefined,
  ref: LimitRef,
): LimitUse | undefined {
  if (snapshot === undefined) return undefined;
  if (!isAccountRef(ref)) {
    return snapshot.components[ref.componentId]?.limits.find(
      (l) => l.name === ref.name,
    );
  }
  return snapshot.accounts[ref.accountId]?.limits.find(
    (l) => l.type === ref.type && l.name === ref.name,
  );
}

/** The reference to the limit a peak is of. */
export function refOfPeak({ owner, name }: LimitPeak): LimitRef {
  if (owner.kind === "component")
    return { componentId: owner.componentId, name };
  return { accountId: owner.accountId, type: owner.type, name };
}

/** Whether two references name the same limit. */
export function sameLimit(a: LimitRef, b: LimitRef): boolean {
  if (isAccountRef(a) || isAccountRef(b)) {
    return (
      isAccountRef(a) &&
      isAccountRef(b) &&
      a.accountId === b.accountId &&
      a.type === b.type &&
      a.name === b.name
    );
  }
  return a.componentId === b.componentId && a.name === b.name;
}

/** Whether the limit ran out in the snapshot, by `limitExhausted`'s rule. */
export function exhaustedIn(
  snapshot: MetricsSnapshot | undefined,
  ref: LimitRef,
): boolean {
  const use = limitUseIn(snapshot, ref);
  return use !== undefined && limitExhausted(use);
}

/** A limit's kind and size, to quote an amount of it. */
export type LimitSize = Pick<LimitUse, "kind" | "limit">;

/** What a limit's numbers count, after the limit: slots need no word. */
const UNITS: Readonly<Record<LimitUse["kind"], string>> = {
  concurrency: "",
  rate: " tokens drawn",
};

/** "13 of 90", or "7,497 of 7,500 tokens drawn" for a rate limit. */
export function amountOf(limit: LimitSize, amount: number): Message {
  return say`${count(amount)} of ${count(limit.limit)}${lookup(UNITS, limit.kind)}`;
}

/** One limit of one component, as the latest snapshot reports it. */
export interface ComponentLimit {
  readonly componentId: string;
  readonly use: LimitUse;
}

/**
 * Every limit of a component the latest snapshot reports, by component in
 * project order. The declarations never change during a run, so the latest
 * is enough.
 */
export function componentLimits(run: RunSoFar): ComponentLimit[] {
  const last = run.snapshots.at(-1);
  return run.project.architecture.components.flatMap(({ id }) =>
    (last?.components[id]?.limits ?? []).map((use) => ({
      componentId: id,
      use,
    })),
  );
}

/** One limit, a component's or an account's, as the latest snapshot reports it. */
export interface ReportedLimit {
  readonly ref: LimitRef;
  readonly use: LimitUse;
}

/**
 * Every limit the latest snapshot reports: the components' in project order,
 * then each account's shared limits. Each is listed once.
 */
export function reportedLimits(run: RunSoFar): ReportedLimit[] {
  const last = run.snapshots.at(-1);
  const components = componentLimits(run).map(({ componentId, use }) => ({
    ref: { componentId, name: use.name },
    use,
  }));
  const accounts = Object.entries(last?.accounts ?? {}).flatMap(
    ([accountId, { limits }]) =>
      limits.map((use) => ({
        ref: { accountId, type: use.type, name: use.name },
        use,
      })),
  );
  return [...components, ...accounts];
}

/**
 * Names an account's limit in evidence: "the default account's lambda
 * concurrency", or the group's name for a group. The type is as the
 * component definition names it (`lambda`); a sentence uses the display
 * name (`accountLimitMessage`).
 */
export function accountLimitLabel(
  project: RunSoFar["project"],
  { accountId, type, name }: AccountLimitRef,
): string {
  return `${accountLabel(project, accountId)}'s ${type} ${name}`;
}

/**
 * An account's limit as a statement carries it: the reference, and the name
 * the account has in the run's project, so a phrase can word it and link it.
 */
export interface AccountLimitName extends AccountLimitRef {
  readonly accountName: string;
}

/** The statement's copy of an account's limit. */
export function accountLimitName(
  project: RunSoFar["project"],
  ref: AccountLimitRef,
): AccountLimitName {
  return { ...ref, accountName: accountLabel(project, ref.accountId) };
}

/**
 * "prod's Lambda concurrency", with the account as a part the panel can
 * link, and the type as its display name.
 */
export function accountLimitMessage(
  { accountId, accountName, type, name }: AccountLimitName,
  v: Vocabulary,
): Message {
  return say`${account(accountId, accountName)}'s ${v.typeName(type)} ${name}`;
}

/** Whether waiting work holds nothing: a backlog, not a held limit. */
const HOLDS_NOTHING: KindHandlers<WhenFull, boolean> = {
  refuse: () => false,
  wait: ({ holds }) => holds === undefined,
};

/**
 * Whether the limit makes work wait and holds nothing while it does, as a
 * queue's consumers do: its waiting work is a backlog, and its slots held
 * are messages being delivered.
 */
export function holdsNothing(use: LimitUse): boolean {
  return handleKind(HOLDS_NOTHING, use.whenFull);
}
