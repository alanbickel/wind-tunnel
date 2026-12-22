import { beforeAll, describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../domain/components/aws";
import type { RequestSettings } from "../../domain/components/component-behavior";
import type {
  ComponentMetrics,
  LimitUse,
  MetricsSnapshot,
} from "../../domain/metrics/metrics-collector";
import type {
  CacheMetrics,
  RateLimitUse,
} from "../../domain/metrics/metrics-snapshot";
import {
  componentIn,
  limitIn,
} from "../../domain/metrics/testing/snapshot-lookups";
import type { Project, Step } from "../../domain/model/project";
import {
  everyAccountLimit,
  everyAccountReason,
  sum,
} from "./testing/account-limit-reads";
import { accountsWithMembers } from "../../domain/model/accounts-with-members";
import { stepsOf } from "../../domain/model/step-tree";
import type { RunGetter, TemplateRun } from "../templates/testing/use-run";
import { createDetectors } from "../../application/run-analysis/findings/create-detectors";
import { FAILED_DELIVERIES } from "../../application/run-analysis/findings/detectors/failed-deliveries";
import { findRun } from "../../application/run-analysis/findings/find-run";
import type { Finding } from "../../application/run-analysis/findings/finding";
import { formatReport } from "./text-report";
import {
  cachedProject,
  cachedRegistry,
} from "../../domain/components/testing/cached-project";
import { simulateWithMetrics } from "../../domain/metrics/metrics-collector";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  HANDLER,
  IS_AUTHORIZED_WITH_TOKEN,
  LAMBDA_AUTHORIZER,
} from "../../domain/components/testing/authorizer-project";
import type { CacheLookupEvent } from "../../domain/engine/simulation-events";
import { cacheIn } from "../../domain/metrics/testing/snapshot-lookups";

// The report derives "in progress", "unfinished", and "being delivered" by
// subtraction and tells readers the sums add up. These tests check each
// derived number against an independent one, so a counting bug shows up
// here instead of being absorbed into the remainder. Each component's
// limits get the same treatment: their use is checked against the limit
// and against a count of the same thing taken another way.

const registry = createAwsComponentRegistry();

/** A concurrency limit's use, counted from other fields of the window. */
type IndependentCount = (m: ComponentMetrics) => number;

// Lambda's slots and RDS's workers hold exactly the work in progress. An
// RDS connection is held by every running or waiting query.
const INDEPENDENT_USE: Readonly<Record<string, IndependentCount>> = {
  concurrency: (m) => m.inProgress,
  queryWorkers: (m) => m.inProgress,
  connections: (m) => m.inProgress + m.queueDepth,
};

// Where a limit holds exactly the work in progress, its peak is that peak.
const INDEPENDENT_PEAK: Readonly<Record<string, IndependentCount>> = {
  concurrency: (m) => m.peakInProgress,
  queryWorkers: (m) => m.peakInProgress,
};

/** One limit of one component in one snapshot. */
interface LimitInWindow {
  readonly snapshot: MetricsSnapshot;
  readonly metrics: ComponentMetrics;
  readonly limit: LimitUse;
  /** Names the limit and window in a failure message. */
  readonly where: string;
}

/** Every limit of every component in every snapshot. */
function everyLimit(snapshots: readonly MetricsSnapshot[]): LimitInWindow[] {
  return snapshots.flatMap((snapshot) =>
    Object.entries(snapshot.components).flatMap(([id, metrics]) =>
      metrics.limits.map((limit) => ({
        snapshot,
        metrics,
        limit,
        where: `${id} ${limit.name} at ${String(snapshot.endMs)} ms`,
      })),
    ),
  );
}

const windowSec = (s: MetricsSnapshot) => (s.endMs - s.startMs) / 1000;

/** A request's cost in tokens, from its parsed request settings. */
type CostRule = (settings: RequestSettings) => number;

/**
 * What one request costs, by "type action", worked out here from AWS's
 * rules rather than read from the definitions, so a wrong cost there turns
 * the check red. DynamoDB charges one read unit per started 4 KB, halved if
 * eventually consistent, and one write unit per started 1 KB; every other
 * request takes one token.
 */
