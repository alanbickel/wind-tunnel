// Domain entities (MVP design §3). Plain, readonly data: no behavior, no
// persistence details. The project document (ADR-0004) is mapped to these
// types after it has been parsed; layout and timestamps stay in the document.

/** One cloud service instance in the model, e.g. a Lambda function. */
export interface Component {
  readonly id: string;
  /** Component definition type, e.g. "lambda". */
  readonly type: string;
  readonly name: string;
  /** Type-specific settings, validated by the component definition. */
  readonly config: Readonly<Record<string, unknown>>;
}

/** How the wait between attempts grows; see `backoffMs` in the engine. */
export type BackoffStrategy = "none" | "exponential" | "exponential-jitter";

/**
 * A custom retry policy, with its own values: one base delay for every
 * retryable failure (ADR-0025 decision 2.3). A failure that isn't
 * retryable is never retried.
 */
export interface RetryPolicy {
  /** Total attempts, including the first. 1 means no retries. */
  readonly maxAttempts: number;
  readonly backoff: BackoffStrategy;
  readonly baseDelayMs: number;
}

/** The one retry preset: the AWS SDKs' standard mode (ADR-0025 decision 3). */
export type RetryPresetName = "aws-sdk-standard";

/**
 * Retries as an AWS SDK client in standard mode would, stored by name and
 * resolved against the edge's target when a run is built (`resolveRetry`).
 */
export interface RetryPreset {
  readonly preset: RetryPresetName;
  /** Overrides the target type's attempts, and the SDK's 3. */
  readonly maxAttempts?: number;
}

/** An edge's retries: a custom policy, or the AWS SDK standard preset. */
export type EdgeRetry = RetryPolicy | RetryPreset;

/** A connection that calls travel along, from caller to callee. */
export interface Edge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** One-way network delay. A call pays it twice: there and back. */
  readonly latencyMs: number;
  /** How long the caller waits for each attempt, counted from sending it. */
  readonly timeoutMs: number;
  readonly retry: EdgeRetry;
}

/**
 * One type's account-level quotas in an account group, as the group stores
 * them: only the values that differ from the type's defaults, as a step's
 * request settings are (ADR-0027 decision 4). The type's
 * `accountLimits.quotaSchema` checks them, and fills in the rest.
 */
export type AccountQuotas = Readonly<Record<string, unknown>>;

/**
 * The id of the implicit account, the one the components in no account
 * group are in (ADR-0027 decisions 1.2 and 6.1). No account group's id can
 * equal it: `validateAccountGroups` refuses one, and the commands never
 * make one. The run's snapshots key the account by it.
 */
export const IMPLICIT_ACCOUNT_ID = "implicit-account";

/**
 * An account and Region group: the scope of the account-level limits its
 * components share, by type (ADR-0026, ADR-0027). A component is in at
 * most one. Components in none are in the implicit account, which nothing
 * stores and whose quotas are the types' defaults (ADR-0027 decision 1.2).
 */
export interface AccountGroup {
  /**
   * Unique among the project's groups, visual groups included, from the
   * `IdGenerator` port.
   */
  readonly id: string;
  readonly name: string;
  /** The components in it, in the order they joined. At least one. */
  readonly componentIds: readonly string[];
  /**
   * Its quotas, keyed by component type: only for types that declare
   * account limits and that the group has a component of, each holding
   * only what differs from the type's defaults. `{}` when it sets none.
   */
  readonly quotas: Readonly<Record<string, AccountQuotas>>;
}

export interface Architecture {
  readonly components: readonly Component[];
  readonly edges: readonly Edge[];
  /** In the order they were made. Empty when every component is in the implicit account. */
  readonly accountGroups: readonly AccountGroup[];
}

/**
 * Every action a step can take, in one list, so the type and the project
 * document's schema can't drift apart. Which ones a component takes is its
 * definition's `actions`.
 */
export const STEP_ACTIONS = [
  "invoke",
  "read",
  "write",
  "enqueue",
  "sign-in",
  "refresh",
  "is-authorized",
  "is-authorized-with-token",
  // No type serves it: only an authorizer step names it (ADR-0029 decision 1.4).
  "check-token",
] as const;

export type StepAction = (typeof STEP_ACTIONS)[number];

/**
 * An explicit purpose a step serves for its parent step. Only a step in a
 * parent's `calls` can have one.
 *
 * - `"authorizer"`: the parent's authorizer step, made before the parent's
 *   other `calls` (ADR-0029 decision 1.1).
 */
export type StepRole = "authorizer";

/**
 * A step's request settings as it stores them: only the values set for this
 * step, each differing from the type's default (ADR-0024). The called type
 * checks them, and fills in the rest when a run starts.
 */
export type StepSettings = Readonly<Record<string, unknown>>;

/**
 * The cache that guards a step's call (ADR-0028): the component that owns it,
 * and its settings, each stored only where it differs from the default
 * (decision 3.3). The owner's type supplies the TTL's default; `hitRatio`
 * defaults to 0 for every type.
 */
export interface StepCache {
  readonly ownerId: string;
  readonly ttlSeconds?: number;
  readonly hitRatio?: number;
}

/**
 * One step of a workflow: a call to a component. Nested `calls` are made in
 * order while this step holds its resources (design §3.3).
 */
export interface Step {
  /**
   * Unique within the project; never shown. Identity, not content: the
   * engine ignores it (ADR-0020).
   */
  readonly id: string;
  readonly componentId: string;
  readonly action: StepAction;
  /**
   * The request settings this step sets for its action; absent when it
   * sets none. They belong to the action of the component's type, so a
   * change of either drops them (ADR-0024).
   */
  readonly settings?: StepSettings;
  /**
   * The cache that guards this call; a step with one is a guarded call
   * (ADR-0028). Only a step in a parent's `calls` is a call. Removing the
   * owner, or changing this step's component, drops the guard.
   */
  readonly cache?: StepCache;
  /**
   * Declares an explicit purpose for the step within a workflow; see
   * `StepRole`. Changing this step's component drops it.
   */
  readonly role?: StepRole;
  readonly calls?: readonly Step[];
  /** Only on `enqueue`: work done later, when a consumer takes the message. */
  readonly async?: Step;
}

/** What one user request does, as a call tree. */
export interface Workflow {
  readonly id: string;
  readonly name: string;
  readonly root: Step;
}

export interface MixEntry {
  readonly workflowId: string;
  /** Relative weight; the shares are weight / sum of weights. */
  readonly weight: number;
}

/** Target request rate at a point in time; linear between points. */
export interface ProfilePoint {
  readonly atMs: number;
  readonly requestsPerSec: number;
}

/** Which workflows run, in what mix, at what rate over time (design §3.4). */
export interface Workload {
  readonly id: string;
  readonly name: string;
  readonly durationMs: number;
  readonly seed: number;
  readonly mix: readonly MixEntry[];
  readonly profile: readonly ProfilePoint[];
}

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly architecture: Architecture;
  readonly workflows: readonly Workflow[];
  readonly workloads: readonly Workload[];
}
