import { stepsOfWorkflow } from "../../domain/model/step-tree";
import type {
  CacheMetrics,
  ComponentMetrics,
  LimitUse,
  MetricsRun,
  MetricsSnapshot,
  WorkflowMetrics,
} from "../../domain/metrics/metrics-collector";
import type { ComponentRegistry } from "../../domain/components/component-registry";
import type { Component, Project, Workload } from "../../domain/model/project";
import {
  requestsInProgress,
  unfinishedWork,
} from "../../application/run-analysis/counts";
import {
  limitPeaks,
  ownerName,
  type LimitPeak,
  type RateFlow,
} from "../../application/run-analysis/limit-peaks";
import type { RunSoFar } from "../../application/run-analysis/run-so-far";
import {
  cachesInRun,
  type CacheInRun,
} from "../../application/run-analysis/cache-in-run";
import type { CacheState } from "../../domain/engine/guarded-calls";
import {
  workflowSeconds,
  type WorkflowSecond,
} from "../../application/run-analysis/workflow-seconds";
import { createDetectors } from "../../application/run-analysis/findings/create-detectors";
import { createPhrasebook } from "../../application/run-analysis/findings/create-phrasebook";
import { findRun } from "../../application/run-analysis/findings/find-run";
import {
  authorizerCauseOf,
  splitCause,
} from "../../application/run-analysis/findings/detectors/failure-causes";
import {
  componentNames,
  type ComponentNames,
} from "../../application/run-analysis/component-names";
import { formatFindings, formatVerdict } from "./findings-report";
import {
  count,
  seconds,
  shareDown,
} from "../../application/run-analysis/number-format";

/**
 * The run to report on, the project and workload it ran, and the component
 * types, whose display names tell apart components that share a name.
 */
export interface ReportInput {
  readonly project: Project;
  readonly workload: Workload;
  readonly run: MetricsRun;
  readonly registry: ComponentRegistry;
}

/** The project reported on, and how its components are shown. */
interface ReportContext {
  readonly project: Project;
  readonly nameOf: ComponentNames;
  /** A component type's display name, for an account's limits. */
  readonly typeNameOf: (type: string) => string;
}

/**
 * Renders a run as plain text for a terminal: the verdict and findings, then
 * totals per workflow and component, failure causes, limits, caches (when
 * the run has any), and one row per snapshot. Components show by name;
 * only the heading shows the project's ID. Deterministic, so tests can
 * compare it to a file snapshot.
 */
export function formatReport(input: ReportInput): string {
  const { project, workload, run, registry } = input;
  const { totals, snapshots } = run;
  const soFar = { project, workloadId: workload.id, snapshots };
  const detectors = createDetectors();
  const findings = findRun(soFar, detectors);
  const typeNameOf = (type: string) => registry.get(type)?.displayName ?? type;
  const phrasebook = createPhrasebook({ project, detectors, typeNameOf });
  const nameOf = componentNames(project, registry);
  const context = { project, nameOf, typeNameOf };
  const wording = { phrasebook, nameOf };
  const sections = [
    heading(input),
    section("Verdict", formatVerdict(findings.verdict, wording)),
    section("Findings", formatFindings(findings, wording)),
    section("Workflows", workflowTable(totals)),
    section("Failures", failureTotals(totals, context)),
    section("Components", componentTable(context, totals)),
    section("Limits", limitTable(limitPeaks(soFar), context)),
    ...cacheSection(cachesInRun(soFar), context),
    section("Workflows per second", workflowTimeline(snapshots)),
    section("Components per second", componentTimeline(context, soFar)),
  ];
  return sections.join("\n\n") + "\n";
}

function heading({ project, workload, run }: ReportInput): string {
  return [
    `${project.name} (${project.id})`,
    `Workload: ${workload.name} (${workload.id}), ${String(workload.durationMs / 1000)} s, seed ${String(workload.seed)}`,
    `Events processed: ${run.eventsProcessed.toLocaleString("en-US")}`,
  ].join("\n");
}

function section(title: string, body: string): string {
  return `${title}\n${"=".repeat(title.length)}\n${body}`;
}