const COSTS: Readonly<Record<string, CostRule>> = {
  "dynamodb read": (s) =>
    Math.ceil((s.itemSizeKb as number) / 4) *
    (s.consistency === "strong" ? 1 : 0.5),
  "dynamodb write": (s) => Math.ceil(s.itemSizeKb as number),
};

/**
 * What each request to each component costs, by component ID, for the
 * components whose steps all cost the same. A window's metrics don't split
 * its arrivals by step, so a component whose steps cost differently, such
 * as Template C's orders-table, read at half a unit and written at one,
 * can't be checked: it's left out, and `mixedCosts` names it.
 */
function costPerRequest(project: Project): ReadonlyMap<string, number> {
  const uniform = [...stepCosts(project)].filter(([, each]) => each.size === 1);
  return new Map(uniform.map(([id, each]) => [id, [...each][0] ?? 0]));
}

/** The components whose steps cost differently, by ID. */
function mixedCosts(project: Project): ReadonlySet<string> {
  const mixed = [...stepCosts(project)].filter(([, each]) => each.size > 1);
  return new Set(mixed.map(([id]) => id));
}

/** Each component's distinct step costs, by component ID. */
function stepCosts(project: Project): Map<string, Set<number>> {
  const costs = new Map<string, Set<number>>();
  for (const { step } of stepsOf(project)) {
    const each = costs.get(step.componentId) ?? new Set<number>();
    costs.set(step.componentId, each.add(stepCost(project, step)));
  }
  return costs;
}

/** An account's rate limit in one window, and the members that take from it. */
interface AccountRateWindow {
  readonly limit: RateLimitUse;
  readonly members: readonly AccountMember[];
  readonly where: string;
  readonly sec: number;
}

/** A member's metrics in the window, and what each of its requests costs. */
interface AccountMember {
  readonly metrics: ComponentMetrics;
  readonly cost: number;
}

/**
 * Each account's rate limits in each window, with the account's components
 * of the limit's type that take from it: those that don't report a limit of
 * that name of their own, as a Lambda function with reserved concurrency
 * does. A component that no step names (a queue's consumer) costs 1. A
 * window with a member whose steps cost differently is left out.
 */
function accountRateWindows(
  project: Project,
  snapshots: readonly MetricsSnapshot[],
): AccountRateWindow[] {
  const costs = costPerRequest(project);
  const mixed = mixedCosts(project);
  const accounts = accountsWithMembers(project.architecture);
  return snapshots.flatMap((snapshot) =>
    accounts.flatMap(({ accountId, components }) =>
      (snapshot.accounts[accountId]?.limits ?? []).flatMap((limit) => {
        if (limit.kind !== "rate") return [];
        if (components.some((c) => c.type === limit.type && mixed.has(c.id)))
          return [];
        const members = components.flatMap((c) => {
          const metrics = snapshot.components[c.id];
          if (c.type !== limit.type || metrics === undefined) return [];
          if (metrics.limits.some((l) => l.name === limit.name)) return [];
          return [{ metrics, cost: costs.get(c.id) ?? 1 }];
        });
        const where = `${accountId} ${limit.type} ${limit.name} at ${String(snapshot.endMs)} ms`;
        return [{ limit, members, where, sec: windowSec(snapshot) }];
      }),
    ),
  );
}

/** What one request of `step` costs its component, by `COSTS`. */
function stepCost(project: Project, step: Step): number {
  const type =
    project.architecture.components.find((c) => c.id === step.componentId)
      ?.type ?? "";
  const rule = COSTS[`${type} ${step.action}`];
  if (rule === undefined) return 1;
  const definition = registry.get(type);
  if (definition === undefined) throw new Error(`No type ${type}`);
  return rule(definition.parseSettings(step.action, step.settings ?? {}));
}

