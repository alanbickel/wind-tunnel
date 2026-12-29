import { z } from "zod";
import type { AccountQuotas, StepAction } from "../model/project";
import type { ValidationIssue } from "../model/validation-issue";
import { issuesFromZod } from "../model/zod-issues";
import {
  cacheSettingsSchema,
  cacheTtlRange,
  type CacheDeclaration,
} from "./cache-settings";
import type { RequestSettings } from "./component-behavior";
import type {
  AccountLimits,
  AccountStateInput,
  ComponentDefinition,
  RequestSettingsSchemas,
} from "./component-definition";
import type { ComponentRegistry, ComponentType } from "./component-registry";

/** What an action that takes no request settings accepts: none at all. */
const NO_SETTINGS: z.ZodType<RequestSettings> = z.strictObject({});

/** What a type that declares no account limits accepts as quotas: none at all. */
const NO_QUOTAS: z.ZodType<AccountQuotas> = z.strictObject({});

/** What a type that declares no caches accepts as cache settings: none at all. */
const NO_CACHE_SETTINGS = z.strictObject({});

/**
 * A `ComponentRegistry` kept in a `Map`. Factories such as
 * `createAwsComponentRegistry` build one with `register`; everything else
 * sees only the read-only `ComponentRegistry`.
 */
export class ComponentRegistryMap implements ComponentRegistry {
  private readonly byType = new Map<string, ComponentType>();

  /** Adds a definition. Each `type` can be registered once. */
  register<Config>(definition: ComponentDefinition<Config>): this {
    this.refuseDuplicateRegisteredType(definition.type);
    const schema = definition.configSchema;
    const settingsFor = settingsSchemaFor(definition.requestSettings ?? {});
    this.byType.set(definition.type, {
      type: definition.type,
      displayName: definition.displayName,
      actions: definition.actions,
      deliversAsync: definition.deliversAsync,
      rejectionReasons: definition.rejectionReasons,
      defaultConfig: definition.defaultConfig,
      edgeDefaults: definition.edgeDefaults,
      sdkRetryDefaults: definition.sdkRetryDefaults,
      authorizer: definition.authorizer,
      checkConfig: (config) => issuesOf(schema.safeParse(config)),
      checkSettings: (action, settings) =>
        issuesOf(settingsFor(action).safeParse(settings ?? {})),
      parseSettings: (action, settings) =>
        settingsFor(action).parse(settings ?? {}),
      ...cacheMembers(definition.caches),
      ...quotaMembers(definition.accountLimits, schema),
      build(config, context) {
        return definition.build(schema.parse(config), context);
      },
    });
    return this;
  }

  /** Throws if `type` is already registered. */
  private refuseDuplicateRegisteredType(type: string): void {
    if (!this.byType.has(type)) return;
    throw new Error(`Component type "${type}" is already registered`);
  }

  get(type: string): ComponentType | undefined {
    return this.byType.get(type);
  }

  list(): ComponentType[] {
    return [...this.byType.values()];
  }
}

/** Each action's schema, or `NO_SETTINGS` for an action that takes none. */
function settingsSchemaFor(
  schemas: RequestSettingsSchemas,
): (action: StepAction) => z.ZodType<RequestSettings> {
  return (action) => schemas[action] ?? NO_SETTINGS;
}

/** The cache members of a type's `ComponentType`. */
type CacheMembers = Pick<
  ComponentType,
  | "declaresCaches"
  | "cacheTtlRange"
  | "checkCacheSettings"
  | "parseCacheSettings"
>;

/**
 * How a type checks and parses a guarded call's cache settings: with the
 * schema its `caches` give, or `NO_CACHE_SETTINGS` if it declares none.
 */
function cacheMembers(caches: CacheDeclaration | undefined): CacheMembers {
  const schema = caches ? cacheSettingsSchema(caches) : undefined;
  return {
    declaresCaches: schema !== undefined,
    cacheTtlRange: caches && cacheTtlRange(caches),
    checkCacheSettings: (settings) =>
      issuesOf((schema ?? NO_CACHE_SETTINGS).safeParse(settings)),
    parseCacheSettings: (settings) => {
      if (schema === undefined) throw new Error("The type holds no caches");
      return schema.parse(settings);
    },
  };
}

/** The quota members of a type's `ComponentType`. */
type QuotaMembers = Pick<
  ComponentType,
  | "declaresAccountLimits"
  | "checkQuotas"
  | "parseQuotas"
  | "buildAccountState"
  | "findOverReservation"
  | "takesFromAccount"
>;

/**
 * How a type checks and parses quotas, and builds its account's shared
 * state: with its schemas, or `NO_QUOTAS` and no state if it declares no
 * account limits.
 */
function quotaMembers<Config>(
  accountLimits: AccountLimits<Config> | undefined,
  configSchema: z.ZodType<Config>,
): QuotaMembers {
  const schema = accountLimits?.quotaSchema ?? NO_QUOTAS;
  const parsedInput = (
    quotas: AccountQuotas,
    configs: readonly unknown[],
  ): AccountStateInput<Config> => ({
    quotas: schema.parse(quotas),
    configs: configs.map((config) => configSchema.parse(config)),
  });
  return {
    declaresAccountLimits: accountLimits !== undefined,
    checkQuotas: (quotas) => issuesOf(schema.safeParse(quotas)),
    parseQuotas: (quotas) => schema.parse(quotas),
    buildAccountState: (quotas, configs) =>
      accountLimits?.build(parsedInput(quotas, configs)),
    findOverReservation: (quotas, configs) =>
      accountLimits?.findOverReservation &&
      schema.safeParse(quotas).success &&
      configs.every((c) => configSchema.safeParse(c).success)
        ? accountLimits.findOverReservation(parsedInput(quotas, configs))
        : undefined,
    takesFromAccount: (config) =>
      takesFromAccount({ accountLimits, configSchema, config }),
  };
}

/** What `takesFromAccount` reads. */
interface TakesFromAccountInput<Config> {
  readonly accountLimits: AccountLimits<Config> | undefined;
  readonly configSchema: z.ZodType<Config>;
  readonly config: unknown;
}

/** Whether the config takes from the account's shared limits; true if it's invalid. */
function takesFromAccount<Config>({
  accountLimits,
  configSchema,
  config,
}: TakesFromAccountInput<Config>): boolean {
  const parsed = configSchema.safeParse(config);
  return (
    !parsed.success || (accountLimits?.takesFromAccount?.(parsed.data) ?? true)
  );
}

/** A parse's issues; none if it passed. */
function issuesOf(result: z.ZodSafeParseResult<unknown>): ValidationIssue[] {
  return result.success ? [] : issuesFromZod(result.error);
}