/** One column of a table: its header and its cell for a row. */
interface Column<Row> {
  readonly header: string;
  readonly cell: (row: Row) => string;
}

/** A table, then a blank line, then the notes that explain it. */
interface NotedTable<Row> {
  readonly columns: readonly Column<Row>[];
  readonly rows: readonly Row[];
  readonly notes: readonly string[];
}

function notedTable<Row>({ columns, rows, notes }: NotedTable<Row>): string {
  const cells = rows.map((row) => columns.map((c) => c.cell(row)));
  return [
    table(
      columns.map((c) => c.header),
      cells,
    ),
    "",
    ...notes,
  ].join("\n");
}

/** One workflow's metrics, for the Workflows table. */
interface WorkflowRow {
  readonly id: string;
  readonly metrics: WorkflowMetrics;
}

const WORKFLOW_COLUMNS: readonly Column<WorkflowRow>[] = [
  { header: "workflow", cell: (r) => r.id },
  { header: "started", cell: (r) => count(r.metrics.started) },
  { header: "ok", cell: (r) => count(r.metrics.succeeded) },
  { header: "failed", cell: (r) => count(r.metrics.failed) },
  { header: "in progress", cell: (r) => count(requestsInProgress(r.metrics)) },
  {
    header: "failed %",
    cell: ({ metrics: w }) => percent(w.failed, w.succeeded + w.failed),
  },
  { header: "p50", cell: (r) => ms(r.metrics.latency?.p50Ms) },
  { header: "p95", cell: (r) => ms(r.metrics.latency?.p95Ms) },
  { header: "p99", cell: (r) => ms(r.metrics.latency?.p99Ms) },
  { header: "max", cell: (r) => ms(r.metrics.latency?.maxMs) },
];

const WORKFLOW_NOTES = [
  'started = ok + failed + in progress. "in progress" requests had no answer yet when the run ended.',
  '"failed %" is of answered requests (ok + failed). Latencies are in ms, of ok requests.',
];

function workflowTable(totals: MetricsSnapshot): string {
  const rows = Object.entries(totals.workflows).map(([id, metrics]) => ({
    id,
    metrics,
  }));
  return notedTable({ columns: WORKFLOW_COLUMNS, rows, notes: WORKFLOW_NOTES });
}

/** How many of a workflow's requests failed for one cause. */
interface FailureRow {
  readonly workflowId: string;
  readonly cause: string;
  readonly failedRequests: number;
}

const FAILURE_COLUMNS: readonly Column<FailureRow>[] = [
  { header: "workflow", cell: (r) => r.workflowId },
  { header: "cause", cell: (r) => r.cause },
  { header: "failed requests", cell: (r) => count(r.failedRequests) },
];

const FAILURE_NOTES = [
  `Each workflow's rows add up to its "failed" count above. The cause is the component and reason where the failure started; the callers it passed through count it as "failed" in Components.`,
];

function failureTotals(
  totals: MetricsSnapshot,
  context: ReportContext,
): string {
  const rows = Object.entries(totals.workflows).flatMap(([workflowId, w]) =>
    Object.entries(w.failures)
      .sort(([, a], [, b]) => b - a)
      .map(([cause, failedRequests]) => ({
        workflowId,
        cause: causeText(cause, context),
        failedRequests,
      })),
  );
  if (rows.length === 0) return "None.";
  return notedTable({ columns: FAILURE_COLUMNS, rows, notes: FAILURE_NOTES });
}

/**
 * A failure cause as the snapshots key it, `"<component ID>: <reason>"`,
 * with the component by name: "orders (RDS): too-many-connections". A
 * failed authorizer names the failure in it, at the component that
 * refused: "API (API Gateway): authorizer failed: auth-fn (Lambda):
 * throttled".
 */
function causeText(cause: string, { project, nameOf }: ReportContext): string {
  const ids = project.architecture.components.map((c) => c.id);
  const parts = splitCause(cause, ids);
  const inner = authorizerCauseOf(parts, ids);
  const at = `${nameOf(parts.componentId)}: `;
  if (inner === undefined) return at + parts.reason;
  return `${at}authorizer failed: ${nameOf(inner.componentId)}: ${inner.reason}`;
}

