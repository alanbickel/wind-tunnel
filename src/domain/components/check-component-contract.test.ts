import { describe, expect, it } from "vitest";
import { checkComponentContract } from "./check-component-contract";
import { checkAccountSharing } from "./contract-sharing-checks";
import type { EdgeSettings } from "../model/edge-settings";
import type {
  ComponentBehavior,
  DispatchFinishedInput,
  Effect,
  LimitGauge,
  RefuseWhenFull,
  WhenFull,
} from "./component-behavior";
import type { BuildContext, ComponentDefinition } from "./component-definition";
import type { ErrorKind } from "./error-kind";
import {
  concurrencyGauge,
  rateGauge,
  type ConcurrencySource,
  type RateSource,
} from "./limit-gauges";
import { z } from "zod";
import {
  denierDefinition,
  itemStoreDefinition,
  refuserDefinition,
  itemStoreReadSettings,
  messageQueueDefinition,
  workerPoolAccountLimits,
  workerPoolDefinition,
  workerPoolQuotas,
} from "./testing/fake-definitions";
import { workerPoolAccount } from "./testing/worker-pool-behavior";

type Behavior = ComponentBehavior<number>;

/**
 * Copies `base`, replacing parts of the behavior it builds, to make a
 * deliberately broken definition. Gauges are read through getters so the
 * replacements stay live.
 */
function broken<Config>(
  base: ComponentDefinition<Config>,
  patch: (behavior: Behavior) => Partial<Behavior>,
  overrides: Partial<ComponentDefinition<Config>> = {},
): ComponentDefinition<Config> {
  return {
    ...base,
    ...overrides,
    build<T>(config: Config, context: BuildContext) {
      const inner = base.build<number>(config, context);
      const p = patch(inner);
      const dispatchFinished =
        p.dispatchFinished ??
        (inner.dispatchFinished === undefined
          ? undefined
          : (input: DispatchFinishedInput<number>) =>
              inner.dispatchFinished?.(input) ?? []);
      const behavior: Behavior = {
        arrive: p.arrive ?? ((input) => inner.arrive(input)),
        finish: p.finish ?? ((input) => inner.finish(input)),
        ...(dispatchFinished === undefined ? {} : { dispatchFinished }),
        get inProgress() {
          return p.inProgress ?? inner.inProgress;
        },
        get queueDepth() {
          return p.queueDepth ?? inner.queueDepth;
        },
        get gauges() {
          return p.gauges ?? inner.gauges;
        },
        get counters() {
          return p.counters ?? inner.counters;
        },
        get limits() {
          return p.limits ?? inner.limits;
        },
      };
      // The checker always uses number tokens, so T is number here.
      return behavior as unknown as ComponentBehavior<T>;
    },
  };
}

/** The behavior's work in progress, against a limit of 1. */
const overOne = (b: Behavior): ConcurrencySource => ({
  limit: 1,
  get inUse() {
    return b.inProgress;
  },
});

/** A rate limit of 1 per second whose `taken` is `read()`. */
interface FakeRate {
  readonly burst: number;
  readonly read: () => number;
  /** Tokens left; a full bucket if omitted. */
  readonly left?: () => number;
  /** Requests refused since the start; none if omitted. */
  readonly refused?: () => number;
}

const rateTaking = ({ burst, read, left, refused }: FakeRate): RateSource => ({
  ratePerSec: 1,
  burst,
  available: () => left?.() ?? burst,
  get taken() {
    return read();
  },
  get refused() {
    return refused?.() ?? 0;
  },
});

const QUEUE_FULL: RefuseWhenFull = { kind: "refuse", reason: "queue-full" };
const WAIT_IN_LINE: WhenFull = { kind: "wait", holds: "waitLine" };

/** What the worker pool's two limits declare, and the wait line's size. */
interface PoolLimitsInput {
  readonly workers: WhenFull;
  readonly waitLine: WhenFull;
  /** The default config's 8 if omitted. */
  readonly waitLineLimit?: number;
}

/**
 * The default worker pool's limits, read live from `b`, with their
 * declarations replaced.
 */
const poolLimits = (
  b: Behavior,
  { workers, waitLine, waitLineLimit = 8 }: PoolLimitsInput,
): LimitGauge[] => [
  concurrencyGauge({
    name: "workers",
    whenFull: workers,
    source: {
      limit: 4,
      get inUse() {
        return b.inProgress;
      },
    },
  }),
  concurrencyGauge({
    name: "waitLine",
    whenFull: waitLine,
    source: {
      limit: waitLineLimit,
      get inUse() {
        return b.queueDepth;
      },
    },
  }),
];

