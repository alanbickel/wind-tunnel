import type { Effect } from "../components/component-behavior";
import { isRetryable, type ErrorKind } from "../components/error-kind";
import type { Step } from "../model/project";
import type { RandomSource } from "../random/random-source";
import { handleKind, type KindHandlers } from "../shared/kind-handlers";
import type { ArrivalProcess } from "./arrival-process";
import { backoffMs } from "./backoff";
import { callThroughCache } from "./cached-call";
import {
  ALLOWED,
  failureOf,
  type Answer,
  type CallOutcome,
  type OnSettled,
} from "./call-outcome";
import type { EventQueue } from "./event-queue";
import type {
  Attempt,
  AttemptAnswer,
  AttemptFailure,
  Call,
  RuntimeComponent,
  UserRequest,
  Visit,
} from "./runtime-records";
import type { ScheduledWork } from "./scheduled-work";
import {
  AUTHORIZER_FAILED_REASON,
  DENIED_REASON,
  TIMEOUT_REASON,
  type ComponentEventBase,
  type Failure,
  type SimulationEvent,
  type SimulationResult,
} from "./simulation-events";
import type { TickSampler } from "./tick-sampler";
import type { Topology } from "./topology";

/**
 * More events than this at one simulated instant means the run is stuck in a
 * loop that never advances time, e.g. a queue redelivering instantly to a
 * consumer that rejects instantly over a zero-latency edge.
 */
export const MAX_EVENTS_AT_ONE_INSTANT = 1_000_000;

interface CallInput {
  readonly step: Step;
  /** The calling component, or undefined for the user. */
  readonly fromId: string | undefined;
  readonly request: UserRequest;
  readonly onSettled: OnSettled;
}

export interface SimulationDependencies {
  readonly events: EventQueue<ScheduledWork>;
  readonly topology: Topology;
  readonly arrivals: ArrivalProcess;
  readonly ticks: TickSampler;
  /** Draws the jitter in retry backoff. */
  readonly retryRandom: RandomSource;
  readonly observe: (event: SimulationEvent) => void;
  /** The simulated time the run stops at. */
  readonly untilMs: number;
}

/**
 * One run's discrete-event loop (MVP design §4): pops events in time order
 * and carries each call through its attempts and visits. `createSimulation`
 * builds it.
 */
export class Simulation {
  private readonly events: EventQueue<ScheduledWork>;
  private readonly topology: Topology;
  private readonly arrivals: ArrivalProcess;
  private readonly retryRandom: RandomSource;
  private readonly observe: (event: SimulationEvent) => void;
  private readonly untilMs: number;
  private readonly ticks: TickSampler;
  private nowMs = 0;
  private nextRequestId = 0;

  constructor(dependencies: SimulationDependencies) {
    this.events = dependencies.events;
    this.topology = dependencies.topology;
    this.arrivals = dependencies.arrivals;
    this.retryRandom = dependencies.retryRandom;
    this.observe = dependencies.observe;
    this.untilMs = dependencies.untilMs;
    this.ticks = dependencies.ticks;
  }

  run(): SimulationResult {
    this.scheduleNextUser();
    let processed = 0;
    let instantMs = 0;
    let atThisInstant = 0;
    for (
      let next = this.events.peek();
      next !== undefined && next.timeMs <= this.untilMs;
      next = this.events.peek()
    ) {
      this.events.pop();
      this.ticks.ticksBefore(next.timeMs);
      atThisInstant = next.timeMs === instantMs ? atThisInstant + 1 : 1;
      instantMs = next.timeMs;
      if (atThisInstant > MAX_EVENTS_AT_ONE_INSTANT) throwStuck(next.timeMs);
      this.nowMs = next.timeMs;
      handleKind(this.eventHandlers, next.payload);
      processed++;
    }
    this.ticks.finalTick();
    return { eventsProcessed: processed };
  }