/**
 * One component's metrics, for the Components table, with its name and its
 * failed deliveries' causes as text.
 */
interface ComponentRow {
  readonly name: string;
  readonly metrics: ComponentMetrics;
  /** E.g. ` (orders (RDS): too-many-connections 3)`, or "" if none. */
  readonly asyncCauses: string;
}

const COMPONENT_COLUMNS: readonly Column<ComponentRow>[] = [
  { header: "component", cell: (r) => r.name },
  { header: "arrivals", cell: (r) => count(r.metrics.arrivals) },
  { header: "ok", cell: (r) => count(r.metrics.completed) },
  { header: "failed", cell: (r) => count(r.metrics.failed) },
  { header: "rejected", cell: (r) => count(r.metrics.rejected) },
  { header: "unfinished", cell: (r) => count(unfinishedWork(r.metrics)) },
  { header: "timeouts", cell: (r) => count(r.metrics.timeouts) },
  { header: "p50", cell: (r) => ms(r.metrics.latency?.p50Ms) },
  { header: "p99", cell: (r) => ms(r.metrics.latency?.p99Ms) },
  { header: "peak busy", cell: (r) => count(r.metrics.peakInProgress) },
  { header: "peak queue", cell: (r) => count(r.metrics.peakQueueDepth) },
  { header: "other", cell: extras },
];

const COMPONENT_NOTES = [
  'arrivals = ok + failed + rejected + unfinished. "unfinished" work was still running or waiting when the run ended.',
  `"timeouts" isn't part of that sum: the caller stopped waiting, but the component still finished the work as ok or failed.`,
  'Latencies are in ms (bucket upper bounds, up to 5% high), of ok work. "busy" is work running; "queue" is work waiting.',
  'Queues: "ok" counts messages accepted. Each is then delivered (async ok), waiting in the backlog, or being delivered.',
  '"async failed" counts failed deliveries, with their causes in parentheses; those messages go back to the backlog and are tried again.',
];

function componentTable(
  context: ReportContext,
  totals: MetricsSnapshot,
): string {
  const rows = context.project.architecture.components.map(({ id }) => {
    const metrics = metricsFor(totals, id);
    const asyncCauses = byCause(metrics, context);
    return { name: context.nameOf(id), metrics, asyncCauses };
  });
  return notedTable({
    columns: COMPONENT_COLUMNS,
    rows,
    notes: COMPONENT_NOTES,
  });
}

/** Async deliveries and type-specific counters, e.g. `coldStarts=12`. */
function extras({ metrics: m, asyncCauses }: ComponentRow): string {
  const parts: string[] = [];
  if (m.asyncSucceeded + m.asyncFailed > 0) {
    parts.push(`async ok=${count(m.asyncSucceeded)}`);
    parts.push(`async failed=${count(m.asyncFailed)}${asyncCauses}`);
    parts.push(`backlog=${count(m.queueDepth)}`);
    // Accepted messages neither delivered nor waiting.
    const delivering = m.completed - m.asyncSucceeded - m.queueDepth;
    parts.push(`being delivered=${count(delivering)}`);
    if (m.asyncLatency !== undefined) {
      parts.push(`async p99=${ms(m.asyncLatency.p99Ms)}`);
    }
  }
  for (const [name, value] of Object.entries(m.counters)) {
    parts.push(`${name}=${count(value)}`);
  }
  return parts.join(", ");
}

/** Failed deliveries by cause, most first, e.g. ` (orders (RDS): too-many-connections 3)`. */
function byCause(
  { asyncFailures }: ComponentMetrics,
  context: ReportContext,
): string {
  const causes = Object.entries(asyncFailures)
    .sort(([, a], [, b]) => b - a)
    .map(([cause, failed]) => `${causeText(cause, context)} ${count(failed)}`);
  return causes.length === 0 ? "" : ` (${causes.join("; ")})`;
}

