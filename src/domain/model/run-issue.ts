import type { StepAction } from "./project";
import type { IssuePath } from "./validation-issue";

// Run issues (ADR-0019, decision 2): problems in a workflow or a workload
// that stop a run of the workloads they affect, but not a save. Each is a
// value, not a message, so whoever shows it can name what it's about by
// name rather than ID; `application/run-checks/` words them.

/** A step calls a component the architecture doesn't have. */
export interface UnknownComponentIssue {
  readonly kind: "unknown-component";
  /** To the step's `componentId`. */
  readonly path: IssuePath;
  readonly componentId: string;
}

/** A call, or a queue's delivery of async work, with no edge to follow. */
export interface MissingEdgeIssue {
  readonly kind: "missing-edge";
  /** To the step that's called. */
  readonly path: IssuePath;
  readonly fromId: string;
  readonly toId: string;
}

/** A step's component doesn't accept the step's action. */
export interface ActionNotAcceptedIssue {
  readonly kind: "action-not-accepted";
  /** To the step's `action`. */
  readonly path: IssuePath;
  readonly componentId: string;
  readonly action: StepAction;
  /** The actions the component's type accepts. */
  readonly accepted: readonly StepAction[];
}

/** A step that isn't `enqueue` has async work. */
export interface AsyncNotOnEnqueueIssue {
  readonly kind: "async-not-on-enqueue";
  /** To the step's `async`. */
  readonly path: IssuePath;
  readonly action: StepAction;
}

/** A step's component can't deliver async work: it isn't queue-like. */
export interface AsyncNotDeliveredIssue {
  readonly kind: "async-not-delivered";
  /** To the step's `async`. */
  readonly path: IssuePath;
  readonly componentId: string;
}

/**
 * A step's request settings don't fit its component's type and action
 * (ADR-0024): a key the action doesn't take, or a value its schema
 * rejects. One issue per problem.
 */
export interface InvalidRequestSettingsIssue {
  readonly kind: "invalid-request-settings";
  /** To the setting, e.g. `[..., "settings", "itemSizeKb"]`; to `settings` for an unknown key. */
  readonly path: IssuePath;
  /** The part of `path` after `settings`: `["itemSizeKb"]`, or `[]`. */
  readonly settingPath: IssuePath;
  readonly componentId: string;
  readonly action: StepAction;
  /** The problem, as the type's schema words it. */
  readonly message: string;
}

/**
 * A step's cache names an owner that can't hold one: a component the
 * architecture doesn't have, or one whose type declares no caches
 * (ADR-0028 decision 1.3).
 */
export interface CacheOwnerWithoutCachesIssue {
  readonly kind: "cache-owner-without-caches";
  /** To the step's `cache.ownerId`. */
  readonly path: IssuePath;
  readonly ownerId: string;
  /** False when the owner isn't in the architecture. */
  readonly ownerExists: boolean;
}

/**
 * A step that isn't a call has a cache: a workflow's root, or async work.
 * Only a step in a parent's `calls` is a call (ADR-0028 decision 1.1).
 */
export interface CacheOnUncalledStepIssue {
  readonly kind: "cache-on-uncalled-step";
  /** To the step's `cache`. */
  readonly path: IssuePath;
  readonly componentId: string;
  readonly step: UncalledStep;
}

/** A step that isn't a call: a workflow's root, or a queue's async work. */
export type UncalledStep = "root" | "async";

/**
 * A guarded call's cache settings don't fit its owner's type: a key it
 * doesn't take, or a value out of range (ADR-0028 decision 3). One issue
 * per problem.
 */
export interface InvalidCacheSettingsIssue {
  readonly kind: "invalid-cache-settings";
  /** To the setting, e.g. `[..., "cache", "hitRatio"]`; to `cache` for an unknown key. */
  readonly path: IssuePath;
  /** The part of `path` after `cache`: `["hitRatio"]`, or `[]`. */
  readonly settingPath: IssuePath;
  readonly ownerId: string;
  /** The problem, as the schema words it. */
  readonly message: string;
}

/**
 * A step that isn't a call has the authorizer role: a workflow's root, or
 * async work. Only a call can authorize its caller (ADR-0029 decision 5.1).
 */
export interface AuthorizerNotACallIssue {
  readonly kind: "authorizer-not-a-call";
  /** To the step's `role`. */
  readonly path: IssuePath;
  readonly componentId: string;
  readonly step: UncalledStep;
}

/**
 * An authorizer step isn't its calling component's first call, so the
 * caller would do work before the request is authorized (ADR-0029
 * decision 5.2).
 */