  /** What each kind of scheduled work does when its time comes. */
  private readonly eventHandlers: KindHandlers<ScheduledWork, void> = {
    "user-due": () => {
      this.startUserRequest();
      this.scheduleNextUser();
    },
    "attempt-reaches-target": ({ attempt }) => {
      this.arrive(attempt);
    },
    "visit-service-done": ({ visit }) => {
      this.continueVisit(visit);
    },
    "attempt-answered": ({ attempt, answer }) => {
      this.respond(attempt, answer);
    },
    "attempt-timed-out": ({ attempt }) => {
      this.timeOut(attempt);
    },
    "call-retry-due": ({ call }) => {
      this.sendAttempt(call);
    },
    "visit-nothing-to-deliver": ({ visit }) => {
      this.dispatchFinished(visit, undefined);
    },
  };

  /**
   * What each effect a component returns turns into (ADR-0006). An effect's
   * request is always a visit at the component that returned it.
   */
  private readonly effectHandlers: KindHandlers<Effect<Visit>, void> = {
    started: ({ request: visit, serviceMs }) => {
      this.observe({
        kind: "component-started",
        ...this.eventBase(visit),
        serviceMs,
      });
      this.events.schedule(this.nowMs + serviceMs, {
        kind: "visit-service-done",
        visit,
      });
    },
    queued: ({ request: visit }) => {
      this.observe({ kind: "component-queued", ...this.eventBase(visit) });
    },
    rejected: ({ request: visit, reason }) => {
      this.observe({
        kind: "component-rejected",
        ...this.eventBase(visit),
        reason,
      });
      const { target } = visit.attempt.call;
      this.respondLater(visit, {
        succeeded: false,
        failure: { componentId: target.id, reason },
        kind: rejectionKind(target, reason),
      });
    },
    dispatched: ({ request: visit }) => {
      this.observe({ kind: "component-dispatched", ...this.eventBase(visit) });
      this.dispatch(visit);
    },
    denied: ({ request: visit }) => {
      throwUnlessAuthorizer(visit);
      visit.answer = "denied";
    },
  };

  private scheduleNextUser(): void {
    const timeMs = this.arrivals.next(this.nowMs);
    if (timeMs === undefined) return;
    this.events.schedule(timeMs, { kind: "user-due" });
  }

  private startUserRequest(): void {
    const workflowId = this.arrivals.pickWorkflow();
    const workflow = this.topology.workflow(workflowId);
    const request: UserRequest = {
      id: this.nextRequestId++,
      workflowId,
      startMs: this.nowMs,
    };
    this.observe({
      kind: "workflow-started",
      timeMs: this.nowMs,
      requestId: request.id,
      workflowId,
    });
    this.call({
      step: workflow.root,
      fromId: undefined,
      request,
      onSettled: (outcome) => {
        this.finishUserRequest(request, failureOf(outcome));
      },
    });
  }

  private finishUserRequest(
    request: UserRequest,
    failure: Failure | undefined,
  ): void {
    this.observe({
      kind: "workflow-finished",
      timeMs: this.nowMs,
      requestId: request.id,
      workflowId: request.workflowId,
      latencyMs: this.nowMs - request.startMs,
      ...(failure === undefined ? {} : { failure }),
    });
  }

  /**
   * Calls `step`, through its cache if it's a guarded call whose cache
   * looks up: a hit makes no call (ADR-0028). An authorizer step its caller
   * checks itself succeeds at once: no arrival, no edge, no event (ADR-0029
   * decision 3). Its key fetch isn't modeled, so the check adds no latency
   * and never fails (APIGW-8).
   */
  private call(input: CallInput): void {
    if (this.topology.checkedByCaller(input.step)) {
      input.onSettled(ALLOWED);
      return;
    }
    const cached = this.topology.cacheFor(input.step);
    if (cached === undefined) {
      this.makeCall(input);
      return;
    }
    callThroughCache(
      { cached, request: input.request, onSettled: input.onSettled },
      {
        nowMs: () => this.nowMs,
        observe: this.observe,
        makeCall: (settled) => {
          this.makeCall({ ...input, onSettled: settled });
        },
      },
    );
  }