/**
 * Quotas the worker pool's sharing check can fill: its own limits hold at
 * most 12 requests, fewer than the account's default.
 */
const SMALL_ACCOUNT = { accountWorkers: 2 };

const firstViolation = <C>(definition: ComponentDefinition<C>) =>
  checkComponentContract(definition, { sharingQuotas: SMALL_ACCOUNT })
    .violations[0] ?? "(none)";

describe("checkComponentContract", () => {
  it("passes a correct worker pool, and the scenario reaches every outcome", () => {
    const report = checkComponentContract(workerPoolDefinition, {
      sharingQuotas: SMALL_ACCOUNT,
    });
    expect(report.violations).toEqual([]);
    expect(report.stats.started).toBeGreaterThan(0);
    expect(report.stats.queued).toBeGreaterThan(0);
    expect(report.stats.rejected).toBeGreaterThan(0);
  });

  // Fails if the contract rejects a non-retryable reason or a rejection no
  // limit explains: make checkRejectionReasons flag "non-retryable", which
  // turns the invalid case red on violations.
  it.each(["invalid", "busy"] as const)(
    "passes a type that rejects every request as %s",
    (reason) => {
      const report = checkComponentContract(refuserDefinition, {
        config: { reason },
      });
      expect(report.violations).toEqual([]);
      expect(report.stats.rejected).toBeGreaterThan(0);
    },
  );

  // Fails if the contract flags a deny from a type that declares an
  // authorizer the engine sends requests to, or a deny returned with the
  // `started` it comes with.
  it("passes a type that denies every request it starts", () => {
    const report = checkComponentContract(denierDefinition);
    expect(report.violations).toEqual([]);
    expect(report.stats.started).toBeGreaterThan(0);
  });

  // Fails if the contract lets a type deny without declaring an authorizer
  // the engine sends requests to.
  it.each([
    ["no authorizer", { authorizer: undefined }],
    [
      "an authorizer checked by its caller",
      { authorizer: { action: "invoke", checkedByCaller: true } },
    ],
  ] as const)("flags a deny from a type with %s", (_name, overrides) => {
    const def = { ...denierDefinition, ...overrides };
    expect(firstViolation(def)).toContain("denied, but the definition");
  });

  // Fails if the harness stops sending a read's default settings, so the store's read times are NaN.
  it("passes a type whose reads take request settings, sending their defaults", () => {
    const report = checkComponentContract(itemStoreDefinition);
    expect(report.violations).toEqual([]);
    expect(report.stats.started).toBeGreaterThan(0);
  });

  // Fails if the harness stops sending the input's request settings, so no
  // read is for the 400 KB item this store refuses with a reason it
  // doesn't list.
  it("sends the input's request settings besides the defaults", () => {
    const def = broken(itemStoreDefinition, (b) => ({
      arrive: (input): Effect<number>[] =>
        input.settings.itemSizeKb === 400
          ? [{ kind: "rejected", request: input.request, reason: "too-big" }]
          : b.arrive(input),
    }));
    const report = checkComponentContract(def, {
      requestSettings: { read: [{ itemSizeKb: 400 }] },
    });
    expect(report.violations[0]).toMatch(/rejected as "too-big"/);
  });

  it("passes a correct queue, including redelivery after failures", () => {
    const report = checkComponentContract(messageQueueDefinition);
    expect(report.violations).toEqual([]);
    expect(report.stats.dispatched).toBeGreaterThan(report.stats.started);
  });

  // Fails if the contract requires every rejection to come from a limit:
  // here no limit declares queue-full, so the pool's rejections stand for
  // a reason with no limit behind it, such as a failed validation.
  it("passes rejections for a listed reason that no limit declares", () => {
    const def = broken(
      workerPoolDefinition,
      (b) => ({
        limits: poolLimits(b, {
          workers: { kind: "wait", holds: undefined },
          waitLine: { kind: "refuse", reason: "line-full" },
        }),
      }),
      {
        rejectionReasons: {
          "queue-full": "throttling",
          "account-full": "throttling",
          "line-full": "transient",
        },
      },
    );
    const report = checkComponentContract(def, {
      sharingQuotas: SMALL_ACCOUNT,
    });
    expect(report.violations).toEqual([]);
    expect(report.stats.rejected).toBeGreaterThan(0);
  });

  describe("catches broken definitions", () => {
    it("an arrival with no outcome", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        arrive: (input) => b.arrive(input).filter((e) => e.kind !== "rejected"),
      }));
      expect(firstViolation(def)).toMatch(/gave no outcome/);
    });

    it("a request started twice", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        arrive: (input) => [...b.arrive(input), ...b.arrive(input)],
      }));
      expect(firstViolation(def)).toMatch(/started while started/);
    });

    it("a queued request that is never started", () => {
      // Releases the slot but drops the waiter it was handed.
      const def = broken(workerPoolDefinition, (b) => ({
        finish: (input) => {
          b.finish(input);
          return [];
        },
      }));
      expect(
        checkComponentContract(def, {
          sharingQuotas: SMALL_ACCOUNT,
        }).violations.join("\n"),
      ).toMatch(/inProgress is|queued but never started/);
    });

    it("a gauge that disagrees with the effects", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        get inProgress() {
          return b.queueDepth;
        },
      }));
      expect(firstViolation(def)).toMatch(
        /inProgress is 0; the effects imply 1/,
      );
    });

    it("a counter that goes down", () => {
      const definition = broken(workerPoolDefinition, (b) => ({
        get counters() {
          return { busy: b.inProgress };
        },
      }));
      expect(firstViolation(definition)).toMatch(/counter busy went from/);
    });

    it("a gauge that isn't a number", () => {
      const definition = broken(workerPoolDefinition, () => ({
        gauges: { broken: Number.NaN },
      }));
      expect(firstViolation(definition)).toMatch(/gauge broken is NaN/);
    });

    // Fails if the contract stops comparing a concurrency limit's use to its limit.
    it("a concurrency limit used beyond its limit", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        limits: [
          concurrencyGauge({
            name: "workers",
            whenFull: WAIT_IN_LINE,
            source: overOne(b),
          }),
          ...(b.limits ?? []).slice(1),
        ],
      }));
      expect(firstViolation(def)).toMatch(
        /limit workers has 2 in use out of 1/,
      );
    });

    // Fails if the contract stops checking that `taken` never decreases.
    it("a rate limit whose taken count goes down", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        limits: [
          ...(b.limits ?? []),
          rateGauge({
            name: "rate",
            whenFull: QUEUE_FULL,
            source: rateTaking({ burst: 1_000, read: () => b.inProgress }),
          }),
        ],
      }));
      expect(firstViolation(def)).toMatch(
        /limit rate taken went from \d+ to \d+/,
      );
    });

    // Fails if the contract stops bounding `taken` by the burst and the rate.
    it("a rate limit that takes more than its burst and rate allow", () => {
      let reads = 0;
      const def = broken(workerPoolDefinition, (b) => ({
        limits: [
          ...(b.limits ?? []),
          rateGauge({
            name: "rate",
            whenFull: QUEUE_FULL,
            source: rateTaking({ burst: 1, read: () => ++reads }),
          }),
        ],
      }));
      expect(firstViolation(def)).toMatch(
        /limit rate took \d+ tokens by now; its burst and rate allow/,
      );
    });

    // Fails if the contract stops checking the bucket's level against its size.
    it("a rate limit with more tokens left than its bucket holds", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        limits: [
          ...(b.limits ?? []),
          rateGauge({
            name: "rate",
            whenFull: QUEUE_FULL,
            source: rateTaking({
              burst: 1_000,
              read: () => 0,
              left: () => 1_001,
            }),
          }),
        ],
      }));
      expect(firstViolation(def)).toMatch(
        /limit rate has 1001 tokens left of 1000/,
      );
    });

    // Fails if the contract stops comparing each read's limits to the last,
    // or stops reading the account's limits after the member's own.
    it("limits that change between reads", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        get limits() {
          return b.inProgress > 1 ? [] : b.limits;
        },
      }));
      expect(firstViolation(def)).toMatch(
        /limits changed from \[concurrency workers \(waits holding waitLine\), concurrency waitLine \(refuses queue-full\), concurrency accountWorkers \(refuses account-full\)\] to \[concurrency accountWorkers \(refuses account-full\)\]/,
      );
    });

    // Fails if the signature that each read is compared by leaves out
    // `whenFull`.
    it("a limit whose declaration changes between reads", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        get limits() {
          const workers = b.inProgress > 1 ? QUEUE_FULL : WAIT_IN_LINE;
          return poolLimits(b, { workers, waitLine: QUEUE_FULL });
        },
      }));
      expect(firstViolation(def)).toMatch(
        /from \[concurrency workers \(waits holding waitLine\), .*\] to \[concurrency workers \(refuses queue-full\), /,
      );
    });

    // Fails if the contract stops looking up the limit that waiting work
    // holds, or lets a limit hold itself.
    it.each(["queue", "workers"])("waiting that holds %s", (holds) => {
      const def = broken(workerPoolDefinition, (b) => ({
        limits: poolLimits(b, {
          workers: { kind: "wait", holds },
          waitLine: QUEUE_FULL,
        }),
      }));
      expect(firstViolation(def)).toContain(
        `limit workers holds ${holds}, which isn't another of its component's limits.`,
      );
    });

    // Fails if the contract accepts a held limit whatever it does when full.
    it("waiting that holds a limit that doesn't refuse", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        limits: poolLimits(b, {
          workers: WAIT_IN_LINE,
          waitLine: { kind: "wait", holds: undefined },
        }),
      }));
      expect(firstViolation(def)).toMatch(
        /limit workers holds waitLine, which doesn't refuse work/,
      );
    });

    // Fails if the contract stops checking limits' reasons against the
    // definition's `rejectionReasons`.
    it("a refusing limit whose reason the definition doesn't list", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        limits: poolLimits(b, {
          workers: WAIT_IN_LINE,
          waitLine: { kind: "refuse", reason: "line-full" },
        }),
      }));
      expect(firstViolation(def)).toMatch(
        /limit waitLine refuses with "line-full", which rejectionReasons doesn't list/,
      );
    });

    // Fails if the contract stops checking each rejection's reason against
    // the definition's `rejectionReasons`.
    it("a rejection whose reason the definition doesn't list", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        arrive: (input) =>
          b
            .arrive(input)
            .map((e): Effect<number> =>
              e.kind === "rejected" ? { ...e, reason: "line-full" } : e,
            ),
      }));
      expect(firstViolation(def)).toMatch(
        /rejected as "line-full", which rejectionReasons doesn't list/,
      );
    });

    // Fails if the contract stops reserving the engine's timeout reason.
    it("a definition that lists timeout as a rejection reason", () => {
      const def = broken(workerPoolDefinition, () => ({}), {
        rejectionReasons: { "queue-full": "throttling", timeout: "transient" },
      });
      expect(firstViolation(def)).toMatch(
        /rejectionReasons lists "timeout", which the engine reserves/,
      );
    });

    // Fails if the contract stops checking that each reason's kind is an
    // error kind (ADR-0025), so a reason could reach the engine without one.
    it("a rejection reason with no valid error kind", () => {
      const def = broken(workerPoolDefinition, () => ({}), {
        rejectionReasons: { "queue-full": "retry-later" as ErrorKind },
      });
      expect(firstViolation(def)).toMatch(
        /rejectionReasons gives "queue-full" the kind "retry-later", which isn't an error kind/,
      );
    });

    // Fails if the contract stops checking that the declaring concurrency
    // limit is full when it rejects.
    it("a rejection while the concurrency limit declaring it has room", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        limits: poolLimits(b, {
          workers: WAIT_IN_LINE,
          waitLine: QUEUE_FULL,
          waitLineLimit: 9,
        }),
      }));
      expect(firstViolation(def)).toMatch(
        /rejected as "queue-full" while waitLine had room/,
      );
    });

    // Fails if the contract judges a bucket by its level when checking a
    // rejection (this one is empty), or counts a refusal from an earlier
    // call: this bucket refused one before the run, and none since (#314).
    it("a rejection while the bucket declaring it refused nothing", () => {
      const def = broken(workerPoolDefinition, () => ({
        limits: [
          concurrencyGauge({
            name: "workers",
            whenFull: { kind: "wait", holds: undefined },
            source: { limit: 4, inUse: 0 },
          }),
          rateGauge({
            name: "rate",
            whenFull: QUEUE_FULL,
            source: rateTaking({
              burst: 1_000,
              read: () => 0,
              left: () => 0,
              refused: () => 1,
            }),
          }),
        ],
      }));
      expect(firstViolation(def)).toMatch(
        /rejected as "queue-full" while rate had room/,
      );
    });

    // Fails if the contract stops checking that `refused` never decreases.
    it("a rate limit whose refused count goes down", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        limits: [
          ...(b.limits ?? []),
          rateGauge({
            name: "rate",
            whenFull: QUEUE_FULL,
            source: rateTaking({
              burst: 1_000,
              read: () => 0,
              refused: () => b.inProgress,
            }),
          }),
        ],
      }));
      expect(firstViolation(def)).toMatch(
        /limit rate refused went from \d+ to \d+/,
      );
    });

    // Fails if the contract stops looking for limits with the same name.
    it("two limits with the same name", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        limits: [...(b.limits ?? []), ...(b.limits ?? [])],
      }));
      expect(firstViolation(def)).toMatch(
        /limit workers appears more than once/,
      );
    });

    it("a negative service time", () => {
      const def = broken(workerPoolDefinition, (b) => ({
        arrive: (input) =>
          b
            .arrive(input)
            .map((e): Effect<number> =>
              e.kind === "started" ? { ...e, serviceMs: -1 } : e,
            ),
      }));
      expect(firstViolation(def)).toMatch(/invalid serviceMs -1/);
    });

    it("state shared between runs, so the same seed gives different results", () => {
      let builds = 0;
      const def = broken(workerPoolDefinition, (b) => {
        builds++;
        const extraMs = builds;
        return {
          arrive: (input) =>
            b
              .arrive(input)
              .map((e): Effect<number> =>
                e.kind === "started"
                  ? { ...e, serviceMs: e.serviceMs + extraMs }
                  : e,
              ),
        };
      });
      expect(firstViolation(def)).toMatch(/Not deterministic/);
    });

    it("dispatching without deliversAsync", () => {
      const def = broken(messageQueueDefinition, () => ({}), {
        deliversAsync: false,
      });
      expect(firstViolation(def)).toMatch(/doesn't set deliversAsync/);
    });

    it("async work that is dropped instead of redelivered", () => {
      const def = broken(messageQueueDefinition, (b) => ({
        dispatchFinished: (input) =>
          b.dispatchFinished?.({ ...input, succeeded: true }) ?? [],
      }));
      expect(firstViolation(def)).toMatch(
        /queueDepth is|async work never delivered/,
      );
    });

    it("an invalid defaultConfig", () => {
      const def = {
        ...workerPoolDefinition,
        defaultConfig: { ...workerPoolDefinition.defaultConfig, workers: 0 },
      };
      expect(firstViolation(def)).toMatch(/defaultConfig/);
    });

    // Fails if checkDefinition stops checking edgeDefaults, so a type
    // without them, or with a timeout of 0, would give every edge drawn
    // from it settings the save refuses.
    it.each([
      ["missing", undefined],
      ["out of range", { ...workerPoolDefinition.edgeDefaults, timeoutMs: 0 }],
    ])("edgeDefaults that are %s", (_name, edgeDefaults) => {
      const def = {
        ...workerPoolDefinition,
        edgeDefaults: edgeDefaults as EdgeSettings,
      };
      expect(firstViolation(def)).toMatch(/edgeDefaults/);
    });

    // Fails if checkDefinition stops checking sdkRetryDefaults, so a type
    // could give every preset edge into it attempts the edge can't have.
    it.each([
      ["no attempts", { maxAttempts: 0, transientBaseDelayMs: 25 }],
      ["too many attempts", { maxAttempts: 11, transientBaseDelayMs: 25 }],
      ["a negative delay", { maxAttempts: 4, transientBaseDelayMs: -1 }],
    ])("sdkRetryDefaults with %s", (_name, sdkRetryDefaults) => {
      const def = { ...workerPoolDefinition, sdkRetryDefaults };
      expect(firstViolation(def)).toMatch(/sdkRetryDefaults/);
    });

    // Fails if checkCaches stops checking that the TTL's default fits its
    // bounds: Zod hands a default back without checking it.
    it("a cache TTL whose default is out of its bounds", () => {
      const caches = { ttlSeconds: z.number().min(0).max(60).default(300) };
      const def = { ...workerPoolDefinition, caches };
      expect(firstViolation(def)).toMatch(/caches.ttlSeconds's default/);
    });

    // Fails if checkCaches stops checking that a TTL can't be negative.
    it("a cache TTL that may be negative", () => {
      const caches = { ttlSeconds: z.number().max(60).default(30) };
      const def = { ...workerPoolDefinition, caches };
      expect(firstViolation(def)).toMatch(
        /caches.ttlSeconds accepts a negative/,
      );
    });

    // Fails if checkRequestSettings stops checking that a schema gives every field a default.
    it("request settings with a field that has no default", () => {
      const def = {
        ...itemStoreDefinition,
        requestSettings: {
          read: itemStoreReadSettings.extend({ colour: z.string() }),
        },
      };
      expect(firstViolation(def)).toMatch(
        /requestSettings.read doesn't parse {}/,
      );
    });

    // Fails if checkRequestSettings stops checking that a schema is strict.
    it("request settings that accept a key they don't know", () => {
      const def = {
        ...itemStoreDefinition,
        requestSettings: { read: itemStoreReadSettings.loose() },
      };
      expect(firstViolation(def)).toMatch(/requestSettings.read accepts a key/);
    });

    // Fails if checkQuotaSchema stops checking that a quota schema gives
    // every field a default, which the implicit account needs.
    it("an account quota with no default", () => {
      const def = {
        ...workerPoolDefinition,
        accountLimits: {
          ...workerPoolAccountLimits,
          quotaSchema: workerPoolQuotas.extend({ region: z.string() }),
        },
      };
      expect(firstViolation(def)).toMatch(
        /accountLimits.quotaSchema doesn't parse {}/,
      );
    });

    // Fails if checkQuotaSchema stops checking that a quota schema is strict.
    it("an account quota schema that accepts a key it doesn't know", () => {
      const def = {
        ...workerPoolDefinition,
        accountLimits: {
          ...workerPoolAccountLimits,
          quotaSchema: workerPoolQuotas.loose(),
        },
      };
      expect(firstViolation(def)).toMatch(
        /accountLimits.quotaSchema accepts a key/,
      );
    });

    // Fails if the sharing check stops comparing two members: here a member
    // built on a state another was built on takes its own account instead,
    // so what the first takes leaves the second's arrival free.
    it("account limits that aren't shared between members", () => {
      const seen = new Set<unknown>();
      const def = {
        ...workerPoolDefinition,
        build: <T>(config: never, context: BuildContext) => {
          const shared = seen.has(context.accountState);
          seen.add(context.accountState);
          return workerPoolDefinition.build<T>(config, {
            ...context,
            accountState: shared
              ? workerPoolAccount(SMALL_ACCOUNT.accountWorkers)
              : context.accountState,
          });
        },
      };
      expect(firstViolation(def)).toMatch(
        /account limit accountWorkers isn't shared/,
      );
    });

    // Fails if the single-member run or the sharing check stops testing a
    // member's rejections against the account's limits: here the account
    // has room.
    it("a reason used while the account's limit has room", () => {
      const def = broken(workerPoolDefinition, () => ({
        arrive: (input): Effect<number>[] => [
          { kind: "rejected", request: input.request, reason: "account-full" },
        ],
      }));
      // Only the account's limit declares the reason, and both runs read it.
      expect(
        checkComponentContract(def, { sharingQuotas: SMALL_ACCOUNT })
          .violations[0],
      ).toMatch(
        /^t=[\d.]+ms request 0: rejected as "account-full" while accountWorkers had room/,
      );
      expect(
        checkAccountSharing({
          definition: def,
          config: def.defaultConfig,
          quotas: SMALL_ACCOUNT,
        })[0],
      ).toMatch(
        /^account limit accountWorkers: rejected as "account-full" while accountWorkers had room/,
      );
    });

    // Fails if the sharing check gives up silently on a limit one member
    // can't fill, as with quotas out of the pool's own reach.
    it("account quotas that one member can't fill", () => {
      expect(
        checkComponentContract(workerPoolDefinition).violations[0],
      ).toMatch(/account limit accountWorkers wasn't full after/);
    });

    // Fails if the contract stops checking the sharing of a type's limits.
    it("passes the worker pool's shared account limit", () => {
      expect(
        checkComponentContract(workerPoolDefinition, {
          sharingQuotas: SMALL_ACCOUNT,
        }).violations,
      ).toEqual([]);
    });

    // Fails if the contract sends the input's request settings without
    // parsing them first, as the registry would refuse them.
    it("request settings to send that their schema refuses", () => {
      const report = checkComponentContract(itemStoreDefinition, {
        requestSettings: { read: [{ itemSizeKb: 0 }] },
      });
      expect(report.violations[0]).toMatch(
        /The input's read settings {"itemSizeKb":0} don't parse with requestSettings.read/,
      );
    });

    // Fails if checkRequestSettings stops checking that each schema is for an accepted action.
    it("request settings for an action the type doesn't accept", () => {
      const def = {
        ...itemStoreDefinition,
        requestSettings: { invoke: itemStoreReadSettings },
      };
      expect(firstViolation(def)).toMatch(
        /requestSettings.invoke is for an action/,
      );
    });
  });
});
