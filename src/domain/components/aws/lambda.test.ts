import { describe, expect, it } from "vitest";
import { SeededRandom } from "../../random/seeded-random";
import type { Effect } from "../component-behavior";
import type { AccountState } from "../component-definition";
import { checkComponentContract } from "../check-component-contract";
import { limitValues } from "../testing/limit-values";
import { lambdaDefinition, type LambdaConfig } from "./lambda";

const lambdaConfig: LambdaConfig = {
  coldStart: { kind: "constant", valueMs: 300 },
  idleTimeoutSec: 60,
  computeTime: { kind: "constant", valueMs: 20 },
};

/** The state an account with this concurrency quota shares, and its limits. */
function accountWith(
  concurrency: number,
  configs: readonly LambdaConfig[] = [lambdaConfig],
): AccountState {
  const built = lambdaDefinition.accountLimits?.build({
    quotas: { concurrency },
    configs,
  });
  if (built === undefined) throw new Error("Lambda declares account limits");
  return built;
}

const build = (
  config: Partial<LambdaConfig> = {},
  account: AccountState = accountWith(2),
) =>
  lambdaDefinition.build<string>(
    { ...lambdaConfig, ...config },
    { random: new SeededRandom(1), accountState: account.state },
  );

/** The service time of a `started` outcome; 320 ms is cold, 20 ms is warm. */
const serviceMs = (effects: Effect<string>[]) =>
  effects[0]?.kind === "started" ? effects[0].serviceMs : undefined;

