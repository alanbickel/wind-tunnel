import { describe, expect, it } from "vitest";
import { SeededRandom } from "../../random/seeded-random";
import type { AccountQuotas } from "../../model/project";
import type { AccountState } from "../component-definition";
import { checkComponentContract } from "../check-component-contract";
import { limitValues } from "../testing/limit-values";
import { apiGatewayDefinition } from "./api-gateway";

const apiConfig = { overhead: { kind: "constant", valueMs: 10 } } as const;

/** The state an account with these API Gateway quotas shares, and its limits. */
function accountWith(quotas: AccountQuotas = { ratePerSec: 10, burst: 2 }) {
  const built = apiGatewayDefinition.accountLimits?.build({
    quotas,
    configs: [apiConfig],
  });
  if (built === undefined)
    throw new Error("API Gateway declares account limits");
  return built;
}

const build = (account: AccountState = accountWith()) =>
  apiGatewayDefinition.build<string>(apiConfig, {
    random: new SeededRandom(1),
    accountState: account.state,
  });

/** The kind of the one effect an arrival at `nowMs` has. */
const arrive = (api: ReturnType<typeof build>, request: string, nowMs = 0) =>
  api.arrive({ request, action: "invoke", settings: {}, nowMs })[0]?.kind;

describe("apiGatewayDefinition", () => {
  // The contract's sharing check builds two APIs on one account's state and
  // fails if the second isn't throttled once the first has spent the bucket.
  it("passes the component contract", () => {
    expect(checkComponentContract(apiGatewayDefinition).violations).toEqual([]);
  });

  it("passes the component contract while throttling", () => {
    const report = checkComponentContract(apiGatewayDefinition, {
      accountQuotas: { ratePerSec: 100, burst: 10 },
    });
    expect(report.violations).toEqual([]);
    expect(report.stats.rejected).toBeGreaterThan(0);
  });

  // Fails if the account's quota defaults stop being AWS's.
  it("gives an account AWS's default quotas: 10,000 a second, a burst of 5,000", () => {
    expect(limitValues(accountWith({}))).toMatchObject([
      { name: "requestRate", ratePerSec: 10_000, burst: 5_000 },
    ]);
  });

  it("starts requests with its overhead until the burst is used up", () => {
    const api = build();
    expect(
      api.arrive({ request: "a", action: "invoke", settings: {}, nowMs: 0 }),
    ).toEqual([{ kind: "started", request: "a", serviceMs: 10 }]);
    expect(arrive(api, "b")).toBe("started");
    expect(
      api.arrive({ request: "c", action: "invoke", settings: {}, nowMs: 0 }),
    ).toEqual([{ kind: "rejected", request: "c", reason: "throttled" }]);
    expect(api.inProgress).toBe(2);
  });

  // Fails if the account stops reporting the rate limit, counts a throttled
  // request as a token taken or doesn't count it as refused, reports the
  // bucket's level wrong, or an API also reports the account's limit, so
  // its refusals are counted twice (ADR-0027 decision 6.1).
  it("reports the request rate at the account, and none at the API", () => {
    const account = accountWith();
    const api = build(account);
    for (const request of ["a", "b", "c"]) arrive(api, request);
    expect(api.limits ?? []).toEqual([]);
    expect(limitValues(account)).toEqual([
      {
        kind: "rate",
        name: "requestRate",
        whenFull: { kind: "refuse", reason: "throttled" },
        ratePerSec: 10,
        burst: 2,
        taken: 2,
        refused: 1,
        tokensLeft: 0,
      },
    ]);
    // Half a second refills 5 tokens, but the bucket holds only 2.
    expect(limitValues(account, 50)[0]).toMatchObject({ tokensLeft: 0.5 });
    expect(limitValues(account, 500)[0]).toMatchObject({ tokensLeft: 2 });
  });

  it("lets requests through again at the steady rate", () => {
    const api = build();
    arrive(api, "a");
    arrive(api, "b");
    expect(arrive(api, "c", 100)).toBe("started");
    expect(arrive(api, "d", 100)).toBe("rejected");
  });

  // Fails if each API gets a bucket of its own instead of taking from the
  // account's, or two accounts' states share one.
  it("shares the request rate between APIs in one account, and not across accounts", () => {
    const account = accountWith();
    const [first, second] = [build(account), build(account)];
    const elsewhere = build(accountWith());
    expect([arrive(first, "a"), arrive(first, "b")]).toEqual([
      "started",
      "started",
    ]);
    expect(arrive(second, "c")).toBe("rejected");
    expect(arrive(elsewhere, "d")).toBe("started");
    expect(limitValues(account)).toMatchObject([{ taken: 2, refused: 1 }]);
  });

  // Fails if an API builds a bucket of its own when it isn't given its
  // account's state, instead of failing loudly.
  it("won't build without its account's shared state", () => {
    expect(() =>
      apiGatewayDefinition.build(apiConfig, { random: new SeededRandom(1) }),
    ).toThrow("account's shared state");
  });
});