/** Checks that a template's totals reconcile, in the run of its first workload. */
export function describeTotalsReconcile(getRun: RunGetter): void {
  describe("the totals reconcile", () => {
    let project: Project;
    let totals: MetricsSnapshot;
    let snapshots: readonly MetricsSnapshot[];
    beforeAll(() => {
      ({ project, totals, snapshots } = getRun());
    });

    // Fails if the run ends with no request in progress at the entry point,
    // such as a workload that drains before the run ends.
    it("leaves some work unfinished, so the checks below mean something", () => {
      const api = totals.components.api;
      expect(api?.inProgress).toBeGreaterThan(0);
    });

    // Fails if a component stops counting work it is running or holding in a
    // queue, so arrivals - completed - failed - rejected no longer equals it.
    it("matches each component's unfinished work to its state at the end", () => {
      for (const component of project.architecture.components) {
        const m = totals.components[component.id];
        if (m === undefined) throw new Error(component.id);
        const unfinished = m.arrivals - m.completed - m.failed - m.rejected;
        // A queue's backlog holds messages whose send already finished.
        const waiting = registry.get(component.type)?.deliversAsync
          ? 0
          : m.queueDepth;
        expect(unfinished, component.id).toBe(m.inProgress + waiting);
      }
    });

    // Fails if `api` stops being the entry point, or if workflows count a
    // retry as an extra arrival, so started and api's arrivals differ.
    it("matches workflows in progress to requests unfinished at the entry point", () => {
      // Every workflow starts at `api` with no retries, so each user request
      // is exactly one arrival there.
      const inProgress = Object.values(totals.workflows).reduce(
        (n, w) => n + w.started - w.succeeded - w.failed,
        0,
      );
      const api = totals.components.api;
      if (api === undefined) throw new Error("api");
      expect(api.arrivals).toBe(
        Object.values(totals.workflows).reduce((n, w) => n + w.started, 0),
      );
      expect(inProgress).toBe(api.inProgress);
    });

    // Fails if the totals count a request the per-second rows don't, or the
    // rows count one twice.
    it("adds up the per-second rows to the totals", () => {
      for (const [id, w] of Object.entries(totals.workflows)) {
        const rows = snapshots.map((s) => s.workflows[id]);
        expect(rows.reduce((n, r) => n + (r?.started ?? 0), 0)).toBe(w.started);
        expect(rows.reduce((n, r) => n + (r?.succeeded ?? 0), 0)).toBe(
          w.succeeded,
        );
        expect(rows.reduce((n, r) => n + (r?.failed ?? 0), 0)).toBe(w.failed);
      }
    });

    // Fails if a limit's peak stops covering its use: with the engine no
    // longer tracking it after each call, and the tick no longer raising it to
    // the use at the window's end, a peak reads under the end.
    it("never uses more of a limit than it allows", () => {
      for (const { limit, where } of everyLimit(snapshots)) {
        expect(limit.current, where).toBeGreaterThanOrEqual(0);
        expect(limit.current, where).toBeLessThanOrEqual(limit.peak);
        expect(limit.peak, where).toBeLessThanOrEqual(limit.limit);
      }
    });

    // Fails if a component reports the wrong slots as in use, or the engine
    // stops tracking a limit's peak after every call. Every RDS instance
    // reports both of its limits in every window. Lambda's concurrency is
    // its account's unless a function reserves some, and the account's
    // tests below check it, so Template C, without RDS, has nothing here.
    it("matches each concurrency limit's use to an independent count", () => {
      const counted = everyLimit(snapshots).filter(
        ({ limit }) => INDEPENDENT_USE[limit.name] !== undefined,
      );
      for (const { metrics, limit, where } of counted) {
        expect(limit.current, where).toBe(
          INDEPENDENT_USE[limit.name]?.(metrics),
        );
        const peak = INDEPENDENT_PEAK[limit.name];
        if (peak === undefined) continue;
        expect(limit.peak, where).toBe(peak(metrics));
      }
      const instances = project.architecture.components.filter(
        (c) => c.type === "rds",
      ).length;
      expect(counted.length).toBeGreaterThanOrEqual(
        snapshots.length * 2 * instances,
      );
    });

    // Fails if an account's use of a limit stops covering its peak, or the
    // peak goes over the limit, as it does for a component's.
    it("never uses more of an account's limit than it allows", () => {
      const accountLimits = everyAccountLimit(project, snapshots);
      for (const { limit, where } of accountLimits) {
        expect(limit.current, where).toBeGreaterThanOrEqual(0);
        expect(limit.current, where).toBeLessThanOrEqual(limit.peak);
        expect(limit.peak, where).toBeLessThanOrEqual(limit.limit);
      }
      expect(accountLimits.length).toBeGreaterThanOrEqual(snapshots.length * 2);
    });

    // Fails if an account's slots stop being exactly the work its members
    // have in progress, or its peak is something its members couldn't have
    // held: at least the busiest member's own peak, and at most all of their
    // peaks added up, since their peaks needn't coincide. A function that
    // reserves concurrency takes from its own slots, not the account's, so
    // it's left out here; the per-component test above checks its own
    // `concurrency` against its work in progress. No template reserves, so
    // the exclusion isn't exercised by these runs.
    it("matches an account's concurrency to its members' work in progress", () => {
      const slots = everyAccountLimit(project, snapshots).filter(
        ({ limit }) => limit.kind === "concurrency",
      );
      const reserving = new Set(
        project.architecture.components
          .filter((c) => c.config.reservedConcurrency !== undefined)
          .map((c) => c.id),
      );
      for (const { snapshot, members, limit, where } of slots) {
        const work = members
          .filter((id) => !reserving.has(id))
          .map((id) => componentIn(snapshot, id));
        expect(limit.current, where).toBe(sum(work.map((m) => m.inProgress)));
        expect(limit.peak, where).toBeGreaterThanOrEqual(
          Math.max(...work.map((m) => m.peakInProgress)),
        );
        expect(limit.peak, where).toBeLessThanOrEqual(
          sum(work.map((m) => m.peakInProgress)),
        );
      }
      expect(slots.length).toBeGreaterThanOrEqual(snapshots.length);
    });

    // Fails if a limit's refusals stop adding up to its members' rejections
    // for the reason it declares: for each account and reason, the `refused`
    // of every limit that declares the reason (the account's and its
    // members' own) equals the members' rejections, where limits are the
    // reason's only source (Lambda's throttling), and is at most that where
    // the type gives the reason for something else too. A type with several
    // reasons can't be checked this way, since the metrics don't split
    // `rejected` by reason, and fails here until they do.
    it("adds up each account's refusals per reason to its members' rejections", () => {
      const rows = [...snapshots, totals].flatMap((snapshot) =>
        everyAccountReason(project, snapshot),
      );
      for (const { refused, rejected, onlyLimits, where } of rows) {
        if (onlyLimits) expect(refused, where).toBe(rejected);
        else expect(refused, where).toBeLessThanOrEqual(rejected);
      }
      expect(rows.length).toBeGreaterThanOrEqual(snapshots.length);
    });

    // Fails if a component's steps cost differently while they run the same
    // action, such as a write misparsed as a read: the token-cost check below
    // leaves such a component out, so this is where the mismatch shows. Only a
    // component with several actions (Template C's orders-table) may differ.
    it("leaves a component out of the token-cost check only if its steps run different actions", () => {
      for (const id of mixedCosts(project)) {
        const actions = new Set(
          [...stepsOf(project)]
            .filter(({ step }) => step.componentId === id)
            .map(({ step }) => step.action),
        );
        expect(actions.size, id).toBeGreaterThan(1);
      }
    });

    // Fails if a rate limit, a component's or its account's, stops counting
    // admitted requests' costs as tokens taken, or a request's cost differs
    // from AWS's: a DynamoDB read charged a whole unit, as before DDB-1
    // closed, or one token taken per request whatever it costs. Fails too if
    // an account's limit counts a member's requests twice, or misses one.
    // Template C's lunch rush throttles at policy-store, so counting its
    // throttled requests as taken turns this red too; token-bucket.test.ts
    // and api-gateway.test.ts cover the same for the other types.
    it("takes each admitted request's cost in tokens from its rate limits, a component's or its account's", () => {
      const costs = costPerRequest(project);
      const mixed = mixedCosts(project);
      const checked = (id: string) => !mixed.has(id);
      const windows = snapshots.flatMap((snapshot) =>
        Object.entries(snapshot.components)
          .filter(([id]) => checked(id))
          .map(([id, metrics]) => ({
            metrics,
            cost: costs.get(id) ?? 0,
            rates: metrics.limits.flatMap((l) =>
              l.kind === "rate" ? [l] : [],
            ),
            where: `${id} at ${String(snapshot.endMs)} ms`,
            sec: windowSec(snapshot),
          })),
      );
      const rateLimited = windows.filter((w) => w.rates.length > 0);
      for (const { metrics, cost, rates, where, sec } of rateLimited) {
        const taken = rates.reduce((n, l) => n + l.takenPerSec, 0) * sec;
        expect(taken, where).toBeCloseTo(
          (metrics.arrivals - metrics.rejected) * cost,
          6,
        );
      }
      const ofAccounts = accountRateWindows(project, snapshots);
      for (const { limit, members, where, sec } of ofAccounts) {
        const admitted = members.reduce(
          (n, { metrics, cost }) =>
            n + (metrics.arrivals - metrics.rejected) * cost,
          0,
        );
        expect(limit.takenPerSec * sec, where).toBeCloseTo(admitted, 6);
      }
      expect(rateLimited.length + ofAccounts.length).toBeGreaterThanOrEqual(
        snapshots.length,
      );
    });

    // Fails if the totals stop keeping each limit's highest peak, or its
    // value at the end of the run.
    it("reports each limit's highest peak and latest use in the totals", () => {
      const last = snapshots.at(-1);
      if (last === undefined) throw new Error("no snapshots");
      const limits = Object.entries(totals.components).flatMap(([id, c]) =>
        c.limits.map((limit) => ({ id, limit })),
      );
      for (const { id, limit } of limits) {
        const peaks = snapshots.map(
          (s) => limitIn(componentIn(s, id), limit.name).peak,
        );
        const where = `${id} ${limit.name}`;
        expect(limit.peak, where).toBe(Math.max(...peaks));
        expect(limit.current, where).toBe(
          limitIn(componentIn(last, id), limit.name).current,
        );
      }
    });
  });
}

