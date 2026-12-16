import type {
  ComponentBehavior,
  LimitGauge,
  RequestSettings,
} from "../components/component-behavior";
import type { ErrorKind, RejectionReasons } from "../components/error-kind";
import type { Edge, Step } from "../model/project";
import type { Answer, CallSucceeded, OnSettled } from "./call-outcome";
import type { ResolvedRetryPolicy } from "./resolve-retry";
import type { Failure } from "./simulation-events";

// The records the engine creates as a run goes. Plain state, no behavior:
// a user request makes calls, a call makes attempts, and an attempt becomes
// a visit at its target component.

/**
 * A component in a run: its behavior, its type's rejection reasons, and its
 * peaks for the metrics ticks.
 */
export interface RuntimeComponent {
  readonly id: string;
  readonly behavior: ComponentBehavior<Visit>;
  /** Its type's reasons, each with the error kind a rejection gets. */
  readonly rejectionReasons: RejectionReasons;
  /** Highest values since the last tick. */
  peakInProgress: number;
  peakQueueDepth: number;
  /** `behavior.limits`, or none, kept here so peaks read it as an account's does. */
  readonly limits: readonly LimitGauge[];
  /**
   * Highest use since the last tick of each of `limits`, by index:
   * slots held, or tokens drawn out of a full bucket.
   */
  readonly limitPeaks: number[];
  /**
   * The account whose limits it shares, if its type declares any. The
   * account's peaks are raised after a call into any member.
   */
  readonly account: RuntimeAccount | undefined;
}

/**
 * One account's shared limits for one type, in a run: the views of the
 * limits its members share (ADR-0027 decision 6.1), and their peaks.
 */
export interface RuntimeAccount {
  readonly accountId: string;
  /** The type whose components share the limits. */
  readonly type: string;
  /**
   * The IDs of the members that take from the limits, in project order: a
   * member with a level of its own (a reserving function) isn't among them.
   */
  readonly memberIds: readonly string[];
  readonly limits: readonly LimitGauge[];
  /** As `RuntimeComponent.limitPeaks`, for `limits`. */
  readonly limitPeaks: number[];
}

/**
 * A failed attempt's answer: its cause, and the error kind its caller's
 * retry policy sees. The kind travels beside the cause, not in it, since a
 * failure from further down keeps its cause but changes its kind at each
 * component it passes through (ADR-0025 decision 1.4).
 */
export interface AttemptFailure {
  readonly succeeded: false;
  readonly failure: Failure;
  readonly kind: ErrorKind;
}

/**
 * An edge in a run: its retries resolved against its target's type when
 * the run was built (ADR-0025 decision 3.3), so the engine reads one shape.
 */
export interface RuntimeEdge extends Omit<Edge, "retry"> {
  readonly retry: ResolvedRetryPolicy;
}

/** One user request: a single run of a workflow. */
export interface UserRequest {
  readonly id: number;
  readonly workflowId: string;
  readonly startMs: number;
}

/**
 * A call from a caller to a step's component: one or more attempts, as the
 * edge's retry policy allows. The user's call to a workflow's root has no
 * edge: no latency, no timeout, and no retries.
 */
export interface Call {
  readonly step: Step;
  /** The step's request settings, parsed, as `arrive` gets them. */
  readonly settings: RequestSettings;
  readonly target: RuntimeComponent;
  readonly edge: RuntimeEdge | undefined;
  readonly request: UserRequest;
  attempts: number;
  /** Called once, when the call succeeds or its last attempt fails. */
  readonly onSettled: OnSettled;
}

export interface Attempt {
  readonly call: Call;
  readonly number: number;
  /** Answered or timed out. A response after that is ignored. */
  settled: boolean;
}

/** One attempt's stay at its target. This is the token components hold. */
export interface Visit {
  readonly attempt: Attempt;
  readonly arrivedMs: number;
  /** Index of the next nested call to make. */
  nextCall: number;
  /**
   * What the visit answers when it completes: `denied` once its type
   * returns a `denied` effect for it, else `allowed`.
   */
  answer: Answer;
}

/** What an attempt answers its caller: a success with its answer, or a failure. */
export type AttemptAnswer = CallSucceeded | AttemptFailure;