describe("lambdaDefinition", () => {
  it("passes the component contract", () => {
    expect(checkComponentContract(lambdaDefinition).violations).toEqual([]);
  });

  it("passes the component contract while throttling", () => {
    const report = checkComponentContract(lambdaDefinition, {
      accountQuotas: { concurrency: 5 },
    });
    expect(report.violations).toEqual([]);
    expect(report.stats.rejected).toBeGreaterThan(0);
  });

  it("cold-starts the first invocation and reuses the warm environment", () => {
    const fn = build();
    expect(
      serviceMs(
        fn.arrive({ request: "a", action: "invoke", settings: {}, nowMs: 0 }),
      ),
    ).toBe(320);
    fn.finish({ request: "a", nowMs: 320 });
    expect(
      serviceMs(
        fn.arrive({ request: "b", action: "invoke", settings: {}, nowMs: 400 }),
      ),
    ).toBe(20);
  });

  it("cold-starts when every warm environment is busy", () => {
    const fn = build();
    fn.arrive({ request: "a", action: "invoke", settings: {}, nowMs: 0 });
    fn.finish({ request: "a", nowMs: 320 });
    expect(
      serviceMs(
        fn.arrive({ request: "b", action: "invoke", settings: {}, nowMs: 400 }),
      ),
    ).toBe(20);
    expect(
      serviceMs(
        fn.arrive({ request: "c", action: "invoke", settings: {}, nowMs: 400 }),
      ),
    ).toBe(320);
  });

  it("goes cold after the idle timeout", () => {
    const fn = build();
    fn.arrive({ request: "a", action: "invoke", settings: {}, nowMs: 0 });
    fn.finish({ request: "a", nowMs: 320 });
    expect(
      serviceMs(
        fn.arrive({
          request: "b",
          action: "invoke",
          settings: {},
          nowMs: 60_320,
        }),
      ),
    ).toBe(320);
  });

  it("expires only the environments that have been idle too long", () => {
    const fn = build();
    fn.arrive({ request: "a", action: "invoke", settings: {}, nowMs: 0 });
    fn.arrive({ request: "b", action: "invoke", settings: {}, nowMs: 0 });
    fn.finish({ request: "a", nowMs: 320 });
    fn.finish({ request: "b", nowMs: 30_000 });
    // At 61 s, the environment a used has been idle for over 60 s; b's hasn't.
    expect(
      serviceMs(
        fn.arrive({
          request: "c",
          action: "invoke",
          settings: {},
          nowMs: 61_000,
        }),
      ),
    ).toBe(20);
    expect(
      serviceMs(
        fn.arrive({
          request: "d",
          action: "invoke",
          settings: {},
          nowMs: 61_000,
        }),
      ),
    ).toBe(320);
  });

  it("throttles beyond its concurrency, counting cold starts", () => {
    const fn = build();
    fn.arrive({ request: "a", action: "invoke", settings: {}, nowMs: 0 });
    fn.arrive({ request: "b", action: "invoke", settings: {}, nowMs: 0 });
    expect(
      fn.arrive({ request: "c", action: "invoke", settings: {}, nowMs: 0 }),
    ).toEqual([{ kind: "rejected", request: "c", reason: "throttled" }]);
    expect(fn.inProgress).toBe(2);
    fn.finish({ request: "a", nowMs: 320 });
    expect(
      fn.arrive({ request: "c", action: "invoke", settings: {}, nowMs: 320 })[0]
        ?.kind,
    ).toBe("started");
    // a and b started cold; c reused a's warm environment.
    expect(fn.counters).toEqual({ coldStarts: 2 });
  });

  // Fails if the account stops reporting either limit, reports something
  // other than the slots in use or the tokens taken, derives the rate from
  // anything but 10 × concurrency, or stops declaring that a full limit
  // throttles.
  it("reports the account's concurrency and its request rate of 10 × concurrency", () => {
    const account = accountWith(2);
    const fn = build({}, account);
    fn.arrive({ request: "a", action: "invoke", settings: {}, nowMs: 0 });
    expect(limitValues(account)).toEqual([
      {
        kind: "concurrency",
        name: "concurrency",
        whenFull: { kind: "refuse", reason: "throttled" },
        limit: 2,
        inUse: 1,
        refused: 0,
      },
      {
        kind: "rate",
        name: "requestRate",
        whenFull: { kind: "refuse", reason: "throttled" },
        ratePerSec: 20,
        burst: 20,
        taken: 1,
        refused: 0,
        tokensLeft: 19,
      },
    ]);
  });

  // Fails if Lambda stops taking a token per invocation (the 21st starts),
  // takes a slot for an invocation the rate refuses (inProgress 1), or
  // stops refilling the bucket at the rate.
  it("throttles a short function at its request rate while concurrency has room", () => {
    const fn = build({ computeTime: { kind: "constant", valueMs: 1 } });
    // 20 invocations in the first 10 ms, one at a time: concurrency 1 of 2.
    for (let i = 0; i < 20; i++) {
      fn.arrive({
        request: `r${String(i)}`,
        action: "invoke",
        settings: {},
        nowMs: i / 2,
      });
      fn.finish({ request: `r${String(i)}`, nowMs: i / 2 });
    }
    expect(
      fn.arrive({ request: "x", action: "invoke", settings: {}, nowMs: 10 }),
    ).toEqual([{ kind: "rejected", request: "x", reason: "throttled" }]);
    expect(fn.inProgress).toBe(0);
    // At 20 a second, a token comes back every 50 ms.
    expect(
      fn.arrive({ request: "y", action: "invoke", settings: {}, nowMs: 60 })[0]
        ?.kind,
    ).toBe("started");
  });

  // Fails if an invocation refused for want of a slot still takes a token
  // (taken 3, not 2), or the concurrency limit doesn't count the refusal
  // (refused 0, not 1) or the bucket counts it too (its refused 1, not 0).
  it("takes no token for an invocation its concurrency refuses, and counts it there", () => {
    const account = accountWith(2);
    const fn = build({}, account);
    fn.arrive({ request: "a", action: "invoke", settings: {}, nowMs: 0 });
    fn.arrive({ request: "b", action: "invoke", settings: {}, nowMs: 0 });
    expect(
      fn.arrive({ request: "c", action: "invoke", settings: {}, nowMs: 0 })[0]
        ?.kind,
    ).toBe("rejected");
    expect(limitValues(account)).toMatchObject([
      { name: "concurrency", refused: 1 },
      { name: "requestRate", taken: 2, tokensLeft: 18, refused: 0 },
    ]);
  });

  // Fails if an invocation the bucket refuses keeps its slot (inUse 1), is
  // counted by the concurrency limit too (its refused 1, not 0), or isn't
  // counted by the bucket.
  it("gives the slot back and counts the refusal at the bucket when the request rate refuses", () => {
    const account = accountWith(2);
    const fn = build(
      { computeTime: { kind: "constant", valueMs: 1 } },
      account,
    );
    for (let i = 0; i < 20; i++) {
      const request = `r${String(i)}`;
      fn.arrive({ request, action: "invoke", settings: {}, nowMs: 0 });
      fn.finish({ request, nowMs: 0 });
    }
    expect(
      fn.arrive({ request: "x", action: "invoke", settings: {}, nowMs: 0 })[0]
        ?.kind,
    ).toBe("rejected");
    expect(limitValues(account)).toMatchObject([
      { name: "concurrency", inUse: 0, refused: 0 },
      { name: "requestRate", taken: 20, refused: 1 },
    ]);
  });

  // Fails if concurrency 0 starts an invocation, or if the request rate is
  // checked first, so the bucket's one token is taken and the refusal
  // belongs to it rather than to concurrency.
  it("throttles everything with concurrency 0, at its concurrency", () => {
    const account = accountWith(0);
    const fn = build({}, account);
    expect(
      fn.arrive({ request: "a", action: "invoke", settings: {}, nowMs: 0 })[0]
        ?.kind,
    ).toBe("rejected");
    expect(limitValues(account)).toMatchObject([
      { name: "concurrency", limit: 0, inUse: 0, refused: 1 },
      {
        name: "requestRate",
        ratePerSec: 0,
        taken: 0,
        tokensLeft: 1,
        refused: 0,
      },
    ]);
  });

  // Fails if a function reports a limit it takes from its account (ADR-0027
  // decision 6.1), so the account's are reported twice.
  it("reports no limits of its own", () => {
    expect(build().limits ?? []).toEqual([]);
  });
});