/** Checks Template B's queue against its consumer, in the run of its first workload. */
export function describeQueueReconciles(getRun: RunGetter): void {
  describe("template-b's queue", () => {
    let totals: MetricsSnapshot;
    beforeAll(() => {
      ({ totals } = getRun());
    });

    // Fails if the queue counts a delivery as in flight after its consumer
    // finished it, or stops counting one the consumer is working on.
    it("is delivering exactly the messages its consumer is working on", () => {
      const queue = totals.components["orders-queue"];
      const consumer = totals.components["fn-writer"];
      if (queue === undefined || consumer === undefined) throw new Error();
      const delivering =
        queue.completed - queue.asyncSucceeded - queue.queueDepth;
      // fn-writer is called only by the queue's deliveries.
      expect(delivering).toBe(consumer.inProgress + consumer.queueDepth);
      expect(delivering).toBeGreaterThan(0);
    });

    // Fails if SQS stops counting a delivery against its consumer limit while
    // the delivery is in flight.
    it("holds a consumer slot for each message being delivered", () => {
      const queue = componentIn(totals, "orders-queue");
      const delivering =
        queue.completed - queue.asyncSucceeded - queue.queueDepth;
      expect(limitIn(queue, "consumerConcurrency").current).toBe(delivering);
      expect(delivering).toBeGreaterThan(0);
    });
  });
}