/** The unit of each kind of limit's numbers. */
const LIMIT_UNITS: Readonly<Record<LimitUse["kind"], string>> = {
  concurrency: "slots held",
  rate: "tokens drawn",
};

/** A limit at its peak, with the name of what owns it. */
interface LimitRow extends LimitPeak {
  /** The component's name, or the type and account sharing the limit. */
  readonly ownerName: string;
}

const LIMIT_COLUMNS: readonly Column<LimitRow>[] = [
  { header: "component", cell: (r) => r.ownerName },
  { header: "limit", cell: (r) => r.name },
  { header: "peak", cell: (r) => count(Math.round(r.peak)) },
  { header: "of", cell: (r) => count(r.limit) },
  { header: "unit", cell: (r) => LIMIT_UNITS[r.kind] },
  { header: "peak %", cell: (r) => shareDown(r.peakShare) },
  { header: "exhausted", cell: (r) => (r.exhausted ? "yes" : "-") },
  { header: "busiest flow", cell: (r) => flow(r.flow) },
];

const LIMIT_NOTES = [
  '"peak" is the most used at once during the run, against the limit in "of": slots held, or tokens drawn out of a full bucket.',
  '"peak %" rounds down. "exhausted" means the limit ran out: every slot held, or a request refused for want of tokens in the bucket, so a request arriving then waited or was rejected (see "peak queue" and "rejected" in Components).',
  `A rate limit's bucket refills at a steady rate. "busiest flow" is the busiest second's tokens taken, against that rate: above it, the bucket drains.`,
];

function limitTable(
  peaks: readonly LimitPeak[],
  { nameOf, typeNameOf }: ReportContext,
): string {
  if (peaks.length === 0) return "None.";
  const rows = peaks.map((peak) => ({
    ...peak,
    ownerName:
      peak.owner.kind === "component"
        ? nameOf(peak.owner.componentId)
        : ownerName(peak, typeNameOf),
  }));
  return notedTable({ columns: LIMIT_COLUMNS, rows, notes: LIMIT_NOTES });
}

/** The State column's word for each cache state. */
const CACHE_STATES: Record<CacheState, string> = {
  caching: "caching",
  disabled: "disabled",
  "no-hit-ratio": "no hit ratio",
};

/** A cache's run, with the names of its owner and guarded component. */
interface CacheRow extends CacheInRun {
  readonly ownerName: string;
  readonly componentName: string;
}

const CACHE_COLUMNS: readonly Column<CacheRow>[] = [
  { header: "owner", cell: (r) => r.ownerName },
  { header: "guards", cell: (r) => r.componentName },
  { header: "workflow", cell: (r) => r.cache.workflowId },
  { header: "state", cell: (r) => CACHE_STATES[r.cache.state] },
  { header: "ttl (s)", cell: (r) => count(r.cache.ttlSeconds) },
  { header: "ratio set", cell: (r) => shareDown(r.cache.hitRatio) },
  { header: "keys", cell: (r) => countOrDash(r.cache.keyCount) },
  { header: "lookups", cell: (r) => count(r.cache.lookups) },
  { header: "hits", cell: (r) => count(r.cache.hits) },
  { header: "misses", cell: (r) => count(r.cache.misses) },
  { header: "cold", cell: (r) => count(r.cache.missesBy.cold) },
  { header: "expired", cell: (r) => count(r.cache.missesBy.expired) },
  { header: "in flight", cell: (r) => count(r.cache.missesBy.inFlight) },
  { header: "share", cell: (r) => shareDown(r.hitShare) },
];

const CACHE_NOTES = [
  'Each row is a cache guarding one call: "owner" holds it, and a hit answers the call without reaching "guards". hits + misses = lookups, and cold + expired + in flight = misses: each miss made the call.',
  '"share" is hits / lookups, rounded down, against the hit ratio set. A cache that is off looks nothing up, and every call is made.',
];

