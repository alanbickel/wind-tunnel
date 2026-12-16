import type { Failure } from "./simulation-events";

/**
 * What a call that succeeded answered (ADR-0029 decision 2.1). Only an
 * authorizer step can answer `denied`: every other call allows.
 */
export type Answer = "allowed" | "denied";

/** The call did its work, and answered. A deny is a success whose answer is no. */
export interface CallSucceeded {
  readonly succeeded: true;
  readonly answer: Answer;
}

/** The call failed, after any retries. */
export interface CallFailed {
  readonly succeeded: false;
  readonly failure: Failure;
}

/** How a call ended: allowed, denied, or failed. */
export type CallOutcome = CallSucceeded | CallFailed;

/** Called once with a call's final outcome. */
export type OnSettled = (outcome: CallOutcome) => void;

export const ALLOWED: CallSucceeded = { succeeded: true, answer: "allowed" };

/** The call's failure, or undefined if it succeeded, whatever it answered. */
export function failureOf(outcome: CallOutcome): Failure | undefined {
  return outcome.succeeded ? undefined : outcome.failure;
}