  /**
   * Calls `step` along the edge from `fromId`, as its retry policy allows.
   * Retries go through `sendAttempt`, so they don't look the cache up again.
   */
  private makeCall({ step, fromId, request, onSettled }: CallInput): void {
    const target = this.topology.component(step.componentId);
    const edge = this.topology.edgeFor(fromId, step.componentId);
    const settings = this.topology.settingsFor(step);
    this.sendAttempt({
      step,
      settings,
      target,
      edge,
      request,
      attempts: 0,
      onSettled,
    });
  }

  private sendAttempt(call: Call): void {
    call.attempts++;
    const attempt: Attempt = { call, number: call.attempts, settled: false };
    const { edge } = call;
    this.events.schedule(this.nowMs + (edge?.latencyMs ?? 0), {
      kind: "attempt-reaches-target",
      attempt,
    });
    if (edge === undefined) return;
    this.events.schedule(this.nowMs + edge.timeoutMs, {
      kind: "attempt-timed-out",
      attempt,
    });
  }

  private arrive(attempt: Attempt): void {
    const { target, step, request } = attempt.call;
    const visit: Visit = {
      attempt,
      arrivedMs: this.nowMs,
      nextCall: 0,
      answer: "allowed",
    };
    this.observe({
      kind: "component-arrived",
      timeMs: this.nowMs,
      requestId: request.id,
      componentId: target.id,
      action: step.action,
    });
    const effects = target.behavior.arrive({
      request: visit,
      action: step.action,
      settings: attempt.call.settings,
      nowMs: this.nowMs,
    });
    this.apply(target, effects);
  }

  /**
   * Turns a component's effects into events. Called right after every call
   * into a component, so it also tracks peaks for the metrics.
   */
  private apply(component: RuntimeComponent, effects: Effect<Visit>[]): void {
    this.ticks.trackPeaks(component, this.nowMs);
    for (const effect of effects) handleKind(this.effectHandlers, effect);
  }

  /** The fields every event about `visit` shares. */
  private eventBase(visit: Visit): ComponentEventBase {
    const { request, target } = visit.attempt.call;
    return {
      timeMs: this.nowMs,
      requestId: request.id,
      componentId: target.id,
    };
  }

  /** The visit's own service time is done, or a nested call succeeded: make the next call. */
  private continueVisit(visit: Visit): void {
    const { step, target, request } = visit.attempt.call;
    const child = step.calls?.[visit.nextCall];
    if (child === undefined) {
      this.completeVisit(visit, { succeeded: true, answer: visit.answer });
      return;
    }
    visit.nextCall++;
    this.call({
      step: child,
      fromId: target.id,
      request,
      onSettled: (outcome) => {
        this.childSettled(
          visit,
          stoppedBy({ child, callerId: target.id, outcome }),
        );
      },
    });
  }

  /** A nested call is done: carry on with the next, or fail the visit. */
  private childSettled(visit: Visit, stop: AttemptFailure | undefined): void {
    if (stop !== undefined) {
      this.completeVisit(visit, stop);
      return;
    }
    this.continueVisit(visit);
  }

  /** Frees the visit's resources and sends its answer back to the caller. */
  private completeVisit(visit: Visit, answer: AttemptAnswer): void {
    const { target } = visit.attempt.call;
    this.observe({
      kind: "component-finished",
      ...this.eventBase(visit),
      latencyMs: this.nowMs - visit.arrivedMs,
      ...(answer.succeeded ? {} : { failure: answer.failure }),
    });
    this.respondLater(visit, answer);
    this.apply(
      target,
      target.behavior.finish({ request: visit, nowMs: this.nowMs }),
    );
  }

