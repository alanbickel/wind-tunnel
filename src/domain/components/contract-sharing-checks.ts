import { SeededRandom } from "../random/seeded-random";
import { handleKind, type KindHandlers } from "../shared/kind-handlers";
import type { AccountQuotas } from "../model/project";
import type {
  ComponentBehavior,
  Effect,
  LimitGauge,
  RequestSettings,
} from "./component-behavior";
import type { AccountState, ComponentDefinition } from "./component-definition";
import {
  checkLimits,
  checkRejection,
  type LimitReading,
} from "./contract-limit-checks";

/** Arrivals one member may make to fill a shared limit before the check gives up. */
const MAX_ARRIVALS_TO_FILL = 200_000;

/** The first member's requests are 0, 1, ...; the second member's start here. */
const SECOND_MEMBER_REQUEST = 1_000_000;

/** What `checkAccountSharing` is given. */
export interface SharingInput<Config> {
  readonly definition: ComponentDefinition<Config>;
  readonly config: Config;
  /** The account's quotas as a group stores them; `{}` gives the defaults. */
  readonly quotas: AccountQuotas;
}

/**
 * The two-member sharing rules of the contract (ADR-0027 decision 3.3), for
 * a type that declares `accountLimits`. For each limit its builder reports,
 * on a fresh state with two members built from it:
 *
 * - the first member alone arrives until the limit is full: a concurrency
 *   limit holds every request it admits; a rate limit is spent by requests
 *   that finish at once, so the account's concurrency never fills first;
 * - while it does, each limit's refusals keep `checkLimits` and
 *   `checkRejection`'s rules: a reason is used only while a limit that
 *   declares it is full;
 * - then the second member's arrival is held by the limit as the limit
 *   says: refused with its reason, or queued. What one member takes, the
 *   other can't.
 *
 * Empty for a type with no `accountLimits`.
 */
export function checkAccountSharing<Config>(
  input: SharingInput<Config>,
): string[] {
  const { definition, config, quotas } = input;
  const accountLimits = definition.accountLimits;
  if (accountLimits === undefined) return [];
  const shared = (): AccountState =>
    accountLimits.build({
      quotas: accountLimits.quotaSchema.parse(quotas),
      configs: [config, config],
    });
  return shared().limits.flatMap((limit) =>
    checkOneLimit({ ...input, name: limit.name, shared }),
  );
}

/** One shared limit, by name, and how to build a fresh state to check it on. */
interface OneLimitInput<Config> extends SharingInput<Config> {
  readonly name: string;
  readonly shared: () => AccountState;
}

/** The two members built on one state, and the limits that report it. */
interface Members {
  readonly first: ComponentBehavior<number>;
  readonly second: ComponentBehavior<number>;
  readonly limits: readonly LimitGauge[];
  readonly target: LimitGauge;
}

function checkOneLimit<Config>(input: OneLimitInput<Config>): string[] {
  const { definition, config, name } = input;
  const state = input.shared();
  const target = state.limits.find((l) => l.name === name);
  if (target === undefined)
    return [`account limit ${name} vanished on rebuild.`];
  const build = (seed: number) =>
    definition.build<number>(config, {
      random: new SeededRandom(seed),
      accountState: state.state,
    });
  const members: Members = {
    first: build(1),
    second: build(2),
    limits: state.limits,
    target,
  };
  const filled = fillFromFirst(definition, members);
  if (filled.problems.length > 0) return filled.problems;
  return checkSecondIsHeld(definition, members);
}

/** What arriving until the limit is full found. */
interface Filled {
  readonly problems: string[];
}

/** The first member's arrivals: settings for its first action. */
function arrivalFor<Config>(
  definition: ComponentDefinition<Config>,
  request: number,
) {
  const nowMs = 0;
  const action = definition.actions[0];
  if (action === undefined)
    throw new Error("The definition accepts no actions");
  const settings: RequestSettings =
    definition.requestSettings?.[action]?.parse({}) ?? {};
  return { request, action, settings, nowMs };
}

function fillFromFirst<Config>(
  definition: ComponentDefinition<Config>,
  members: Members,
): Filled {
  const { first, limits, target } = members;
  const reasons = Object.keys(definition.rejectionReasons);
  const holds = target.kind === "concurrency";
  let reading: LimitReading | undefined;
  for (let request = 0; request < MAX_ARRIVALS_TO_FILL; request++) {
    const effects = first.arrive(arrivalFor(definition, request));
    const problems = checkRejections(effects, { limits, reading, reasons });
    if (!holds) finishStarted(first, effects);
    const read = checkLimits({
      limits,
      nowMs: 0,
      previous: reading,
      rejectionReasons: reasons,
    });
    reading = read.reading;
    const all = [...problems, ...read.problems];
    if (all.length > 0) return { problems: prefixed(target, all) };
    if (isFull(target)) return { problems: [] };
  }
  return {
    problems: [
      `account limit ${target.name} wasn't full after ${String(MAX_ARRIVALS_TO_FILL)} arrivals at one member: ` +
        `pass quotas the member can fill.`,
    ],
  };
}

/** What `checkRejections` reads. */
interface RejectionContext {
  readonly limits: readonly LimitGauge[];
  readonly reading: LimitReading | undefined;
  readonly reasons: readonly string[];
}

/** Each rejection's reason against the account's limits, as `checkRejection` has it. */
function checkRejections(
  effects: readonly Effect<number>[],
  { limits, reading, reasons }: RejectionContext,
): string[] {
  return effects.flatMap((effect) =>
    effect.kind === "rejected"
      ? checkRejection({
          limits,
          previous: reading,
          reason: effect.reason,
          rejectionReasons: reasons,
        })
      : [],
  );
}

/** Finishes each request an arrival started, at the same instant. */
function finishStarted(
  member: ComponentBehavior<number>,
  effects: readonly Effect<number>[],
): void {
  for (const effect of effects) {
    if (effect.kind === "started") {
      member.finish({ request: effect.request, nowMs: 0 });
    }
  }
}

const FULL: KindHandlers<LimitGauge, boolean> = {
  concurrency: ({ limit, inUse }) => inUse >= limit,
  rate: (gauge) => gauge.tokensLeft(0) < 1,
};

function isFull(limit: LimitGauge): boolean {
  return handleKind(FULL, limit);
}

function prefixed(target: LimitGauge, problems: readonly string[]): string[] {
  return problems.map((p) => `account limit ${target.name}: ${p}`);
}

/** What the full limit does to the second member's arrival, by its `whenFull`. */
const HELD_OUTCOME: KindHandlers<
  LimitGauge["whenFull"],
  (effects: readonly Effect<number>[]) => boolean
> = {
  refuse:
    ({ reason }) =>
    (effects) =>
      effects.some((e) => e.kind === "rejected" && e.reason === reason),
  wait: () => (effects) => effects.some((e) => e.kind === "queued"),
};

function checkSecondIsHeld<Config>(
  definition: ComponentDefinition<Config>,
  { second, target }: Members,
): string[] {
  const effects = second.arrive(arrivalFor(definition, SECOND_MEMBER_REQUEST));
  if (handleKind(HELD_OUTCOME, target.whenFull)(effects)) return [];
  return [
    `account limit ${target.name} isn't shared: it was full from the first member's requests, ` +
      `but the second member's arrival wasn't held by it.`,
  ];
}