/** The Caches section, or none when the run has no caches. */
function cacheSection(
  caches: readonly CacheInRun[],
  context: ReportContext,
): string[] {
  if (caches.length === 0) return [];
  const { nameOf } = context;
  const rows = caches.map((c) => ({
    ...c,
    ownerName: nameOf(c.cache.ownerId),
    componentName: guardedName(c.cache, context),
  }));
  const notes = [...CACHE_NOTES, ...rows.flatMap(cacheReading)];
  return [
    section("Caches", notedTable({ columns: CACHE_COLUMNS, rows, notes })),
  ];
}

/**
 * The guarded component by name, with "authorizer" before it when the
 * guarded step is an authorizer step, so its cache reads as the
 * authorizer's result cache: "authorizer auth-fn (Lambda)".
 */
function guardedName(
  cache: CacheMetrics,
  { project, nameOf }: ReportContext,
): string {
  const workflow = project.workflows.find((w) => w.id === cache.workflowId);
  const steps = workflow === undefined ? [] : stepsOfWorkflow(workflow);
  const step = steps.find((s) => s.id === cache.stepId);
  const name = nameOf(cache.componentId);
  return step?.role === "authorizer" ? `authorizer ${name}` : name;
}

/** A cache's state, why its share differs from the one set, and the rates. */
function cacheReading(row: CacheRow): string[] {
  const { ownerName, componentName, cache } = row;
  return [
    "",
    `${ownerName}'s cache of ${componentName} (${cache.workflowId}): ${row.state}`,
    ...[...row.why, ...row.context].map((line) => `  - ${line}`),
  ];
}

function countOrDash(n: number | undefined): string {
  return n === undefined ? "-" : count(n);
}

const WORKFLOW_SECOND_COLUMNS: readonly Column<WorkflowSecond>[] = [
  { header: "t (s)", cell: (r) => seconds(r.snapshot.endMs) },
  { header: "started", cell: (r) => count(r.started) },
  { header: "ok", cell: (r) => count(r.succeeded) },
  { header: "failed", cell: (r) => count(r.failed) },
  { header: "in progress", cell: (r) => count(r.inProgress) },
];

const WORKFLOW_SECOND_NOTES = [
  'Each row covers the second ending at t. "started" counts requests that arrived in it; "ok" and "failed" count those answered in it, whenever they started.',
  `"in progress" is at the end of the second: the previous row's, plus started, minus ok and failed. The last row matches the Workflows total.`,
];

function workflowTimeline(snapshots: readonly MetricsSnapshot[]): string {
  const ids = Object.keys(snapshots[0]?.workflows ?? {});
  const p99Columns = ids.map((id): Column<WorkflowSecond> => ({
    header: `${id} p99`,
    cell: (r) => ms(r.snapshot.workflows[id]?.latency?.p99Ms),
  }));
  return notedTable({
    columns: [...WORKFLOW_SECOND_COLUMNS, ...p99Columns],
    rows: workflowSeconds(snapshots),
    notes: WORKFLOW_SECOND_NOTES,
  });
}

const TIME_COLUMN: Column<MetricsSnapshot> = {
  header: "t (s)",
  cell: (s) => seconds(s.endMs),
};

/**
 * Each component's limits at their peak (or its peak work in progress, if
 * it has no limits), plus queue depth and gauges for the components that
 * have them.
 */
function componentTimeline(
  { project, nameOf, typeNameOf }: ReportContext,
  soFar: RunSoFar,
): string {
  const { snapshots } = soFar;
  const columns = project.architecture.components.flatMap(({ id }) =>
    componentColumns({ id, name: nameOf(id) }, snapshots),
  );
  return notedTable({
    columns: [TIME_COLUMN, ...columns, ...accountColumns(soFar, typeNameOf)],
    rows: snapshots,
    notes: [
      "Each column is a peak during the second: a component's use of each of its limits (slots held, or tokens drawn out of a full bucket; see Limits), or, for a component without limits, its busy work; then its queue. Gauges are values at the second's end.",
    ],
  });
}

/** A component's ID, to read its metrics, and the name its columns show. */
type NamedComponent = Pick<Component, "id" | "name">;