  /** Sends the answer back along the edge, which takes its latency again. */
  private respondLater(visit: Visit, answer: AttemptAnswer): void {
    const { attempt } = visit;
    this.events.schedule(this.nowMs + (attempt.call.edge?.latencyMs ?? 0), {
      kind: "attempt-answered",
      attempt,
      answer,
    });
  }

  /**
   * The answer reaches the caller. A deny is a success, so its edge doesn't
   * retry it (ADR-0029 decision 2.1; APIGW-9).
   */
  private respond(attempt: Attempt, answer: AttemptAnswer): void {
    // A caller that timed out has stopped waiting; the late answer is lost.
    if (attempt.settled) return;
    if (!answer.succeeded) {
      this.failAttempt(attempt, answer);
      return;
    }
    attempt.settled = true;
    attempt.call.onSettled(answer);
  }

  /**
   * The caller stops waiting, unless the attempt was already answered. A
   * timeout is transient, as the SDKs class a socket timeout (ADR-0025
   * decision 1.3).
   */
  private timeOut(attempt: Attempt): void {
    if (attempt.settled) return;
    const componentId = attempt.call.target.id;
    this.failAttempt(attempt, {
      succeeded: false,
      failure: { componentId, reason: TIMEOUT_REASON },
      kind: "transient",
    });
  }

  /**
   * Retries if the failure's kind is retryable and the edge's policy
   * allows; otherwise the call fails, with the failure's cause unchanged.
   */
  private failAttempt(
    attempt: Attempt,
    { failure, kind }: AttemptFailure,
  ): void {
    attempt.settled = true;
    const { call } = attempt;
    const retryAtMs = this.retryAtMs(call, kind);
    if (call.edge !== undefined) {
      this.observe({
        kind: "edge-attempt-failed",
        timeMs: this.nowMs,
        requestId: call.request.id,
        edgeId: call.edge.id,
        attempt: attempt.number,
        failure,
        ...(retryAtMs === undefined ? {} : { retryAtMs }),
      });
    }
    if (retryAtMs === undefined) {
      call.onSettled({ succeeded: false, failure });
      return;
    }
    this.events.schedule(retryAtMs, { kind: "call-retry-due", call });
  }

  /**
   * When to try `call` again after a failure of `kind`, or undefined if
   * it has no attempts left or the failure isn't retryable (ADR-0025
   * decision 2.1).
   */
  private retryAtMs(call: Call, kind: ErrorKind): number | undefined {
    const policy = call.edge?.retry;
    if (policy === undefined || call.attempts >= policy.maxAttempts) {
      return undefined;
    }
    if (!isRetryable(kind)) return undefined;
    const failedAttempts = call.attempts;
    const random = this.retryRandom;
    return this.nowMs + backoffMs({ policy, kind, failedAttempts, random });
  }

  /** Starts the `async` step of a message a queue-like component delivers. */
  private dispatch(visit: Visit): void {
    const { step, target: queue, request } = visit.attempt.call;
    if (step.async === undefined) {
      // Nothing to run. Report success from a fresh event rather than
      // recursively, so a long backlog can't overflow the stack.
      this.events.schedule(this.nowMs, {
        kind: "visit-nothing-to-deliver",
        visit,
      });
      return;
    }
    this.call({
      step: step.async,
      fromId: queue.id,
      request,
      onSettled: (outcome) => {
        this.dispatchFinished(visit, failureOf(outcome));
      },
    });
  }

  /** A delivery ended, with the failure that ended it, if any. */
  private dispatchFinished(visit: Visit, failure: Failure | undefined): void {
    const { target: queue, request } = visit.attempt.call;
    this.observe({
      kind: "component-async-finished",
      ...this.eventBase(visit),
      latencyMs: this.nowMs - request.startMs,
      ...(failure === undefined ? {} : { failure }),
    });
    this.apply(
      queue,
      queue.behavior.dispatchFinished?.({
        request: visit,
        succeeded: failure === undefined,
        nowMs: this.nowMs,
      }) ?? [],
    );
  }
}

