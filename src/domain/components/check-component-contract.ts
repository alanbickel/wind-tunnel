import { TIMEOUT_REASON } from "../engine/simulation-events";
import { edgeSettingsSchema } from "../model/edge-settings";
import { sdkRetryDefaultsSchema } from "./sdk-retry-defaults";
import type { AccountQuotas, StepAction } from "../model/project";
import { checkAccountSharing } from "./contract-sharing-checks";
import type { ComponentDefinition } from "./component-definition";
import { ERROR_KINDS, type RejectionReasons } from "./error-kind";
import {
  createContractHarness,
  emptyStats,
  MAX_VIOLATIONS,
  type ContractHarnessInput,
  type ContractRequestSettings,
  type ContractScenario,
  type ContractStats,
} from "./contract-harness";

export type { ContractStats } from "./contract-harness";

export interface ContractInput<Config> {
  /** Config to test with; defaults to the definition's `defaultConfig`. */
  readonly config?: Config;
  readonly seed?: number;
  /** Requests sent, in two bursts separated by a quiet period. */
  readonly requests?: number;
  /** Average gap between arrivals within a burst. Small means overload. */
  readonly meanGapMs?: number;
  /** Quiet time between the bursts, e.g. long enough for instances to go cold. */
  readonly quietMs?: number;
  /** Longest extra time a started request is held, standing in for nested calls. */
  readonly maxHoldMs?: number;
  /** Share of async deliveries that fail and must be redelivered. */
  readonly dispatchFailureRate?: number;
  /**
   * Request settings to send besides the defaults, by action, so a type
   * whose requests cost more than the defaults do is checked at those
   * costs. Each arrival sends its action's defaults or one of these.
   */
  readonly requestSettings?: ContractRequestSettings;
  /**
   * The account's quotas, as a group stores them, for a type that declares
   * `accountLimits`; the defaults if left out. The single-member run takes
   * them for its account, so a small concurrency quota throttles it.
   */
  readonly accountQuotas?: AccountQuotas;
  /**
   * The quotas of the two-member sharing check, if they should differ from
   * `accountQuotas`. The check needs quotas that one member can fill: a
   * type whose defaults are out of reach of its own limits passes small
   * ones here, and keeps the single-member run's scenario.
   */
  readonly sharingQuotas?: AccountQuotas;
}

export interface ContractReport {
  /** Broken rules, in the order they were found. Empty means the definition passed. */
  readonly violations: string[];
  readonly stats: ContractStats;
}

/**
 * The shared contract every component definition must pass (MVP design §3.1,
 * Liskov Substitution). It drives a component built from `definition`
 * through a random but seeded scenario, plays the engine's part, and checks
 * the rules in `ComponentBehavior`:
 *
 * - every arrival gets exactly one outcome: started, queued, or rejected;
 * - a request is started at most once, and only after arriving or queueing;
 * - every queued request is eventually started;
 * - service times are finite and not negative;
 * - async work is dispatched only by `deliversAsync` types, only after the
 *   request finished, never twice at once, and is eventually delivered;
 * - `inProgress` and `queueDepth` always match what the effects imply, so
 *   both are zero once all work drains;
 * - type-specific `gauges` and `counters` are finite, and counters never
 *   decrease;
 * - `limits` keep their rules (see `checkLimits`): the same limits and
 *   declarations on every read, a held limit that refuses, concurrency use
 *   within the limit, and rate limits taking no more than their burst and
 *   rate allow;
 * - each action's `requestSettings` schema is for an action the type
 *   accepts, parses `{}` (every field has a default), and rejects a key it
 *   doesn't know (ADR-0024); the input's `requestSettings`, sent besides
 *   the defaults, parse with it;
 * - `accountLimits.quotaSchema`, if set, parses `{}` and rejects a key it
 *   doesn't know (ADR-0027 decision 2.1);
 * - the two-member sharing check, for `accountLimits` (see
 *   `checkAccountSharing`, ADR-0027 decision 3.3): the type's limits are
 *   the account's, so what one member takes another can't, and their
 *   reasons are used only while they're full;
 * - `sdkRetryDefaults`, if set, has 1 to 10 attempts and a transient base
 *   delay of at least 0 ms (ADR-0025 decision 3.3);
 * - `rejectionReasons` doesn't list `timeout` and gives each reason an
 *   error kind (ADR-0025); every refusing limit's
 *   reason is on it, and so is every rejection's; a rejection whose reason
 *   a limit declares comes while one such limit is full (see
 *   `checkRejection`, ADR-0016);
 * - the same seed produces exactly the same effects.
 *
 * Each definition's test asserts that `violations` is empty.
 */
