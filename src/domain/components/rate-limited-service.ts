import type { z } from "zod";
import type { RateLimit } from "../behaviors/rate-limit";
import { SampledServiceTime } from "../behaviors/sampled-service-time";
import { TokenBucket, type TokenBucketInput } from "../behaviors/token-bucket";
import type { EdgeSettings } from "../model/edge-settings";
import type { AccountQuotas, StepAction } from "../model/project";
import type { Distribution } from "../random/distribution";
import type { RandomSource } from "../random/random-source";
import type {
  ComponentBehavior,
  RefuseWhenFull,
  RequestSettings,
} from "./component-behavior";
import type {
  AccountLimits,
  BuildContext,
  ComponentDefinition,
} from "./component-definition";
import type { AuthorizerDeclaration } from "./authorizer-declaration";
import type { CacheDeclaration } from "./cache-settings";
import type { ErrorKind } from "./error-kind";
import type { SdkRetryDefaults } from "./sdk-retry-defaults";
import {
  RateLimitedServiceBehavior,
  type RateLimitedAction,
  type RateLimitedServiceBehaviorDependencies,
  type RequestCost,
} from "./rate-limited-service-behavior";
import {
  isRateLimitedAccountBuckets,
  rateLimitedAccountLimits,
  type RateLimitedAccountLimitsSpec,
} from "./rate-limited-account-limits";

/** A config field that holds a distribution, such as `latency`. */
export type DistributionKey<Config> = {
  [K in keyof Config]: Config[K] extends Distribution ? K : never;
}[keyof Config];

/** A limit's bucket size from the config. The type decides its burst. */
export type BucketOf<Config> = (config: Config) => TokenBucketInput;

/** What one action draws on, by name: a limit, and a config field's time. */
export interface RateLimitedActionSpec<Config, Limit extends string> {
  /**
   * The limit it takes its cost from, the component's or the account's;
   * two actions may name the same one.
   */
  readonly limit: Limit;
  /**
   * Tokens a request takes, from its step's request settings (the spec's
   * `requestSettings` for the action, parsed); 1 if left out. The limit's
   * burst must hold the largest cost it returns.
   */
  readonly cost?: RequestCost;
  /** The setting its service time comes from; two actions may share one. */
  readonly serviceTime: DistributionKey<Config>;
}

/**
 * A rate-limited request/response type as configuration: its settings, its
 * limits (its components' own, its account's, or both), and what each
 * action draws on. `rateLimitedServiceDefinition` turns it into a
 * definition.
 */
export interface RateLimitedServiceSpec<
  Config,
  Limit extends string = never,
  Action extends StepAction = StepAction,
  AccountLimit extends string = never,
  Quotas extends AccountQuotas = AccountQuotas,
> {
  readonly type: string;
  readonly displayName: string;
  readonly configSchema: z.ZodType<Config>;
  readonly defaultConfig: Config;
  readonly edgeDefaults: EdgeSettings;
  /** As `ComponentDefinition`'s: how its SDK client's retries differ from standard. */
  readonly sdkRetryDefaults?: SdkRetryDefaults;
  /** As `ComponentDefinition`'s: the caches its components hold (ADR-0028). */
  readonly caches?: CacheDeclaration;
  /** As `ComponentDefinition`'s: what it declares as an authorizer (ADR-0029). */
  readonly authorizer?: AuthorizerDeclaration;
  /** How every limit refuses once empty: the type's one rejection reason. */
  readonly refusal: RefuseWhenFull;
  /** The error kind of `refusal`'s reason (ADR-0025). */
  readonly refusalKind: ErrorKind;
  /**
   * Each component limit's bucket, by the name the component reports it
   * under, in the order reported. Left out by a type whose limits are all
   * the account's.
   */
  readonly limits?: Readonly<Record<Limit, BucketOf<Config>>>;
  /**
   * The limits the type's components in one account share, which the
   * account reports (ADR-0027 decision 2). Left out by a type with none.
   */
  readonly accountLimits?: RateLimitedAccountLimitsSpec<Quotas, AccountLimit>;
  /** Each accepted action and what it draws on, in the order listed. */
  readonly actions: Readonly<
    Record<Action, RateLimitedActionSpec<Config, NoInfer<Limit | AccountLimit>>>
  >;
  /**
   * The request settings each action takes, as `ComponentDefinition`'s
   * (ADR-0024); an action's `cost` reads them. Left out by a type whose
   * actions take none.
   */
  readonly requestSettings?: Readonly<
    Partial<Record<Action, z.ZodType<RequestSettings>>>
  >;
}