/**
 * The error kind its type gives `reason`. Throws on a reason the type
 * doesn't list, which the component contract rules out.
 */
function rejectionKind(component: RuntimeComponent, reason: string): ErrorKind {
  const reasons = component.rejectionReasons;
  const kind = Object.hasOwn(reasons, reason) ? reasons[reason] : undefined;
  if (kind === undefined) {
    throw new Error(
      `Component "${component.id}" rejected as "${reason}", which its type's rejectionReasons doesn't list`,
    );
  }
  return kind;
}

/**
 * Throws unless the visit is an authorizer step's: only an authorizer can
 * deny (ADR-0029 decision 2.5), and no AWS type does yet (APIGW-5). A run
 * check can't rule it out, since it's what a type returns at run time.
 */
function throwUnlessAuthorizer(visit: Visit): void {
  const { step, target } = visit.attempt.call;
  if (step.role === "authorizer") return;
  throw new Error(
    `Component "${target.id}" denied step "${step.id}", which isn't an authorizer step`,
  );
}

interface StoppedByInput {
  /** The step of the nested call that settled. */
  readonly child: Step;
  /** The component that made it. */
  readonly callerId: string;
  readonly outcome: CallOutcome;
}

/** Why an answer stops the calling component, or undefined if it carries on. */
type AnswerStop = (callerId: string) => AttemptFailure | undefined;

/** What each answer of a nested call does to the visit that made it. */
const ANSWER_STOPS: Record<Answer, AnswerStop> = {
  allowed: () => undefined,
  denied: (callerId) => deniedAt(callerId),
};

/**
 * Why a nested call's outcome stops the visit that made it, or undefined if
 * it carries on: a failure, passed up, or a deny, which only an authorizer
 * step answers (ADR-0029 decision 2.2).
 */
function stoppedBy({
  child,
  callerId,
  outcome,
}: StoppedByInput): AttemptFailure | undefined {
  if (outcome.succeeded) return ANSWER_STOPS[outcome.answer](callerId);
  return passedUp(
    failureOfChild({ child, callerId, failure: outcome.failure }),
  );
}

/**
 * The calling component's failure when its authorizer step denies: its own
 * `denied`, non-retryable, as API Gateway answers a deny with a 401 or 403
 * (ADR-0025's addendum of 2026-12-15).
 */
function deniedAt(callerId: string): AttemptFailure {
  return {
    succeeded: false,
    failure: { componentId: callerId, reason: DENIED_REASON },
    kind: "non-retryable",
  };
}

interface ChildFailureInput {
  /** The step of the nested call that failed. */
  readonly child: Step;
  /** The component that made it. */
  readonly callerId: string;
  readonly failure: Failure;
}

/**
 * A nested call's failure as it fails the visit that made it. An authorizer
 * step's failure is the calling component's own: `authorizer-failed`, with
 * the innermost failure as its cause (ADR-0029 decision 2.3; APIGW-5). A
 * nested authorizer's failure is counted by its innermost cause (APIGW-10).
 * Any other failure is unchanged.
 */
function failureOfChild({
  child,
  callerId,
  failure,
}: ChildFailureInput): Failure {
  if (child.role !== "authorizer") return failure;
  return {
    componentId: callerId,
    reason: AUTHORIZER_FAILED_REASON,
    cause: failure.cause ?? failure,
  };
}

/**
 * A failure from further down, as the component it passed through answers
 * its own caller: transient, as API Gateway answers a failed integration
 * with a 502, with its cause unchanged (ADR-0025 decision 1.3).
 */
function passedUp(failure: Failure): AttemptFailure {
  return { succeeded: false, failure, kind: "transient" };
}

function throwStuck(timeMs: number): never {
  throw new Error(
    `Simulation stuck: over ${String(MAX_EVENTS_AT_ONE_INSTANT)} events at t=${String(timeMs)} ms`,
  );
}