export function checkComponentContract<Config>(
  definition: ComponentDefinition<Config>,
  input: ContractInput<Config> = {},
): ContractReport {
  const problems = [
    ...checkDefinition(definition),
    ...checkSentSettings(definition, input.requestSettings ?? {}),
  ];
  if (problems.length > 0) return { violations: problems, stats: emptyStats() };
  return runContract(definition, input);
}

/** The single-member scenario, twice, then the sharing check if they passed. */
function runContract<Config>(
  definition: ComponentDefinition<Config>,
  input: ContractInput<Config>,
): ContractReport {
  const config = input.config ?? definition.defaultConfig;
  const accountQuotas = input.accountQuotas ?? {};
  const harnessInput: ContractHarnessInput<Config> = {
    definition,
    config,
    scenario: contractScenario(input),
    accountQuotas,
  };
  const first = createContractHarness(harnessInput).run();
  const second = createContractHarness(harnessInput).run();
  // The sharing check drives members the single-member run has found sound.
  const sharing = (): string[] =>
    checkAccountSharing({
      definition,
      config,
      quotas: input.sharingQuotas ?? accountQuotas,
    });
  const violations =
    first.violations.length > 0
      ? first.violations
      : [...checkDeterminism(first.log, second.log), ...sharing()];
  return {
    violations: violations.slice(0, MAX_VIOLATIONS),
    stats: first.stats,
  };
}

/** Problems with the definition itself, found before running anything. */
function checkDefinition<Config>(
  definition: ComponentDefinition<Config>,
): string[] {
  const problems: string[] = [];
  if (!definition.configSchema.safeParse(definition.defaultConfig).success) {
    problems.push("defaultConfig doesn't pass configSchema.");
  }
  if (!edgeSettingsSchema.safeParse(definition.edgeDefaults).success) {
    problems.push("edgeDefaults doesn't pass edgeSettingsSchema.");
  }
  if (!sdkRetryDefaultsInRange(definition)) {
    problems.push("sdkRetryDefaults doesn't pass sdkRetryDefaultsSchema.");
  }
  if (definition.actions.length === 0) {
    problems.push("The definition accepts no actions.");
  }
  return [
    ...problems,
    ...checkRejectionReasons(definition.rejectionReasons),
    ...checkRequestSettings(definition),
    ...checkCaches(definition),
    ...checkQuotaSchema(definition),
  ];
}

/** A key no quota schema takes, to show a schema is strict. */
const UNKNOWN_QUOTA = "notAQuota";

/**
 * Problems with the definition's account quota schema, if it has one: it
 * gives a default for every field, which the implicit account uses, and
 * is strict (ADR-0027 decision 2.1).
 */
function checkQuotaSchema<Config>(
  definition: ComponentDefinition<Config>,
): string[] {
  const schema = definition.accountLimits?.quotaSchema;
  if (schema === undefined) return [];
  const problems: string[] = [];
  if (!schema.safeParse({}).success) {
    problems.push(
      "accountLimits.quotaSchema doesn't parse {}: every field needs a default.",
    );
  }
  if (schema.safeParse({ [UNKNOWN_QUOTA]: 0 }).success) {
    problems.push(
      "accountLimits.quotaSchema accepts a key it doesn't know: make it strict.",
    );
  }
  return problems;
}

/** True if the type leaves `sdkRetryDefaults` out, or sets them in range. */
function sdkRetryDefaultsInRange<Config>(
  definition: ComponentDefinition<Config>,
): boolean {
  const defaults = definition.sdkRetryDefaults;
  return (
    defaults === undefined || sdkRetryDefaultsSchema.safeParse(defaults).success
  );
}

/**
 * Problems with the reasons themselves: `timeout` isn't one, and each has
 * an error kind (ADR-0016, ADR-0025).
 */