// findings.md §1.8: Template B's lunch rush with orders-db cut to 10
// connections. No shipped run has a failed delivery, so this variant is the
// one that gives the failed-delivery counts something to reconcile.
/** Checks the failed-delivery counts, in Template B's lunch rush at seed 42. */
export function describeFailedDeliveriesReconcile(getRun: RunGetter): void {
  describe("template-b's failed deliveries, with 10 database connections", () => {
    let project: Project;
    let run: TemplateRun;
    let totals: MetricsSnapshot;
    let snapshots: readonly MetricsSnapshot[];
    beforeAll(() => {
      run = getRun();
      ({ project, totals, snapshots } = run);
    });

    // Fails if a failed delivery is counted in asyncFailed without its cause,
    // or if the totals stop adding up the windows' causes.
    it("adds up each component's failed deliveries by cause to asyncFailed", () => {
      for (const snapshot of [...snapshots, totals]) {
        for (const [id, m] of Object.entries(snapshot.components)) {
          const byCause = Object.values(m.asyncFailures).reduce(
            (n, failed) => n + failed,
            0,
          );
          expect(byCause, `${id} at ${String(snapshot.endMs)} ms`).toBe(
            m.asyncFailed,
          );
        }
      }
      expect(componentIn(totals, "orders-queue").asyncFailed).toBeGreaterThan(
        0,
      );
    });

    // Fails if the engine stops passing the failure that ended a delivery to
    // the observer, or passes the failure of the queue's own step instead of
    // the call that was refused.
    it("traces every failed delivery to orders-db's refusals", () => {
      expect(componentIn(totals, "orders-queue").asyncFailures).toEqual({
        "orders-db: too-many-connections": 90,
      });
    });

    // Fails if the failed-deliveries finding's attempts don't add up, or
    // quote other counts than the totals: attempts (fn-writer's arrivals) =
    // delivered + failed + being delivered, and messages accepted = delivered
    // + waiting + being delivered (findings.md §1.8.6). "Being delivered" is
    // the consumers' slots held, so the second sum is a check, not a
    // remainder.
    it("reconciles the failed-deliveries finding's attempts with the totals", () => {
      const soFar = { project, workloadId: "lunch-rush", snapshots };
      const findings = findRun(soFar, createDetectors()).findings;
      const finding = findings
        .map((n) => n.finding)
        .find((f) => f.key.kind === FAILED_DELIVERIES);
      const quoted = (what: string): number => evidenceValue(finding, what);
      const queue = componentIn(totals, "orders-queue");
      const delivered = quoted("orders-queue: deliveries (asyncSucceeded)");
      const failed = quoted("orders-queue: failed deliveries (asyncFailed)");
      const beingDelivered = quoted("orders-queue: being delivered");
      const waiting = quoted("orders-queue: queueDepth");
      expect([delivered, failed, waiting]).toEqual([
        queue.asyncSucceeded,
        queue.asyncFailed,
        queue.queueDepth,
      ]);
      expect(delivered + failed + beingDelivered).toBe(
        componentIn(totals, "fn-writer").arrivals,
      );
      expect(delivered + waiting + beingDelivered).toBe(queue.completed);
      expect(failed).toBe(90);
    });

    // Fails if the Components table stops listing a component's failed
    // deliveries by cause after its "async failed" count.
    it("prints orders-queue's failed deliveries by cause in the report", () => {
      const workload = project.workloads.find((w) => w.id === "lunch-rush");
      if (workload === undefined)
        throw new Error("template-b has no lunch-rush");
      expect(formatReport({ project, workload, run, registry })).toContain(
        "async failed=90 (orders-db: too-many-connections 90)",
      );
    });

    // Fails if any part of the report reads a component's ID where it should
    // read its name: a finding or fix, a table cell, a failure cause, or a
    // per-second column header. The template's names equal its IDs, so the
    // names here are made to differ. A fix's evidence may still cite the
    // template's own component ("Template B's orders-db"): that's prose about
    // the run that proved the fix, not a component of this project.
    it("shows every component by its name, never by its ID", () => {
      const workload = project.workloads.find((w) => w.id === "lunch-rush");
      if (workload === undefined)
        throw new Error("template-b has no lunch-rush");
      const { components } = project.architecture;
      const renamed: Project = {
        ...project,
        architecture: {
          ...project.architecture,
          components: components.map((c) => ({
            ...c,
            name: c.id.toUpperCase(),
          })),
        },
      };
      const report = formatReport({
        project: renamed,
        workload,
        run,
        registry,
      });
      const shownAt = (id: string) =>
        new RegExp(`(^|[^\\w-])(?<!Template B's )${id}($|[^\\w-])`);
      const shown = components
        .map((c) => c.id)
        .filter((id) => shownAt(id).test(report));
      expect(shown).toEqual([]);
      expect(report).toContain("ORDERS-DB: too-many-connections");
    });
  });
}

