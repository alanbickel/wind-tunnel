import { describe, expect, it } from "vitest";
import type { AccountQuotas, StepAction } from "../../model/project";
import { SeededRandom } from "../../random/seeded-random";
import type { AccountState } from "../component-definition";
import { checkComponentContract } from "../check-component-contract";
import { limitValues } from "../testing/limit-values";
import { cognitoDefinition } from "./cognito";

const poolConfig = {
  signInLatency: { kind: "constant", valueMs: 200 },
  refreshLatency: { kind: "constant", valueMs: 100 },
} as const;

/** The state an account with these Cognito quotas shares, and its limits. */
function accountWith(quotas: AccountQuotas = { userAuthenticationPerSec: 4 }) {
  const built = cognitoDefinition.accountLimits?.build({
    quotas,
    configs: [poolConfig],
  });
  if (built === undefined) throw new Error("Cognito declares account limits");
  return built;
}

const build = (account: AccountState = accountWith()) =>
  cognitoDefinition.build<string>(poolConfig, {
    random: new SeededRandom(1),
    accountState: account.state,
  });

interface ArrivalsInput {
  readonly actions: readonly StepAction[];
  readonly nowMs: number;
}

/** Each arrival's effect kind, for one request per action at `nowMs`. */
function arrivalsAt(
  pool: ReturnType<typeof build>,
  { actions, nowMs }: ArrivalsInput,
): string[] {
  return actions.map(
    (action, i) =>
      pool.arrive({
        request: `r${String(nowMs)}-${String(i)}`,
        action,
        settings: {},
        nowMs,
      })[0]?.kind ?? "none",
  );
}

/** `count` requests, alternating: sign-in, refresh, … */
function alternating(count: number): StepAction[] {
  return Array.from({ length: count }, (_, i) =>
    i % 2 === 0 ? "sign-in" : "refresh",
  );
}

describe("cognitoDefinition", () => {
  // Fails if two pools in one account group don't share the bucket: the
  // contract's sharing check builds both on one account's state and expects
  // the second to be refused once the first has spent it.
  it("passes the component contract", () => {
    expect(checkComponentContract(cognitoDefinition).violations).toEqual([]);
  });

  // Fails if a refusal over the rate breaks the contract: say, it rejects
  // with a reason other than the one its limit declares.
  it("passes the component contract while refusing requests", () => {
    const report = checkComponentContract(cognitoDefinition, {
      accountQuotas: { userAuthenticationPerSec: 5 },
    });
    expect(report.violations).toEqual([]);
    expect(report.stats.rejected).toBeGreaterThan(0);
  });

  // Fails if the account's quota default stops being AWS's.
  it("gives an account AWS's default quota: 120 a second", () => {
    expect(limitValues(accountWith({}))).toMatchObject([
      { name: "userAuthentication", ratePerSec: 120, burst: 120 },
    ]);
  });

  // Fails if sign-ins and refreshes each get a bucket of their own, though
  // AWS counts both against UserAuthentication: then all 240 would be
  // served, 120 of each.
  it("serves 120 sign-ins and refreshes a second together, and refuses more", () => {
    const pool = build(accountWith({}));
    const kinds = arrivalsAt(pool, { actions: alternating(240), nowMs: 0 });
    expect(kinds.filter((k) => k === "started")).toHaveLength(120);
    expect(kinds.slice(120)).toEqual(Array<string>(120).fill("rejected"));
  });

  // Fails if the actions share a latency, or a request over the rate is
  // refused with another reason.
  it("serves each action for its own latency, and refuses with too-many-requests", () => {
    const pool = build(accountWith({ userAuthenticationPerSec: 1 }));
    expect(
      pool.arrive({ request: "s1", action: "sign-in", settings: {}, nowMs: 0 }),
    ).toEqual([{ kind: "started", request: "s1", serviceMs: 200 }]);
    expect(
      pool.arrive({ request: "f1", action: "refresh", settings: {}, nowMs: 0 }),
    ).toEqual([
      { kind: "rejected", request: "f1", reason: "too-many-requests" },
    ]);
    expect(
      pool.arrive({
        request: "f2",
        action: "refresh",
        settings: {},
        nowMs: 1_000,
      }),
    ).toEqual([{ kind: "started", request: "f2", serviceMs: 100 }]);
  });

  // Fails if the bucket holds other than one second of requests (COG-2):
  // say, a burst of two seconds lets 8 of the first 9 through, or a bucket
  // that starts empty lets none.
  it("lets one second of requests through at once, then refills at the rate", () => {
    const pool = build();
    expect(arrivalsAt(pool, { actions: alternating(5), nowMs: 0 })).toEqual([
      "started",
      "started",
      "started",
      "started",
      "rejected",
    ]);
    expect(arrivalsAt(pool, { actions: alternating(2), nowMs: 250 })).toEqual([
      "started",
      "rejected",
    ]);
  });

  // Fails if the account stops reporting the rate, counts a refused request
  // as a token taken or doesn't count it as refused, declares a reason other
  // than the one it refuses with, or a pool also reports the account's
  // limit, so its refusals are counted twice (ADR-0027 decision 6.1).
  it("reports its one rate at the account, and none at the pool", () => {
    const account = accountWith();
    const pool = build(account);
    arrivalsAt(pool, { actions: alternating(5), nowMs: 0 });
    expect(pool.limits ?? []).toEqual([]);
    expect(limitValues(account)).toEqual([
      {
        kind: "rate",
        name: "userAuthentication",
        whenFull: { kind: "refuse", reason: "too-many-requests" },
        ratePerSec: 4,
        burst: 4,
        taken: 4,
        refused: 1,
        tokensLeft: 0,
      },
    ]);
  });

  // Fails if each pool gets a bucket of its own instead of taking from the
  // account's, or two accounts' states share one.
  it("shares the rate between pools in one account, and not across accounts", () => {
    const account = accountWith();
    const [first, second] = [build(account), build(account)];
    const elsewhere = build(accountWith());
    expect(arrivalsAt(first, { actions: alternating(4), nowMs: 0 })).toEqual([
      "started",
      "started",
      "started",
      "started",
    ]);
    expect(arrivalsAt(second, { actions: ["sign-in"], nowMs: 0 })).toEqual([
      "rejected",
    ]);
    expect(arrivalsAt(elsewhere, { actions: ["sign-in"], nowMs: 0 })).toEqual([
      "started",
    ]);
    expect(limitValues(account)).toMatchObject([{ taken: 4, refused: 1 }]);
  });

  // Fails if sign-in and refresh draw on separate buckets once the account
  // shares them: the second pool's refresh would then be served.
  it("draws one pool's sign-ins and another's refreshes from one bucket", () => {
    const account = accountWith({ userAuthenticationPerSec: 2 });
    const [first, second] = [build(account), build(account)];
    expect(
      arrivalsAt(first, { actions: ["sign-in", "sign-in"], nowMs: 0 }),
    ).toEqual(["started", "started"]);
    expect(arrivalsAt(second, { actions: ["refresh"], nowMs: 0 })).toEqual([
      "rejected",
    ]);
    expect(limitValues(account)).toMatchObject([{ taken: 2, refused: 1 }]);
  });

  // Fails if a pool builds a bucket of its own when it isn't given its
  // account's state, instead of failing loudly.
  it("won't build without its account's shared state", () => {
    expect(() =>
      cognitoDefinition.build(poolConfig, { random: new SeededRandom(1) }),
    ).toThrow("account's shared state");
  });
});
