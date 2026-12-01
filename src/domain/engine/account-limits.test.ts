import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../components/aws";
import { lambdaDefinition } from "../components/aws/lambda";
import type { Effect } from "../components/component-behavior";
import {
  IMPLICIT_ACCOUNT_ID,
  type AccountGroup,
  type Component,
  type Project,
  type Workload,
} from "../model/project";
import { SeededRandom } from "../random/seeded-random";
import { buildTopology } from "./project-topology";
import type { Visit } from "./runtime-records";

// Lambda functions share their account's concurrency and request rate
// (ADR-0027 decision 3), through the topology's shared state. These tests
// drive the built behaviors directly, as the engine does, so they show
// what's shared without a run's timing.

const registry = createAwsComponentRegistry();

const fn = (id: string): Component => ({
  id,
  type: "lambda",
  name: id,
  config: lambdaDefinition.defaultConfig,
});

/** An account group for these functions, with Lambda's concurrency quota. */
const account = (
  id: string,
  componentIds: string[],
  concurrency?: number,
): AccountGroup => ({
  id,
  name: id,
  componentIds,
  quotas: concurrency === undefined ? {} : { lambda: { concurrency } },
});

const noWork: Workload = {
  id: "none",
  name: "None",
  durationMs: 1_000,
  seed: 1,
  mix: [],
  profile: [],
};

function topologyOf(ids: string[], accountGroups: AccountGroup[]) {
  const project: Project = {
    id: "p",
    name: "P",
    architecture: { components: ids.map(fn), edges: [], accountGroups },
    workflows: [],
    workloads: [noWork],
  };
  return buildTopology({
    project,
    registry,
    random: () => new SeededRandom(1),
    workload: noWork,
  });
}

/** What the engine passes a behavior as a request: Lambda never looks inside. */
const request = (n: number): Visit => ({ n }) as unknown as Visit;

/** The functions to call, and what each call returned. */
function invoker(ids: string[], accountGroups: AccountGroup[]) {
  const topology = topologyOf(ids, accountGroups);
  let next = 0;
  /** Invokes the function at time 0; the invocation stays running. */
  const invoke = (id: string): Effect<Visit>[] =>
    topology.component(id).behavior.arrive({
      request: request(next++),
      action: "invoke",
      settings: {},
      nowMs: 0,
    });
  /** Invokes the function and, if it's admitted, finishes it at the same instant. */
  const invokeAndFinish = (id: string): Effect<Visit>[] => {
    const effects = invoke(id);
    for (const effect of effects) {
      if (effect.kind === "started") {
        topology
          .component(id)
          .behavior.finish({ request: effect.request, nowMs: 0 });
      }
    }
    return effects;
  };
  return { topology, invoke, invokeAndFinish };
}

const kinds = (effects: Effect<Visit>[]) => effects.map((e) => e.kind);

describe("account limits in the engine", () => {
  // Fails if each function gets its own concurrency, or the account's pool
  // isn't what a function's invocation takes a slot from.
  it("shares an account group's concurrency between its functions", () => {
    const { invoke } = invoker(["a", "b"], [account("g", ["a", "b"], 2)]);

    expect(kinds(invoke("a"))).toEqual(["started"]);
    expect(kinds(invoke("a"))).toEqual(["started"]);

    // One function holds both slots, so the other is throttled.
    expect(invoke("b")).toMatchObject([
      { kind: "rejected", reason: "throttled" },
    ]);
  });

  // Fails if a function's finish doesn't give its slot back to the pool.
  it("frees a slot when an invocation finishes", () => {
    const { invoke, topology } = invoker(
      ["a", "b"],
      [account("g", ["a", "b"], 1)],
    );
    const [started] = invoke("a");
    expect(started?.kind).toBe("started");
    expect(kinds(invoke("b"))).toEqual(["rejected"]);

    if (started?.kind !== "started") return;
    topology
      .component("a")
      .behavior.finish({ request: started.request, nowMs: 5 });

    expect(kinds(invoke("b"))).toEqual(["started"]);
  });

  // Fails if account groups share a pool, or the quotas of one group reach
  // another's functions.
  it("keeps separate account groups apart", () => {
    const { invoke } = invoker(
      ["a", "b"],
      [account("g1", ["a"], 2), account("g2", ["b"], 2)],
    );

    invoke("a");
    invoke("a");

    expect(kinds(invoke("a"))).toEqual(["rejected"]);
    expect(kinds(invoke("b"))).toEqual(["started"]);
    expect(kinds(invoke("b"))).toEqual(["started"]);
    expect(kinds(invoke("b"))).toEqual(["rejected"]);
  });

  // Fails if functions in no group don't share one account at Lambda's
  // default concurrency (1,000), or a group's quota reaches them.
  it("puts functions in no account group in one implicit account", () => {
    const { invoke, topology } = invoker(
      ["a", "b", "c"],
      [account("g", ["c"], 1)],
    );

    for (let n = 0; n < 1_000; n++) invoke("a");

    expect(kinds(invoke("b"))).toEqual(["rejected"]);
    expect(kinds(invoke("c"))).toEqual(["started"]);
    expect(topology.accountLimits.map((l) => [l.accountId, l.type])).toEqual([
      ["g", "lambda"],
      [IMPLICIT_ACCOUNT_ID, "lambda"],
    ]);
  });

  // Fails if the request rate is per function, or isn't 10 × the account's
  // concurrency: with a concurrency of 2 the account allows 20 invocations
  // in a second, however many functions make them, and none of them holds
  // a slot while it does.
  it("shares the account's request rate, 10 × its concurrency", () => {
    const { invokeAndFinish } = invoker(
      ["a", "b", "c"],
      [account("g", ["a", "b"], 2), account("other", ["c"], 2)],
    );

    for (let n = 0; n < 10; n++) {
      expect(kinds(invokeAndFinish("a"))).toEqual(["started"]);
      expect(kinds(invokeAndFinish("b"))).toEqual(["started"]);
    }

    // 20 tokens are gone, and no slot is held.
    expect(kinds(invokeAndFinish("a"))).toEqual(["rejected"]);
    expect(kinds(invokeAndFinish("b"))).toEqual(["rejected"]);
    // Another account's bucket is its own.
    expect(kinds(invokeAndFinish("c"))).toEqual(["started"]);
  });

  // Fails if the engine builds a state for a type that declares no account
  // limits, or reports a shared limit once per member.
  it("reports each account's limits once, by type", () => {
    const { topology } = invoker(["a", "b"], [account("g", ["a", "b"])]);

    const [only, ...rest] = topology.accountLimits;
    expect(rest).toEqual([]);
    expect(only?.limits.map((l) => l.name)).toEqual([
      "concurrency",
      "requestRate",
    ]);
  });
});