/** The value of the finding's evidence whose description starts with `what`. */
function evidenceValue(finding: Finding | undefined, what: string): number {
  const found = finding?.evidence.find((e) => e.what.startsWith(what));
  if (found === undefined) throw new Error(`No evidence for "${what}"`);
  return found.value;
}

/** The Caches table's columns, by header, for the report's one cache. */
type PrintedCache = Readonly<Record<string, string>>;

/** Reads the Caches table's first row back from the report, by header. */
function printedCacheRow(report: string): PrintedCache {
  const lines = report.slice(report.indexOf("Caches\n")).split("\n");
  const cells = (line: string | undefined) =>
    (line ?? "").trim().split(/ {2,}/);
  const headers = cells(lines[2]);
  const values = cells(lines[4]);
  return Object.fromEntries(headers.map((h, i) => [h, values[i] ?? ""]));
}

/** A cache's counts, summed over the snapshots. */
type CacheCounts = Pick<CacheMetrics, "lookups" | "hits" | "misses">;

const printed = (row: PrintedCache, header: string) =>
  Number((row[header] ?? "").replaceAll(",", ""));

/**
 * The Caches table's sums, checked against the snapshots' counts and the
 * lookup events the engine emitted, so a formatting or counting bug fails.
 * Runs the fake cached project (ADR-0028): a 1 s TTL over 20 s, so cold,
 * expired, and in-flight misses all happen. Template C's caches are off as
 * shipped, and its cache-on variant's 120 s TTL outlasts its 60 s lunch
 * rush, so none of its misses expire.
 */
