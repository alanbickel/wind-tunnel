import type { z } from "zod";
import type { EdgeSettings } from "../model/edge-settings";
import type { AccountQuotas, StepAction } from "../model/project";
import type { RandomSource } from "../random/random-source";
import type {
  ComponentBehavior,
  LimitGauge,
  RequestSettings,
} from "./component-behavior";
import type { AuthorizerDeclaration } from "./authorizer-declaration";
import type { CacheDeclaration } from "./cache-settings";
import type { RejectionReasons } from "./error-kind";
import type { SdkRetryDefaults } from "./sdk-retry-defaults";

/** What a definition gets from the engine when it builds a component. */
export interface BuildContext {
  /** The run's seeded randomness; service times are sampled from it. */
  readonly random: RandomSource;
  /**
   * The state its account shares among the type's components, built by
   * the type's `accountLimits.build`; opaque to the engine (ADR-0027
   * decision 3.1). Absent for a type that declares no account limits.
   */
  readonly accountState?: unknown;
}

/**
 * The request settings each action takes: a strict Zod object schema whose
 * every field has a `.default()`, so parsing `{}` gives all the defaults
 * (ADR-0024). An action left out takes none.
 */
export type RequestSettingsSchemas = Readonly<
  Partial<Record<StepAction, z.ZodType<RequestSettings>>>
>;

/**
 * What a type's account shares among its components there: the state
 * they take from, which only the type looks inside, and the views of its
 * limits that report it.
 */
export interface AccountState {
  /** Passed to each member's `build` as `BuildContext.accountState`. */
  readonly state: unknown;
  /** Live views of the shared limits, unique by `name` within the state. */
  readonly limits: readonly LimitGauge[];
}

/** What a builder of an account's shared state is given. */
export interface AccountStateInput<Config> {
  /** The account's quotas for the type, parsed: every default filled in. */
  readonly quotas: AccountQuotas;
  /** The configs of the account's components of the type, in project order. */
  readonly configs: readonly Config[];
}

/**
 * The limits of a type that belong to the account and Region, shared by
 * the type's components in one account (ADR-0027 decision 2).
 */
export interface AccountLimits<Config> {
  /**
   * The account's quotas for the type: a strict Zod object schema whose
   * every field has a `.default()`, so parsing `{}` gives AWS's defaults,
   * which the implicit account always has. An account group stores only
   * the fields it changes.
   */
  readonly quotaSchema: z.ZodType<AccountQuotas>;
  /**
   * Builds the state one account's components of the type share, once per
   * run (ADR-0027 decision 2.1). Fresh state on every call, so two
   * accounts never share any. The members' behaviors take from it and
   * still only return effects (ADR-0006).
   */
  build(input: AccountStateInput<Config>): AccountState;
  /**
   * Whether the account's components have set aside more of a limit than
   * the account may (ADR-0027 decision 5.3); left out by a type whose
   * components can't reserve any. Shown as a run issue, so it stops a run
   * but not a save.
   */
  findOverReservation?(
    input: AccountStateInput<Config>,
  ): OverReservation | undefined;
  /**
   * Whether a component with this config takes from the account's shared
   * limits (true when left out). A type whose components can hold a
   * level of their own returns false for those: they aren't members of
   * the shared limits, so a run doesn't count them there.
   */
  takesFromAccount?(config: Config): boolean;
}

/** What an account's components have reserved, and the most they may. */
export interface OverReservation {
  readonly reserved: number;
  readonly allowed: number;
  /** What the type keeps unreserved, which is why `allowed` is what it is. */
  readonly minUnreserved: number;
}

/**
 * Describes one component type, e.g. "lambda": its config and how to build
 * its run-time behavior (MVP design §3.1). Adding a type means writing a
 * definition and registering it; the engine doesn't change (Open/Closed).
 *
 * Every definition's tests must show that `checkComponentContract` finds no
 * violations.
 */
export interface ComponentDefinition<Config> {
  /** Stored in the project document, e.g. "lambda". Never rename it. */
  readonly type: string;
  /** Shown to users, e.g. "AWS Lambda". */
  readonly displayName: string;
  /** Validates `Component.config` (ADR-0005). */
  readonly configSchema: z.ZodType<Config>;
  /** Config for a newly added component. Must pass `configSchema`. */
  readonly defaultConfig: Config;
  /**
   * The settings of a new edge from a component of this type: its latency,
   * timeout, and retry policy (UX design §5). The caller's type decides
   * them, since how long a caller waits is the caller's setting. Must pass
   * `edgeSettingsSchema`.
   */
  readonly edgeDefaults: EdgeSettings;
  /**
   * How its service's AWS SDK client retries, where it differs from the
   * SDKs' standard mode: the attempts and the base delay after a transient
   * error that the AWS SDK standard preset uses on an edge into this type
   * (ADR-0025 decision 3.3). Left out by a type whose clients use the
   * standard values. The contract checks it's in range.
   */
  readonly sdkRetryDefaults?: SdkRetryDefaults;
  /** Step actions this type accepts, e.g. `["read", "write"]`. */
  readonly actions: readonly StepAction[];
  /**
   * The settings a step may give each of `actions`, for a request whose
   * cost or time depends on the call rather than the component: a
   * DynamoDB read's item size, an S3 object's size (ADR-0024). Left out by
   * a type whose actions take none. `arrive` gets them parsed.
   */
  readonly requestSettings?: RequestSettingsSchemas;
  /**
   * Whether its components hold caches that may guard a call, and the TTL
   * a guarded call's cache takes: its bounds and its AWS default (ADR-0028
   * decisions 1.2 and 3.1). The engine supplies the hit ratio. Left out by
   * a type that holds no caches; a step may name only a component of a
   * type that declares them as its cache's owner.
   */
  readonly caches?: CacheDeclaration;
  /**
   * Whether its components can be an authorizer, the action an authorizer
   * step names on them, and how the engine runs that step (ADR-0029
   * decision 1.3). Left out by a type that can't be one.
   */
  readonly authorizer?: AuthorizerDeclaration;
  /**
   * The type's account-level limits, if it has any: only then may an
   * account group hold quotas for it. Left out by a type whose limits are
   * all its components' own (ADR-0027 decision 2.2).
   */
  readonly accountLimits?: AccountLimits<Config>;
  /**
   * True for queue-like types that run the `async` step of the requests they
   * accept, using `dispatched` effects. Only these may be the target of a
   * step that has `async` work.
   */
  readonly deliversAsync: boolean;
  /**
   * Every `reason` this type's behavior may put on a `rejected` effect,
   * each with its error kind, e.g. `{ "too-many-connections": "transient" }`;
   * empty if it never rejects. The set is closed: the contract fails a
   * rejection whose reason isn't a key. It includes the reasons the type's
   * limits declare in `whenFull`, and any that no limit explains, such as a
   * failed validation. Never `timeout`, which the engine reserves
   * (ADR-0016). The engine never retries a `non-retryable` one (ADR-0025).
   */
  readonly rejectionReasons: RejectionReasons;
  /** Builds fresh run-time state. Called once per component per run. */
  build<T>(config: Config, context: BuildContext): ComponentBehavior<T>;
}
