import { allWorkflows, workflowTotals } from "../../run-totals";
import type { RunSoFar } from "../../run-so-far";
import {
  adviceFor,
  mergedAdvice,
  reasonAdviceFor,
  type FindingAdvice,
  type FindingsCatalog,
} from "../catalog/type-advice";
import type { Detector } from "../detector";
import type { DetectedFinding, Evidence, TimeWindow } from "../finding";
import { findingKey } from "../finding-key";
import {
  causeWindowOf,
  refusalOf,
  refusalReasons,
  refusedBy,
  windowOf,
} from "./cause-parts";
import {
  FAILED_REQUESTS_PHRASES,
  type AuthorizerBeganStatement,
  type AuthorizerRefusal,
  type FailedByWorkflowStatement,
  type FailedRequestsStatement,
  type WorstSecondStatement,
} from "./failed-requests-phrases";
import {
  authorizerCauseOf,
  isTimeout,
  reasonWithoutCause,
  runCauses,
  type FailureCause,
  type RunCauses,
} from "./failure-causes";
import type { LimitRefusal } from "./limit-refused";
import { recovery } from "./recovery";

export const FAILED_REQUESTS = "failed-requests";

/**
 * One failure finding per cause of failed requests (findings.md §2.1). Its
 * `affected` is that cause's failed requests, so the findings add up to
 * the run's failures. A cause no limit explains, such as a timeout, still
 * gets a finding, without the limit-refused part.
 */
export function failedRequestsDetector(catalog: FindingsCatalog): Detector {
  return {
    id: FAILED_REQUESTS,
    detect: (run) => {
      const causes = runCauses(run);
      const answered = answeredRequests(run);
      return causes.requests.map((cause) =>
        failureFinding(cause, { run, catalog, causes, answered }),
      );
    },
    phrases: FAILED_REQUESTS_PHRASES,
  };
}

/** What every cause's finding reads besides the cause. */
interface FailureContext {
  readonly run: RunSoFar;
  readonly catalog: FindingsCatalog;
  /** Every cause of failed requests and of failed deliveries. */
  readonly causes: RunCauses;
  /** Requests answered so far, succeeded or failed, over every workflow. */
  readonly answered: number;
}

function failureFinding(
  cause: FailureCause,
  context: FailureContext,
): DetectedFinding {
  const { run } = context;
  const { componentId, reason } = cause;
  const refusal = refusalOf(cause, context);
  const limitNames = (refusal?.limits ?? []).map((l) => l.use.name);
  const window = windowOf(cause, run);
  return {
    key: findingKey({ kind: FAILED_REQUESTS, componentId, reason }),
    severity: "failure",
    limitNames,
    window,
    causeWindow: causeWindowOf({ refusal, window, run }),
    summary: summaryOf(cause, { window, run }),
    reasons: reasonsOf({ cause, context, refusal }),
    evidence: [...causeEvidence(cause, context), ...(refusal?.evidence ?? [])],
    ...causeAdvice(cause, { context, limitNames }),
    explains: undefined,
    affected: cause.failed,
  };
}

/** The cause's context, and the limits that refused it. */
interface CauseAdviceInput {
  readonly context: FailureContext;
  readonly limitNames: readonly string[];
}

/**
 * The calling type's advice for an engine reason such as a failed
 * authorizer, first, then the advice for the limits that refused, at the
 * component that refused.
 */
function causeAdvice(
  cause: FailureCause,
  { context, limitNames }: CauseAdviceInput,
): FindingAdvice {
  const { run, catalog } = context;
  const project = run.project;
  return mergedAdvice([
    reasonAdviceFor(catalog, {
      project,
      componentId: cause.componentId,
      reason: reasonWithoutCause(cause),
    }),
    adviceFor(catalog, {
      project,
      componentId: refusedBy(cause, run).componentId,
      limitNames,
    }),
  ]);
}

/** A cause, what's read besides it, and the limit-refused part, if any. */
interface ReasonsInput {
  readonly cause: FailureCause;
  readonly context: FailureContext;
  readonly refusal: LimitRefusal | undefined;
}

function reasonsOf({
  cause,
  context,
  refusal,
}: ReasonsInput): FailedRequestsStatement[] {
  const { run } = context;
  return [
    ...authorizerBegan(cause, run),
    workflowsStatement(cause, context),
    worstStatement(cause, run),
    ...refusalReasons(refusedBy(cause, run), refusal),
    ...recovery({ run, cause, limits: refusal?.limits ?? [] }),
  ];
}

function answeredRequests(run: RunSoFar): number {
  const all = allWorkflows(workflowTotals(run));
  return all.succeeded + all.failed;
}

/** The authorizer's refusal inside a failed authorizer's cause; undefined for any other. */
function refusalInAuthorizer(
  cause: FailureCause,
  run: RunSoFar,
): AuthorizerRefusal | undefined {
  const ids = run.project.architecture.components.map((c) => c.id);
  return authorizerCauseOf(cause, ids);
}

/** A cause, the window it failed in, and the run it's read in. */
interface SummaryInput {
  readonly window: TimeWindow;
  readonly run: RunSoFar;
}

function summaryOf(
  cause: FailureCause,
  { window, run }: SummaryInput,
): FailedRequestsStatement {
  const { componentId, reason, failed } = cause;
  if (isTimeout(cause)) {
    return { kind: "requests-timed-out", componentId, failed, window };
  }
  const refusal = refusalInAuthorizer(cause, run);
  if (refusal !== undefined) {
    return {
      kind: "authorizer-failed",
      componentId,
      cause: refusal,
      failed,
      window,
    };
  }
  return { kind: "requests-failed", componentId, reason, failed, window };
}

/** Where a failed authorizer was counted and where it began; none for any other cause. */
function authorizerBegan(
  cause: FailureCause,
  run: RunSoFar,
): AuthorizerBeganStatement[] {
  const refusal = refusalInAuthorizer(cause, run);
  if (refusal === undefined) return [];
  return [
    {
      kind: "authorizer-began",
      componentId: cause.componentId,
      cause: refusal,
    },
  ];
}

/** "That's 23,183 Get order and 5,658 Create order requests, …" */
function workflowsStatement(
  cause: FailureCause,
  { answered }: FailureContext,
): FailedByWorkflowStatement {
  return {
    kind: "failed-by-workflow",
    workflows: [...cause.bySource].map(([workflowId, failed]) => ({
      workflowId,
      failed,
    })),
    failed: cause.failed,
    answered,
  };
}

function worstStatement(
  { worst }: FailureCause,
  run: RunSoFar,
): WorstSecondStatement {
  const endMs = run.snapshots[worst.index]?.endMs ?? 0;
  return { kind: "worst-second", failed: worst.failed, endMs };
}

function causeEvidence(
  cause: FailureCause,
  { answered }: FailureContext,
): Evidence[] {
  return [
    {
      what: `${cause.cause}: failed requests`,
      value: cause.failed,
      source: "totals",
    },
    ...[...cause.bySource].map(([id, failed]): Evidence => ({
      what: `${cause.cause}: failed ${id} requests`,
      value: failed,
      source: "totals",
    })),
    { what: "requests answered", value: answered, source: "totals" },
    {
      what: `${cause.cause}: seconds with a failure`,
      value: cause.seconds.length,
      source: "snapshots",
    },
  ];
}