export function describeCacheReconciles(): void {
  describe("the Caches table", () => {
    const lookups: CacheLookupEvent[] = [];
    let row: PrintedCache;
    let summed: CacheCounts;
    beforeAll(() => {
      const project = cachedProject({
        cache: { ttlSeconds: 1, hitRatio: 0.5 },
      });
      const run = simulateWithMetrics({
        project,
        workloadId: "load",
        registry: cachedRegistry,
        observer: (e) => {
          if (e.kind === "cache-lookup") lookups.push(e);
        },
      });
      const [workload] = project.workloads;
      if (workload === undefined) throw new Error("No workload");
      row = printedCacheRow(
        formatReport({ project, workload, run, registry: cachedRegistry }),
      );
      const windows = run.snapshots.map((s) => cacheIn(s, "guarded"));
      summed = {
        lookups: sum(windows.map((c) => c.lookups)),
        hits: sum(windows.map((c) => c.hits)),
        misses: sum(windows.map((c) => c.misses)),
      };
    });

    // Fails if the run has no miss of some cause, so the checks below
    // can't tell the causes apart.
    it("has misses of every cause, so the checks below mean something", () => {
      for (const header of ["cold", "expired", "in flight"])
        expect(printed(row, header), header).toBeGreaterThan(0);
    });

    // Fails if the printed lookups, hits, or misses come from anything but
    // the run's counts (the last second's, say), or hits + misses doesn't
    // add up to lookups.
    it("prints hits + misses = lookups, as the snapshots and the lookup events count them", () => {
      const hits = lookups.filter((e) => e.hit).length;
      expect(printed(row, "lookups")).toBe(lookups.length);
      expect(printed(row, "hits")).toBe(hits);
      expect(printed(row, "misses")).toBe(lookups.length - hits);
      expect(printed(row, "hits") + printed(row, "misses")).toBe(
        printed(row, "lookups"),
      );
      expect(summed).toEqual({
        lookups: printed(row, "lookups"),
        hits: printed(row, "hits"),
        misses: printed(row, "misses"),
      });
    });

    // Fails if a miss cause is printed in another's column, or the causes
    // don't add up to the misses.
    it("prints cold + expired + in flight = misses, as the lookup events' causes count them", () => {
      const missed = (cause: string) =>
        lookups.filter((e) => !e.hit && e.miss === cause).length;
      expect(printed(row, "cold")).toBe(missed("cold"));
      expect(printed(row, "expired")).toBe(missed("expired"));
      expect(printed(row, "in flight")).toBe(missed("in-flight"));
      expect(
        printed(row, "cold") +
          printed(row, "expired") +
          printed(row, "in flight"),
      ).toBe(printed(row, "misses"));
    });
  });
}