/**
 * A definition for a rate-limited request/response service: each request
 * takes its action's cost in tokens from its limit's bucket, is refused when
 * the bucket holds less, and is otherwise served for a sampled time.
 * Nothing queues, and it never delivers async work. A limit is either the
 * component's own or its account's, shared by the type's components in one
 * account; the account reports its limits, so a component reports only its
 * own. DynamoDB, API Gateway, and S3 are built on it.
 */
export function rateLimitedServiceDefinition<
  Config,
  Limit extends string = never,
  Action extends StepAction = StepAction,
  AccountLimit extends string = never,
  Quotas extends AccountQuotas = AccountQuotas,
>(
  spec: RateLimitedServiceSpec<Config, Limit, Action, AccountLimit, Quotas>,
): ComponentDefinition<Config> {
  return {
    ...copyComponentTypeDeclarations(spec),
    actions: Object.keys(spec.actions) as Action[],
    deliversAsync: false,
    rejectionReasons: { [spec.refusal.reason]: spec.refusalKind },
    accountLimits: definitionAccountLimits(spec),
    build<T>(config: Config, context: BuildContext): ComponentBehavior<T> {
      const shared = accountBucketsOf(spec, context.accountState);
      return new RateLimitedServiceBehavior<T>(
        dependenciesOf({ spec, config, random: context.random, shared }),
      );
    },
  };
}

/** The definition's `accountLimits` from the spec's; none if it declares none. */
function definitionAccountLimits<
  Config,
  Limit extends string,
  Action extends StepAction,
  AccountLimit extends string,
  Quotas extends AccountQuotas,
>(
  spec: RateLimitedServiceSpec<Config, Limit, Action, AccountLimit, Quotas>,
): AccountLimits<Config> | undefined {
  const { accountLimits, refusal } = spec;
  if (accountLimits === undefined) return undefined;
  return rateLimitedAccountLimits({ spec: accountLimits, refusal });
}

/**
 * What a component type declares about itself regardless of how its limits
 * work: its identity, its config and its defaults, its request settings, its
 * caches, and its authorizer. A spec gives each one in the form the
 * definition takes.
 *
 * `Pick` takes each field's value type from `ComponentDefinition` (for
 * example `configSchema: z.ZodType<Config>`), so the names below are keys,
 * not untyped values, and the types can't drift from the definition's.
 */
type ComponentTypeDeclarations<Config> = Pick<
  ComponentDefinition<Config>,
  | "type"
  | "displayName"
  | "configSchema"
  | "defaultConfig"
  | "edgeDefaults"
  | "requestSettings"
  | "sdkRetryDefaults"
  | "caches"
  | "authorizer"
>;

/**
 * Copies the spec's `ComponentTypeDeclarations` into a new object for the
 * definition. A spec holds more than the definition takes (`actions` as a
 * map of limits, `refusal`, `limits`, `accountLimits`), so spreading the
 * spec would leak those fields onto the definition. This copies only the
 * declarations.
 */
function copyComponentTypeDeclarations<Config>(
  spec: ComponentTypeDeclarations<Config>,
): ComponentTypeDeclarations<Config> {
  const { type, displayName, configSchema, defaultConfig, edgeDefaults } = spec;
  const { requestSettings, sdkRetryDefaults, caches, authorizer } = spec;
  return {
    ...{ type, displayName, configSchema, defaultConfig, edgeDefaults },
    ...{ requestSettings, sdkRetryDefaults, caches, authorizer },
  };
}

