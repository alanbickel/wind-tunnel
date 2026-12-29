import type { EdgeSettings } from "../model/edge-settings";
import type { AccountQuotas, StepAction, StepSettings } from "../model/project";
import type { ValidationIssue } from "../model/validation-issue";
import type { AuthorizerDeclaration } from "./authorizer-declaration";
import type {
  CacheSettings,
  CacheTtlRange,
  StepCacheSettings,
} from "./cache-settings";
import type { ComponentBehavior, RequestSettings } from "./component-behavior";
import type {
  AccountState,
  BuildContext,
  OverReservation,
} from "./component-definition";
import type { RejectionReasons } from "./error-kind";
import type { SdkRetryDefaults } from "./sdk-retry-defaults";

/**
 * A registered definition with its config type hidden, so definitions with
 * different config types can live in one registry. Configs go in as
 * `unknown` and are parsed by the definition's schema before use.
 */
export interface ComponentType {
  readonly type: string;
  readonly displayName: string;
  readonly actions: readonly StepAction[];
  readonly deliversAsync: boolean;
  /** Every reason the type may reject with, and its kind; see `ComponentDefinition`. */
  readonly rejectionReasons: RejectionReasons;
  readonly defaultConfig: unknown;
  /** The settings of a new edge from a component of this type. */
  readonly edgeDefaults: EdgeSettings;
  /** How its SDK client's retries differ from standard; see `ComponentDefinition`. */
  readonly sdkRetryDefaults: SdkRetryDefaults | undefined;
  /** Problems with `config`, with paths relative to the config. */
  checkConfig(config: unknown): ValidationIssue[];
  /**
   * Problems with a step's request `settings` for `action`, as the step
   * stores them, with paths relative to the settings. An action that takes
   * none accepts only none, or `{}`.
   */
  checkSettings(
    action: StepAction,
    settings: StepSettings | undefined,
  ): ValidationIssue[];
  /**
   * A step's request settings for `action`, with the defaults filled in,
   * as `arrive` gets them; `{}` for an action that takes none. Throws if
   * they're invalid, so check them with `checkSettings` first.
   */
  parseSettings(
    action: StepAction,
    settings: StepSettings | undefined,
  ): RequestSettings;
  /**
   * True if the type declares `caches`, so a step may name one of its
   * components as the owner of the cache that guards it (ADR-0028).
   */
  readonly declaresCaches: boolean;
  /** The TTL its `caches` allow; undefined for a type that declares none. */
  readonly cacheTtlRange: CacheTtlRange | undefined;
  /**
   * What the type declares as an authorizer, or `undefined` if it can't be
   * one (ADR-0029 decision 1.3); see `ComponentDefinition`.
   */
  readonly authorizer: AuthorizerDeclaration | undefined;
  /**
   * Problems with a guarded call's cache settings, as the step stores
   * them, with paths relative to the settings. A type that declares no
   * caches accepts only none, or `{}`.
   */
  checkCacheSettings(settings: StepCacheSettings): ValidationIssue[];
  /**
   * A guarded call's cache settings with the defaults filled in. Throws if
   * they're invalid, or if the type declares no caches, so check them
   * with `checkCacheSettings` first.
   */
  parseCacheSettings(settings: StepCacheSettings): CacheSettings;
  /**
   * True if the type declares account limits (`accountLimits`), so an
   * account group may hold quotas for it.
   */
  readonly declaresAccountLimits: boolean;
  /**
   * Problems with an account group's quotas for this type, as the group
   * stores them, with paths relative to the quotas. A type that declares
   * no account limits accepts only `{}`.
   */
  checkQuotas(quotas: AccountQuotas): ValidationIssue[];
  /**
   * The quotas with the defaults filled in; `{}` for a type that declares
   * no account limits. Throws if they're invalid, so check them with
   * `checkQuotas` first.
   */
  parseQuotas(quotas: AccountQuotas): AccountQuotas;
  /**
   * The state one account's components of this type share, built from the
   * account's quotas (as the group stores them) and its components'
   * configs (as they're stored): both are parsed first, with the defaults
   * filled in. `undefined` for a type that declares no account limits.
   * Throws if either is invalid, so check them first.
   */
  buildAccountState(
    quotas: AccountQuotas,
    configs: readonly unknown[],
  ): AccountState | undefined;
  /**
   * What an account's components of this type have reserved of its limits,
   * if that's more than they may (same inputs as `buildAccountState`).
   * `undefined` when it's within the limit, for a type whose components
   * can't reserve, or when a config is invalid: that's reported where
   * configs are checked, and a run issue mustn't throw on it.
   */
  findOverReservation(
    quotas: AccountQuotas,
    configs: readonly unknown[],
  ): OverReservation | undefined;
  /**
   * Whether a component with this config (as stored) takes from its
   * account's shared limits. True for a type that declares none to leave
   * out, and for a config that's invalid (checked where configs are).
   */
  takesFromAccount(config: unknown): boolean;
  /**
   * Parses `config` (applying schema defaults) and builds the behavior.
   * Throws if the config is invalid, so check it when the project loads.
   */
  build<T>(config: unknown, context: BuildContext): ComponentBehavior<T>;
}

/** The component types the engine can simulate, looked up by `type`. */
export interface ComponentRegistry {
  /** The type registered as `type`, or `undefined` if there isn't one. */
  get(type: string): ComponentType | undefined;
  /** All registered types, in registration order. */
  list(): ComponentType[];
}