/**
 * Failures by cause, with authorizer failures among them (ADR-0029
 * decision 2.3): each failed request is counted once, under a cause that
 * names the calling component and, in brackets, the authorizer's failure.
 * Runs the fake authorizer project, since no template has an authorizer:
 * the authorizer and the handler share four slots of concurrency, so both
 * are throttled, and the API fails requests both ways.
 */
export function describeAuthorizerFailuresReconcile(): void {
  describe("failures by cause, with authorizer failures", () => {
    let snapshots: readonly MetricsSnapshot[];
    beforeAll(() => {
      const project = authorizerProject(
        apiCalling(
          { ...LAMBDA_AUTHORIZER, calls: [IS_AUTHORIZED_WITH_TOKEN] },
          HANDLER,
        ),
        {
          requestsPerSec: 40,
          accountGroups: [
            {
              id: "one",
              name: "One",
              componentIds: ["auth-fn", "handler"],
              quotas: { lambda: { concurrency: 4 } },
            },
          ],
        },
      );
      ({ snapshots } = simulateWithMetrics({
        project,
        workloadId: "load",
        registry: authorizerRegistry(),
      }));
    });
    const causesIn = (s: MetricsSnapshot | undefined) =>
      Object.keys(s?.workflows.w?.failures ?? {});

    // Fails if the run has no authorizer failure, or nothing else, so the
    // check below can't tell a cause with a cause from one without.
    it("fails requests at the authorizer and at the handler, so the check below means something", () => {
      const causes = new Set(snapshots.flatMap(causesIn));
      expect(causes).toContain("api: authorizer-failed (auth-fn: throttled)");
      expect(causes).toContain("handler: throttled");
    });

    // Fails if a failed authorizer is counted under two causes (its own
    // and the API's), or under none, so a second's causes no longer add up
    // to its failed requests.
    it("adds up each second's failures by cause to its failed requests", () => {
      for (const [index, s] of snapshots.entries()) {
        const w = s.workflows.w;
        if (w === undefined) throw new Error("No workflow w");
        expect(sum(Object.values(w.failures)), String(index)).toBe(w.failed);
      }
    });
  });
}

/**
 * Failures by cause, with denies among them (ADR-0029 decision 2.2): each
 * denied request is counted once, under its calling component's `denied`.
 * Runs the fake cached project with the test denier as `pool`'s
 * authorizer step, since nothing real denies: half its lookups hit, so
 * denies come from the cache as well as from the denier.
 */
export function describeDeniesReconcile(): void {
  describe("failures by cause, with denies", () => {
    let snapshots: readonly MetricsSnapshot[];
    let hits = 0;
    beforeAll(() => {
      ({ snapshots } = simulateWithMetrics({
        project: cachedProject({
          cache: { ttlSeconds: 1, hitRatio: 0.5 },
          target: "denier",
        }),
        workloadId: "load",
        registry: cachedRegistry,
        observer: (e) => {
          if (e.kind === "cache-lookup" && e.hit) hits++;
        },
      }));
    });
    const causesIn = (s: MetricsSnapshot) =>
      Object.keys(s.workflows.main?.failures ?? {});

    // Fails if the run has no deny, or none from the cache, so the check
    // below doesn't cover a deny either way.
    it("denies requests at the denier and from the cache, so the check below means something", () => {
      expect(new Set(snapshots.flatMap(causesIn))).toEqual(
        new Set(["pool: denied"]),
      );
      expect(hits).toBeGreaterThan(0);
    });

    // Guards the sum while denies are present; no change in the deny path
    // can break it, since a request is counted failed only with its failure.
    // Fails if `WorkflowTally.finish` (workflow-tally.ts) counts a failed
    // request without recording its cause, so the denied requests' seconds
    // have more failed requests than causes.
    it("adds up each second's failures by cause to its failed requests", () => {
      for (const [index, s] of snapshots.entries()) {
        const w = s.workflows.main;
        if (w === undefined) throw new Error("No workflow main");
        expect(sum(Object.values(w.failures)), String(index)).toBe(w.failed);
      }
      expect(
        sum(snapshots.map((s) => s.workflows.main?.failed ?? 0)),
      ).toBeGreaterThan(0);
    });
  });
}