/** The type's account buckets from the state it was built with; none for a type without account limits. */
function accountBucketsOf(
  spec: AccountLimitsOf,
  accountState: unknown,
): Readonly<Record<string, RateLimit>> {
  if (spec.accountLimits === undefined) return {};
  if (!isRateLimitedAccountBuckets(accountState)) {
    throw new Error(
      `${spec.displayName} needs its account's shared state to build`,
    );
  }
  return accountState.buckets;
}

/** The part of a spec `accountBucketsOf` reads. */
interface AccountLimitsOf {
  readonly displayName: string;
  readonly accountLimits?: unknown;
}

interface DependenciesOfInput<
  Config,
  Limit extends string,
  Action extends StepAction,
  AccountLimit extends string,
  Quotas extends AccountQuotas,
> {
  readonly spec: RateLimitedServiceSpec<
    Config,
    Limit,
    Action,
    AccountLimit,
    Quotas
  >;
  readonly config: Config;
  readonly random: RandomSource;
  /** The account's buckets, by limit name, which the component takes from but doesn't report. */
  readonly shared: Readonly<Record<string, RateLimit>>;
}

/**
 * One bucket per component limit, reported as the component's, and each
 * action wired to its bucket (its own or the account's) and time.
 */
function dependenciesOf<
  Config,
  Limit extends string,
  Action extends StepAction,
  AccountLimit extends string,
  Quotas extends AccountQuotas,
>(
  input: DependenciesOfInput<Config, Limit, Action, AccountLimit, Quotas>,
): RateLimitedServiceBehaviorDependencies {
  const { spec, config, shared } = input;
  const own = mapValues(
    spec.limits ?? ({} as Record<Limit, BucketOf<Config>>),
    (bucketOf): RateLimit => new TokenBucket(bucketOf(config)),
  );
  const limits = Object.entries<RateLimit>(own).map(([name, source]) => ({
    name,
    source,
  }));
  // The spec's types tie each action's limit to one of these names, and
  // the account's state holds a bucket for each of its account limits.
  const buckets = { ...shared, ...own } as Record<
    Limit | AccountLimit,
    RateLimit
  >;
  return {
    actions: actionsOf(input, buckets),
    limits,
    whenFull: spec.refusal,
  };
}

/** One token, whatever the request: the cost of an action that names none. */
const ONE_TOKEN: RequestCost = () => 1;

/**
 * Each action with its limit's bucket, its cost, and a time sampled from
 * its setting.
 */
function actionsOf<
  Config,
  Limit extends string,
  Action extends StepAction,
  AccountLimit extends string,
  Quotas extends AccountQuotas,
>(
  {
    spec,
    config,
    random,
  }: DependenciesOfInput<Config, Limit, Action, AccountLimit, Quotas>,
  buckets: Readonly<Record<Limit | AccountLimit, RateLimit>>,
): Record<Action, RateLimitedAction> {
  // Separate SampledServiceTimes on one setting draw the same sequence as a
  // shared one would: the only state they hold is the run's random source.
  return mapValues(spec.actions, ({ limit, cost, serviceTime }) => ({
    limit: buckets[limit],
    cost: cost ?? ONE_TOKEN,
    serviceTime: new SampledServiceTime(
      config[serviceTime] as Distribution,
      random,
    ),
  }));
}

/** `record` with each value replaced by `map(value)`, keys in order. */
function mapValues<Key extends string, Value, Mapped>(
  record: Readonly<Record<Key, Value>>,
  map: (value: Value) => Mapped,
): Record<Key, Mapped> {
  const entries = Object.entries<Value>(record);
  return Object.fromEntries(
    entries.map(([key, value]) => [key, map(value)]),
  ) as Record<Key, Mapped>;
}