function checkRejectionReasons(reasons: RejectionReasons): string[] {
  const problems = Object.entries(reasons)
    .filter(([, kind]) => !ERROR_KINDS.includes(kind))
    .map(
      ([reason, kind]) =>
        `rejectionReasons gives "${reason}" the kind "${kind}", which isn't an error kind.`,
    );
  if (!Object.hasOwn(reasons, TIMEOUT_REASON)) return problems;
  return [
    `rejectionReasons lists "${TIMEOUT_REASON}", which the engine reserves for callers that stop waiting.`,
    ...problems,
  ];
}

/** A key no request settings schema takes, to show a schema is strict. */
const UNKNOWN_SETTING = "notARequestSetting";

/**
 * Problems with the definition's request settings schemas: each is for an
 * action the type accepts, gives a default for every field, and is strict.
 */
function checkRequestSettings<Config>(
  definition: ComponentDefinition<Config>,
): string[] {
  const schemas = Object.entries(definition.requestSettings ?? {});
  return schemas.flatMap(([action, schema]) => {
    const problems: string[] = [];
    const name = `requestSettings.${action}`;
    if (!definition.actions.some((accepted) => accepted === action)) {
      problems.push(`${name} is for an action the type doesn't accept.`);
    }
    if (!schema.safeParse({}).success) {
      problems.push(`${name} doesn't parse {}: every field needs a default.`);
    }
    if (schema.safeParse({ [UNKNOWN_SETTING]: 0 }).success) {
      problems.push(`${name} accepts a key it doesn't know: make it strict.`);
    }
    return problems;
  });
}

/**
 * Problems with the definition's `caches`: the TTL's default fits its own
 * bounds, so a guarded call's cache settings parse `{}`, and the TTL can't
 * be negative (ADR-0028 decision 3.1).
 */
function checkCaches<Config>(
  definition: ComponentDefinition<Config>,
): string[] {
  const ttl = definition.caches?.ttlSeconds;
  if (ttl === undefined) return [];
  const problems: string[] = [];
  // Zod returns a default without checking it, so check it against the bounds.
  if (!ttl.unwrap().safeParse(ttl.parse(undefined)).success) {
    problems.push("caches.ttlSeconds's default is outside its own bounds.");
  }
  if (ttl.safeParse(-1).success) {
    problems.push("caches.ttlSeconds accepts a negative TTL.");
  }
  return problems;
}

/** The settings the input sends each parse with their action's schema. */
function checkSentSettings<Config>(
  definition: ComponentDefinition<Config>,
  sent: ContractRequestSettings,
): string[] {
  return Object.entries(sent).flatMap(([action, settings]) => {
    // Object.entries widens the keys; they came from a StepAction record.
    const schema = definition.requestSettings?.[action as StepAction];
    return settings
      .filter((setting) => schema?.safeParse(setting).success !== true)
      .map(
        (setting) =>
          `The input's ${action} settings ${JSON.stringify(setting)} don't parse with requestSettings.${action}.`,
      );
  });
}

/** Compares the effect logs of two runs with the same seed. */
function checkDeterminism(first: string[], second: string[]): string[] {
  const index = first.findIndex((line, i) => line !== second[i]);
  if (index === -1 && first.length === second.length) return [];
  const at = index === -1 ? Math.min(first.length, second.length) : index;
  return [
    `Not deterministic: two runs with the same seed differ at effect ${String(at)} ` +
      `("${first[at] ?? "(none)"}" vs "${second[at] ?? "(none)"}").`,
  ];
}

/** `ContractInput` with every default filled in. */
function contractScenario<Config>(
  input: ContractInput<Config>,
): ContractScenario {
  // Complexity 7, one `??` per default; there's nothing else to branch on.
  return {
    seed: input.seed ?? 1,
    arrivals: {
      requests: input.requests ?? 400,
      meanGapMs: input.meanGapMs ?? 1,
      quietMs: input.quietMs ?? 60 * 60 * 1000,
    },
    maxHoldMs: input.maxHoldMs ?? 20,
    dispatchFailureRate: input.dispatchFailureRate ?? 0.2,
    requestSettings: input.requestSettings ?? {},
  };
}