/**
 * One component's columns: its limits (or busy, if it has none), queue if it
 * ever had one, then gauges.
 */
function componentColumns(
  component: NamedComponent,
  snapshots: readonly MetricsSnapshot[],
): Column<MetricsSnapshot>[] {
  const { id, name } = component;
  const busy: Column<MetricsSnapshot> = {
    header: `${name} busy`,
    cell: (s) => count(metricsFor(s, id).peakInProgress),
  };
  const queue: Column<MetricsSnapshot> = {
    header: `${name} queue`,
    cell: (s) => count(metricsFor(s, id).peakQueueDepth),
  };
  const hasQueue = snapshots.some((s) => metricsFor(s, id).peakQueueDepth > 0);
  const gauges = Object.keys(snapshots[0]?.components[id]?.gauges ?? {}).map(
    (gauge): Column<MetricsSnapshot> => ({
      header: `${name} ${gauge}`,
      cell: (s) => count(metricsFor(s, id).gauges[gauge] ?? 0),
    }),
  );
  const limits = limitColumns(component, snapshots);
  const work = limits.length > 0 ? limits : [busy];
  return [...work, ...(hasQueue ? [queue] : []), ...gauges];
}

/** A column per limit of the component: its peak use in each second. */
function limitColumns(
  { id, name: componentName }: NamedComponent,
  snapshots: readonly MetricsSnapshot[],
): Column<MetricsSnapshot>[] {
  const names = (snapshots[0]?.components[id]?.limits ?? []).map((l) => l.name);
  return names.map((name) => ({
    header: `${componentName} ${name}`,
    cell: (s) => count(Math.round(limitFor(metricsFor(s, id), name).peak)),
  }));
}

/**
 * A column per limit that components share with their account, after the
 * components': its peak use in each second, headed with the account and
 * the type that shares it.
 */
function accountColumns(
  soFar: RunSoFar,
  typeNameOf: ReportContext["typeNameOf"],
): Column<MetricsSnapshot>[] {
  return limitPeaks(soFar).flatMap((peak) => {
    const { owner } = peak;
    if (owner.kind !== "account") return [];
    const peakIn = (s: MetricsSnapshot) =>
      s.accounts[owner.accountId]?.limits.find(
        (l) => l.type === owner.type && l.name === peak.name,
      )?.peak ?? 0;
    const header = `${ownerName(peak, typeNameOf)} ${peak.name}`;
    return [{ header, cell: (s) => count(Math.round(peakIn(s))) }];
  });
}

function limitFor(metrics: ComponentMetrics, name: string): LimitUse {
  const limit = metrics.limits.find((l) => l.name === name);
  if (limit === undefined) throw new Error(`No limit named ${name}`);
  return limit;
}

function metricsFor(snapshot: MetricsSnapshot, id: string): ComponentMetrics {
  const metrics = snapshot.components[id];
  if (metrics === undefined) throw new Error(`No metrics for ${id}`);
  return metrics;
}

/** Right-aligns columns that hold only numbers (or "-"); left-aligns the rest. */
function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)),
  );
  const numeric = headers.map((_, i) =>
    rows.every((r) => /^(-|[\d,.]+%?)$/.test(r[i] ?? "")),
  );
  const line = (cells: string[]) =>
    cells
      .map((cell, i) =>
        numeric[i] === true
          ? cell.padStart(widths[i] ?? 0)
          : cell.padEnd(widths[i] ?? 0),
      )
      .join("  ")
      .trimEnd();
  const rule = widths.map((w) => "-".repeat(w)).join("  ");
  return [line(headers), rule, ...rows.map(line)].join("\n");
}

function ms(value: number | undefined): string {
  return value === undefined ? "-" : count(Math.round(value));
}

function percent(part: number, whole: number): string {
  return whole === 0 ? "-" : `${((100 * part) / whole).toFixed(1)}%`;
}

function flow(rate: RateFlow | undefined): string {
  if (rate === undefined) return "-";
  const taken = count(Math.round(rate.busiestTakenPerSec));
  return `${taken} of ${count(rate.ratePerSec)} per s`;
}