export interface AuthorizerNotFirstIssue {
  readonly kind: "authorizer-not-first";
  /** To the step's `role`. */
  readonly path: IssuePath;
  readonly componentId: string;
  readonly callerId: string;
}

/**
 * An authorizer step's component can't authorize it: its type declares no
 * `authorizer`, or the step doesn't name the declared action (ADR-0029
 * decision 5.3).
 */
export interface NotAnAuthorizerIssue {
  readonly kind: "not-an-authorizer";
  /** To the step's `action`. */
  readonly path: IssuePath;
  readonly componentId: string;
  readonly action: StepAction;
  /** The action the type declares for an authorizer step, or `undefined` if it can't be one. */
  readonly authorizerAction: StepAction | undefined;
}

/**
 * An authorizer step whose type is `checkedByCaller` has a cache: it sends
 * no request, so there's nothing to skip (ADR-0029 decision 4.5).
 */
export interface CacheOnCheckedAuthorizerIssue {
  readonly kind: "cache-on-checked-authorizer";
  /** To the step's `cache`. */
  readonly path: IssuePath;
  readonly componentId: string;
}

/** A problem with one of a workflow's steps. */
export type StepIssue =
  | UnknownComponentIssue
  | MissingEdgeIssue
  | ActionNotAcceptedIssue
  | AsyncNotOnEnqueueIssue
  | AsyncNotDeliveredIssue
  | InvalidRequestSettingsIssue
  | CacheOwnerWithoutCachesIssue
  | CacheOnUncalledStepIssue
  | InvalidCacheSettingsIssue
  | AuthorizerNotACallIssue
  | AuthorizerNotFirstIssue
  | NotAnAuthorizerIssue
  | CacheOnCheckedAuthorizerIssue;

/** A workload's mix has no workflows. */
export interface EmptyMixIssue {
  readonly kind: "empty-mix";
  readonly path: IssuePath;
}

/** A mix entry names a workflow the project doesn't have. */
export interface UnknownWorkflowIssue {
  readonly kind: "unknown-workflow";
  readonly path: IssuePath;
  readonly workflowId: string;
}

/** A second mix entry for the same workflow. */
export interface RepeatedWorkflowIssue {
  readonly kind: "repeated-workflow";
  readonly path: IssuePath;
  readonly workflowId: string;
}

/** A mix entry's weight is zero, negative, or not a number. */
export interface WeightNotPositiveIssue {
  readonly kind: "weight-not-positive";
  readonly path: IssuePath;
  readonly workflowId: string;
  readonly weight: number;
}

/** A workload's profile has no points. */
export interface EmptyProfileIssue {
  readonly kind: "empty-profile";
  readonly path: IssuePath;
}

/** A profile point isn't later than the one before it. */
export interface ProfileTimeNotIncreasingIssue {
  readonly kind: "profile-time-not-increasing";
  readonly path: IssuePath;
  readonly atMs: number;
  readonly previousAtMs: number;
}

/** A profile point's rate is negative or not a number. */
export interface NegativeRateIssue {
  readonly kind: "negative-rate";
  readonly path: IssuePath;
  readonly atMs: number;
  readonly requestsPerSec: number;
}

/** A problem with a workload's own mix or profile. */
export type WorkloadIssue =
  | EmptyMixIssue
  | UnknownWorkflowIssue
  | RepeatedWorkflowIssue
  | WeightNotPositiveIssue
  | EmptyProfileIssue
  | ProfileTimeNotIncreasingIssue
  | NegativeRateIssue;

/**
 * An account's components of a type have reserved more of a limit than the
 * account may let them (ADR-0027 decision 5.3): Lambda reservations that
 * leave fewer than 100 concurrency unreserved. It stops a run, but not a
 * save, so the quota and the reservations can be edited in either order.
 */
export interface OverReservedIssue {
  readonly kind: "over-reserved";
  /** To the account group, or to the components for the implicit account. */
  readonly path: IssuePath;
  /** The account group's ID, or `IMPLICIT_ACCOUNT_ID`. */
  readonly accountId: string;
  readonly componentType: string;
  /** What its components reserve in all. */
  readonly reserved: number;
  /** The most they may reserve. */
  readonly allowed: number;
  /** What the account keeps unreserved (100 concurrency for Lambda). */
  readonly minUnreserved: number;
}

/** A problem with an account, shared by every component in it. */
export type AccountIssue = OverReservedIssue;

/** Any problem that stops a run but not a save. */
export type RunIssue = StepIssue | WorkloadIssue | AccountIssue;