/** A config that reserves `n`, as the account's functions carry it. */
const reserving = (n: number): LambdaConfig => ({
  ...lambdaConfig,
  reservedConcurrency: n,
});

const invoke = (fn: ReturnType<typeof build>, request: string, nowMs = 0) =>
  fn.arrive({ request, action: "invoke", settings: {}, nowMs })[0]?.kind;

describe("reserved concurrency", () => {
  /** An account of 5, with 2 reserved for one function and 3 left for the rest. */
  const shared = () => {
    const configs = [reserving(2), lambdaConfig];
    const account = accountWith(5, configs);
    return {
      account,
      reserved: build(reserving(2), account),
      other: build({}, account),
    };
  };

  // Fails if a reserved function takes from the account's slots, or the
  // account's slots still count the function's reservation: the busy rest
  // of the account would then throttle it, or it would crowd them. The
  // unreserved functions' fourth call is refused while the reserved one is
  // still idle, so an idle reservation lent out would turn that red.
  it("gives a reserved function its share while the rest of the account is busy, and no more", () => {
    const { reserved, other } = shared();
    // The unreserved functions use all 5 - 2 = 3 of what's left.
    expect(["a", "b", "c"].map((r) => invoke(other, r))).toEqual([
      "started",
      "started",
      "started",
    ]);
    expect(invoke(other, "d")).toBe("rejected");

    // The reserved function still gets its 2, and never a third.
    expect(invoke(reserved, "r1")).toBe("started");
    expect(invoke(reserved, "r2")).toBe("started");
    expect(invoke(reserved, "r3")).toBe("rejected");
  });

  // Fails if either level's request rate isn't 10 × that level's concurrency:
  // the reserved function's 2 slots allow 20 invocations a second, and the
  // unreserved 3 allow 30.
  it("follows concurrency with the request rate at both levels", () => {
    const { reserved, other } = shared();
    const second = (fn: typeof reserved, count: number) =>
      Array.from({ length: count }, (_, i) => {
        const kind = invoke(fn, `r${String(i)}`);
        if (kind === "started")
          fn.finish({ request: `r${String(i)}`, nowMs: 0 });
        return kind;
      });

    expect(second(reserved, 21).filter((k) => k === "started")).toHaveLength(
      20,
    );
    expect(second(other, 31).filter((k) => k === "started")).toHaveLength(30);
  });

  // Fails if 0 isn't treated as a reservation (a falsy check would take it
  // for none), so the function would share the account's slots.
  it("throttles every invocation of a function that reserves 0", () => {
    const account = accountWith(5, [reserving(0), lambdaConfig]);
    const fn = build(reserving(0), account);
    expect(invoke(fn, "a")).toBe("rejected");
    expect(limitValues(fn)).toMatchObject([
      { name: "concurrency", limit: 0, refused: 1 },
      { name: "requestRate", ratePerSec: 0 },
    ]);
  });

  // Fails if a reserved function reports another level's limits, or the
  // account reports the whole concurrency instead of what's unreserved.
  it("reports its own limits, and the account reports the unreserved level", () => {
    const { account, reserved, other } = shared();
    invoke(reserved, "r1");
    expect(limitValues(reserved)).toMatchObject([
      { name: "concurrency", limit: 2, inUse: 1 },
      { name: "requestRate", ratePerSec: 20, burst: 20, taken: 1 },
    ]);
    expect(limitValues(other)).toEqual([]);
    expect(limitValues(account)).toMatchObject([
      { name: "concurrency", limit: 3, inUse: 0 },
      { name: "requestRate", ratePerSec: 30, taken: 0 },
    ]);
  });

  // Fails if a function that reserves still counts as taking from the
  // account's shared limits, or one that doesn't reserve stops doing so.
  it("takes from the account only when it doesn't reserve", () => {
    const takes = (config: LambdaConfig) =>
      lambdaDefinition.accountLimits?.takesFromAccount?.(config);
    expect(takes(lambdaConfig)).toBe(true);
    expect(takes(reserving(2))).toBe(false);
    expect(takes(reserving(0))).toBe(false);
  });

  // Fails if the reservations' total isn't compared with the concurrency
  // less the 100 AWS keeps unreserved, or the check ignores the quota.
  it("finds an over-reservation only when fewer than 100 stay unreserved", () => {
    const find = (concurrency: number, ...reservations: number[]) =>
      lambdaDefinition.accountLimits?.findOverReservation?.({
        quotas: { concurrency },
        configs: [lambdaConfig, ...reservations.map(reserving)],
      });

    expect(find(1_000, 400, 500)).toBeUndefined();
    expect(find(1_000, 400, 501)).toEqual({
      reserved: 901,
      allowed: 900,
      minUnreserved: 100,
    });
    expect(find(1_000)).toBeUndefined();
    // Below 100 an account can have no reservations at all.
    expect(find(99, 1)).toEqual({
      reserved: 1,
      allowed: 0,
      minUnreserved: 100,
    });
    expect(find(99, 0)).toBeUndefined();
  });
});
