import { describe, expect, it } from "vitest";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  COGNITO_AUTHORIZER,
  HANDLER,
  INNER_AUTHORIZER,
  IS_AUTHORIZED_WITH_TOKEN,
  LAMBDA_AUTHORIZER,
  type AuthorizerProjectInput,
} from "../components/testing/authorizer-project";
import type { Step } from "../model/project";
import { CauseCounts } from "../metrics/cause-counts";
import { simulate } from "./create-simulation";
import type { Failure, SimulationEvent } from "./simulation-events";

// An API's first call is its authorizer step (ADR-0029): a Lambda it
// invokes, which calls Verified Permissions, or a Cognito pool whose tokens
// the API checks itself. Then its handler, which reads a table.

/** What a run did, counted from its events. */
interface AuthorizerRun {
  readonly events: readonly SimulationEvent[];
  readonly arrivalsAt: (componentId: string) => number;
  readonly rejectionsAt: (componentId: string) => number;
  /** Each request's failure, or undefined for a success, in finishing order. */
  readonly outcomes: readonly (Failure | undefined)[];
  readonly latenciesMs: readonly number[];
}

function run(root: Step, input: AuthorizerProjectInput = {}): AuthorizerRun {
  const events: SimulationEvent[] = [];
  simulate({
    project: authorizerProject(root, input),
    workloadId: "load",
    registry: authorizerRegistry(),
    observer: (event) => events.push(event),
  });
  const finished = events.filter((e) => e.kind === "workflow-finished");
  const countAt = (kind: string) => (componentId: string) =>
    events.filter(
      (e) =>
        e.kind === kind && "componentId" in e && e.componentId === componentId,
    ).length;
  return {
    events,
    arrivalsAt: countAt("component-arrived"),
    rejectionsAt: countAt("component-rejected"),
    outcomes: finished.map((e) => e.failure),
    latenciesMs: finished.map((e) => e.latencyMs),
  };
}

/** Whether `n` is in `[low, high]`. */
const between = (n: number, [low, high]: readonly [number, number]) =>
  n >= low && n <= high;

/** `auth-fn · invoke` as an authorizer that asks Verified Permissions. */
const AVP_AUTHORIZER: Step = {
  ...LAMBDA_AUTHORIZER,
  calls: [IS_AUTHORIZED_WITH_TOKEN],
};

/** Every invocation of `id` is throttled. */
const throttling = (id: string): AuthorizerProjectInput => ({
  configs: { [id]: { reservedConcurrency: 0 } },
});

describe("an authorizer step in a run", () => {
  // Fails if the authorizer Lambda doesn't take from its account's
  // concurrency: then the handler is refused no more often in a shared
  // account than in an account of its own.
  it("shares its account's concurrency with the handler it guards", () => {
    const root = apiCalling(LAMBDA_AUTHORIZER, HANDLER);
    const group = (id: string, componentIds: string[]) => ({
      id,
      name: id,
      componentIds,
      quotas: { lambda: { concurrency: 4 } },
    });
    const load = { requestsPerSec: 40 };
    const shared = run(root, {
      ...load,
      accountGroups: [group("one", ["auth-fn", "handler"])],
    });
    const apart = run(root, {
      ...load,
      accountGroups: [group("a", ["auth-fn"]), group("b", ["handler"])],
    });

    expect(shared.rejectionsAt("handler")).toBeGreaterThan(
      apart.rejectionsAt("handler"),
    );
  });

  // Fails if a failed authorizer step lets the API carry on to its
  // handler, or fails the request at the authorizer rather than at the API
  // with the authorizer's failure as its cause.
  it("fails the request at the API as authorizer-failed, with the throttle as its cause, and never reaches the handler", () => {
    const counts = run(
      apiCalling(LAMBDA_AUTHORIZER, HANDLER),
      throttling("auth-fn"),
    );

    expect(counts.outcomes.length).toBeGreaterThan(0);
    expect(new Set(counts.outcomes.map((f) => JSON.stringify(f)))).toEqual(
      new Set([
        JSON.stringify({
          componentId: "api",
          reason: "authorizer-failed",
          cause: { componentId: "auth-fn", reason: "throttled" },
        }),
      ]),
    );
    expect(counts.arrivalsAt("handler")).toBe(0);
  });

  // Fails if a cause nests: the authorizer's own authorizer-failed would be
  // the API's cause, and the key would have two levels of brackets.
  it("gives the innermost failure as the cause of a nested authorizer's failure, under a key of one level", () => {
    const nested: Step = {
      ...LAMBDA_AUTHORIZER,
      calls: [INNER_AUTHORIZER, IS_AUTHORIZED_WITH_TOKEN],
    };
    const counts = run(apiCalling(nested, HANDLER), throttling("inner-auth"));
    const failure = counts.outcomes[0];
    const keys = new CauseCounts();
    if (failure !== undefined) keys.record(failure);

    expect(failure?.cause).toEqual({
      componentId: "inner-auth",
      reason: "throttled",
    });
    expect(Object.keys(keys.toRecord())).toEqual([
      "api: authorizer-failed (inner-auth: throttled)",
    ]);
    expect(counts.arrivalsAt("policies")).toBe(0);
  });

  // Fails if a token check sends a request to the pool, or adds latency to
  // the request: the same seed then gives different latencies.
  it("checks a Cognito token without reaching the pool, and adds no latency", () => {
    const checked = run(apiCalling(COGNITO_AUTHORIZER, HANDLER));
    const without = run(apiCalling(HANDLER));

    expect(checked.arrivalsAt("pool")).toBe(0);
    expect(checked.latenciesMs.length).toBeGreaterThan(0);
    expect(checked.latenciesMs).toEqual(without.latenciesMs);
    expect(checked.outcomes.every((f) => f === undefined)).toBe(true);
  });
});

describe("an authorizer step behind the API's cache", () => {
  const cached = (authorizer: Step, hitRatio: number): Step =>
    apiCalling(
      { ...authorizer, cache: { ownerId: "api", ttlSeconds: 300, hitRatio } },
      HANDLER,
    );
  const lookups = (counts: AuthorizerRun) =>
    counts.events.filter((e) => e.kind === "cache-lookup");

  // Fails if a hit still invokes the authorizer or its Verified Permissions
  // call, or stops the API before its handler.
  it("skips the authorizer Lambda and its Verified Permissions call on a hit, and still runs the handler", () => {
    const counts = run(cached(AVP_AUTHORIZER, 0.8));
    const misses = lookups(counts).filter((e) => !e.hit).length;

    expect(lookups(counts).length - misses).toBeGreaterThan(0);
    expect(counts.arrivalsAt("auth-fn")).toBe(misses);
    // Within a few: a request still in flight when the run ends hasn't
    // made its next call yet.
    const near = (n: number) => [n - 3, n] as const;
    expect(between(counts.arrivalsAt("policies"), near(misses))).toBe(true);
    const all = lookups(counts).length;
    expect(between(counts.arrivalsAt("handler"), near(all))).toBe(true);
  });

  // Fails if a failed authorization stores an entry: a later lookup for the
  // key would hit, or miss as expired, instead of missing again.
  it("stores nothing for a failed authorization", () => {
    const counts = run(cached(AVP_AUTHORIZER, 0.8), throttling("auth-fn"));

    expect(lookups(counts).length).toBeGreaterThan(0);
    expect(lookups(counts).every((e) => !e.hit)).toBe(true);
    expect(lookups(counts).some((e) => !e.hit && e.miss === "expired")).toBe(
      false,
    );
    expect(counts.arrivalsAt("handler")).toBe(0);
  });
});
