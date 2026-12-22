import { createAwsComponentRegistry } from "../../../domain/components/aws";
import type { ComponentRejectedEvent } from "../../../domain/engine/simulation-events";
import { limitExhausted } from "../../../domain/metrics/limit-exhausted";
import {
  simulateWithMetrics,
  type MetricsRun,
  type MetricsSnapshot,
} from "../../../domain/metrics/metrics-collector";
import type { LimitUse } from "../../../domain/metrics/metrics-snapshot";
import { componentIn } from "../../../domain/metrics/testing/snapshot-lookups";
import {
  IMPLICIT_ACCOUNT_ID,
  type Project,
} from "../../../domain/model/project";
import { mapSteps } from "../../../domain/model/step-tree";

const registry = createAwsComponentRegistry();

/** A run, with every rejection the engine reported during it. */
export interface RunWithRejections extends MetricsRun {
  /** Retried attempts included, not only the ones that failed a request. */
  readonly rejections: readonly ComponentRejectedEvent[];
}

/** A project's workload to run. */
export interface RejectionRunInput {
  readonly project: Project;
  readonly workloadId: string;
}

/** Runs the workload to the end, recording each component's rejections. */
export function runRecordingRejections({
  project,
  workloadId,
}: RejectionRunInput): RunWithRejections {
  const rejections: ComponentRejectedEvent[] = [];
  const run = simulateWithMetrics({
    project,
    workloadId,
    registry,
    observer: (event) => {
      if (event.kind === "component-rejected") rejections.push(event);
    },
  });
  return { ...run, rejections };
}

/**
 * The rejections that their component's limit declarations don't explain,
 * one line per component, reason, and second. A rejection is explained when
 * one of its component's limits, or a limit its account shares for the
 * component's type, declares that it refuses with the rejection's reason and
 * is exhausted (`limitExhausted`) in the second the rejection happened. The
 * failed-requests finding relies on this to name the limit behind a failure
 * (ADR-0015).
 *
 * This is stricter than the contract, which also accepts a listed reason
 * that no limit declares (ADR-0016). Every reason the AWS types list comes
 * from a limit, so here every rejection must.
 */
export function unexplainedRejections(
  run: RunWithRejections,
  project: Project,
): string[] {
  const input = { snapshots: run.snapshots, project };
  const lines = run.rejections
    .filter((r) => !explained(r, input))
    .map((r) => rejectionLine(r, input));
  return [...new Set(lines)];
}

/** What a rejection's limits are read from. */
interface LimitSources {
  readonly snapshots: readonly MetricsSnapshot[];
  readonly project: Project;
}

function explained(
  rejection: ComponentRejectedEvent,
  sources: LimitSources,
): boolean {
  return limitsAt(rejection, sources).some(
    (limit) => refusesWith(limit, rejection.reason) && limitExhausted(limit),
  );
}

/**
 * The component's own limits, and the account's limits of its type, in the
 * second the rejection happened.
 */
function limitsAt(
  { componentId, timeMs }: ComponentRejectedEvent,
  { snapshots, project }: LimitSources,
): readonly LimitUse[] {
  // Windows are [startMs, endMs), except that the last includes its end.
  const second = snapshots.findLast((s) => s.startMs <= timeMs);
  if (second === undefined) {
    throw new Error(`No snapshot covers ${String(timeMs)} ms`);
  }
  const { architecture } = project;
  const type = architecture.components.find((c) => c.id === componentId)?.type;
  const accountId =
    architecture.accountGroups.find((g) => g.componentIds.includes(componentId))
      ?.id ?? IMPLICIT_ACCOUNT_ID;
  const accountLimits = (second.accounts[accountId]?.limits ?? []).filter(
    (l) => l.type === type,
  );
  return [...componentIn(second, componentId).limits, ...accountLimits];
}

function refusesWith(limit: LimitUse, reason: string): boolean {
  return limit.whenFull.kind === "refuse" && limit.whenFull.reason === reason;
}

function rejectionLine(
  rejection: ComponentRejectedEvent,
  sources: LimitSources,
): string {
  const { componentId, reason, timeMs } = rejection;
  const limits = limitsAt(rejection, sources)
    .map((l) => `${l.name} ${String(l.peak)}/${String(l.limit)}`)
    .join(", ");
  return `${componentId}: ${reason} in the second from ${String(Math.floor(timeMs / 1000))} s; limits at peak: ${limits || "none"}`;
}

/**
 * The project with orders-read's `readUnitsPerSec` replaced: findings.md
 * §1.7's variant of Template B at 1,500, with `withStrongReads`, whose long
 * rush drains the read bucket and throttles reads. Built in tests only; the
 * template keeps its setting.
 */
export function withReadUnitsPerSec(
  project: Project,
  readUnitsPerSec: number,
): Project {
  return withConfig(project, {
    id: "orders-read",
    config: { readUnitsPerSec },
  });
}

/**
 * The project with every read of orders-read strongly consistent, so each
 * costs one read unit rather than the default half: findings.md §1.7's
 * variant, whose bucket then drains as it did when every read took one
 * unit. Built in tests only; the template's reads keep the default.
 */
export function withStrongReads(project: Project): Project {
  const workflows = project.workflows.map((workflow) => ({
    ...workflow,
    root: mapSteps(workflow.root, (step) =>
      step.componentId === "orders-read" && step.action === "read"
        ? { ...step, settings: { ...step.settings, consistency: "strong" } }
        : step,
    ),
  }));
  return { ...project, workflows };
}

/**
 * The project with orders-queue's `consumerMaxConcurrency` replaced: with
 * fewer consumers, Template B's lunch-rush backlog outlasts the run. Built
 * in tests only; the template keeps its setting.
 */
export function withConsumerMaxConcurrency(
  project: Project,
  consumerMaxConcurrency: number,
): Project {
  return withConfig(project, {
    id: "orders-queue",
    config: { consumerMaxConcurrency },
  });
}

/**
 * The project with orders-db's `maxConnections` replaced: findings.md §1.8's
 * variant of Template B at 10, whose lunch rush refuses some of fn-writer's
 * calls, so those deliveries fail and are redelivered. Built in tests only;
 * the template keeps its setting.
 */
export function withMaxConnections(
  project: Project,
  maxConnections: number,
): Project {
  return withConfig(project, {
    id: "orders-db",
    config: { maxConnections },
  });
}

/**
 * The project with the TTL of every authorizer's cache replaced: Template C's
 * cache-on variant at 120 s, the TTL of the authorizer Verified Permissions
 * sets up, whose lunch rush stays under the policy store's quota. Built in
 * tests only; the template keeps its caches off.
 */
export function withAuthorizerCacheTtl(
  project: Project,
  ttlSeconds: number,
): Project {
  const workflows = project.workflows.map((workflow) => ({
    ...workflow,
    root: mapSteps(workflow.root, (step) =>
      step.role === "authorizer" && step.cache !== undefined
        ? { ...step, cache: { ...step.cache, ttlSeconds } }
        : step,
    ),
  }));
  return { ...project, workflows };
}

/** A component, and the settings of its config to replace. */
interface ConfigChange {
  readonly id: string;
  readonly config: Readonly<Record<string, unknown>>;
}

function withConfig(project: Project, { id, config }: ConfigChange): Project {
  const components = project.architecture.components.map((c) =>
    c.id === id ? { ...c, config: { ...c.config, ...config } } : c,
  );
  return { ...project, architecture: { ...project.architecture, components } };
}
