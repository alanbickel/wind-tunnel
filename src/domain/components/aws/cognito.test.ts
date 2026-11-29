import { describe, expect, it } from "vitest";
import type { StepAction } from "../../model/project";
import { SeededRandom } from "../../random/seeded-random";
import { checkComponentContract } from "../check-component-contract";
import { limitValues } from "../testing/limit-values";
import { cognitoDefinition, type CognitoConfig } from "./cognito";

const build = (config: Partial<CognitoConfig> = {}) =>
  cognitoDefinition.build<string>(
    {
      userAuthenticationPerSec: 4,
      signInLatency: { kind: "constant", valueMs: 200 },
      refreshLatency: { kind: "constant", valueMs: 100 },
      ...config,
    },
    { random: new SeededRandom(1) },
  );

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

/** `count` copies of each of `actions`, alternating: sign-in, refresh, … */
function alternating(count: number): StepAction[] {
  return Array.from({ length: count }, (_, i) =>
    i % 2 === 0 ? "sign-in" : "refresh",
  );
}

describe("cognitoDefinition", () => {
  // Fails if the definition breaks the contract at its defaults: say, its
  // rejectionReasons stops listing too-many-requests.
  it("passes the component contract", () => {
    expect(checkComponentContract(cognitoDefinition).violations).toEqual([]);
  });

  // Fails if a refusal over the rate breaks the contract: say, it rejects
  // with a reason other than the one its limit declares.
  it("passes the component contract while refusing requests", () => {
    const report = checkComponentContract(cognitoDefinition, {
      config: {
        ...cognitoDefinition.defaultConfig,
        userAuthenticationPerSec: 5,
      },
    });
    expect(report.violations).toEqual([]);
    expect(report.stats.rejected).toBeGreaterThan(0);
  });

  // Fails if sign-ins and refreshes each get a bucket of their own, though
  // AWS counts both against UserAuthentication: then all 240 would be
  // served, 120 of each.
  it("serves 120 sign-ins and refreshes a second together, and refuses more", () => {
    const pool = build({ userAuthenticationPerSec: 120 });
    const kinds = arrivalsAt(pool, { actions: alternating(240), nowMs: 0 });
    expect(kinds.filter((k) => k === "started")).toHaveLength(120);
    expect(kinds.slice(120)).toEqual(Array<string>(120).fill("rejected"));
  });

  // Fails if the actions share a latency, or a request over the rate is
  // refused with another reason.
  it("serves each action for its own latency, and refuses with too-many-requests", () => {
    const pool = build({ userAuthenticationPerSec: 1 });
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

  // Fails if Cognito stops reporting its rate, counts a refused request as a
  // token taken or doesn't count it as refused, or declares a reason other
  // than the one it refuses with.
  it("reports its one rate, the requests taken, and the tokens left", () => {
    const pool = build();
    arrivalsAt(pool, { actions: alternating(5), nowMs: 0 });
    expect(limitValues(pool)).toEqual([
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
});
