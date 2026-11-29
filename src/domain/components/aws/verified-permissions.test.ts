import { describe, expect, it } from "vitest";
import type { StepAction } from "../../model/project";
import { SeededRandom } from "../../random/seeded-random";
import { checkComponentContract } from "../check-component-contract";
import { limitValues } from "../testing/limit-values";
import {
  verifiedPermissionsDefinition,
  type VerifiedPermissionsConfig,
} from "./verified-permissions";

const build = (config: Partial<VerifiedPermissionsConfig> = {}) =>
  verifiedPermissionsDefinition.build<string>(
    {
      isAuthorizedPerSec: 4,
      isAuthorizedWithTokenPerSec: 3,
      isAuthorizedLatency: { kind: "constant", valueMs: 10 },
      isAuthorizedWithTokenLatency: { kind: "constant", valueMs: 12 },
      ...config,
    },
    { random: new SeededRandom(1) },
  );

/** Each arrival's effect kind, for `count` requests of `action` at `nowMs`. */
function arrivals(
  store: ReturnType<typeof build>,
  action: StepAction,
  count: number,
  nowMs = 0,
): string[] {
  return Array.from(
    { length: count },
    (_, i) =>
      store.arrive({
        request: `${action}-${String(nowMs)}-${String(i)}`,
        action,
        settings: {},
        nowMs,
      })[0]?.kind ?? "none",
  );
}

describe("verifiedPermissionsDefinition", () => {
  // Fails if the definition breaks the contract at its defaults: say, its
  // rejectionReasons stops listing throttled.
  it("passes the component contract", () => {
    expect(
      checkComponentContract(verifiedPermissionsDefinition).violations,
    ).toEqual([]);
  });

  // Fails if a refusal over a rate breaks the contract: say, it rejects with
  // a reason other than the one its limit declares.
  it("passes the component contract while refusing requests", () => {
    const report = checkComponentContract(verifiedPermissionsDefinition, {
      config: {
        ...verifiedPermissionsDefinition.defaultConfig,
        isAuthorizedPerSec: 5,
        isAuthorizedWithTokenPerSec: 5,
      },
    });
    expect(report.violations).toEqual([]);
    expect(report.stats.rejected).toBeGreaterThan(0);
  });

  // Fails if either default quota stops being AWS's 200 a second: 200
  // requests are served at once, and the 201st is refused.
  it("serves 200 requests of each action a second, and refuses more", () => {
    for (const action of [
      "is-authorized",
      "is-authorized-with-token",
    ] as const) {
      const kinds = arrivals(
        verifiedPermissionsDefinition.build<string>(
          verifiedPermissionsDefinition.defaultConfig,
          { random: new SeededRandom(1) },
        ),
        action,
        250,
      );
      expect(
        kinds.filter((k) => k === "started"),
        action,
      ).toHaveLength(200);
      expect(kinds.slice(200), action).toEqual(
        Array<string>(50).fill("rejected"),
      );
    }
  });

  // Fails if the actions share a limit: drained is-authorized would then
  // refuse is-authorized-with-token, or the other way round.
  it("doesn't let one action take from the other's limit", () => {
    const store = build();
    expect(arrivals(store, "is-authorized", 5)).toEqual([
      "started",
      "started",
      "started",
      "started",
      "rejected",
    ]);
    expect(arrivals(store, "is-authorized-with-token", 4)).toEqual([
      "started",
      "started",
      "started",
      "rejected",
    ]);
    expect(arrivals(store, "is-authorized", 1)).toEqual(["rejected"]);
  });

  // Fails if the throttled reason's error kind changes from throttling (the
  // refusalKind in verified-permissions.ts).
  it("classes a throttled refusal as a throttling error", () => {
    expect(verifiedPermissionsDefinition.rejectionReasons).toEqual({
      throttled: "throttling",
    });
  });

  // Fails if the actions share a latency, or a request over a rate is
  // refused with another reason.
  it("serves each action for its own latency, and refuses with throttled", () => {
    const store = build({
      isAuthorizedPerSec: 1,
      isAuthorizedWithTokenPerSec: 1,
    });
    expect(
      store.arrive({
        request: "a1",
        action: "is-authorized",
        settings: {},
        nowMs: 0,
      }),
    ).toEqual([{ kind: "started", request: "a1", serviceMs: 10 }]);
    expect(
      store.arrive({
        request: "t1",
        action: "is-authorized-with-token",
        settings: {},
        nowMs: 0,
      }),
    ).toEqual([{ kind: "started", request: "t1", serviceMs: 12 }]);
    expect(
      store.arrive({
        request: "a2",
        action: "is-authorized",
        settings: {},
        nowMs: 0,
      }),
    ).toEqual([{ kind: "rejected", request: "a2", reason: "throttled" }]);
  });

  // Fails if a bucket holds other than one second of requests (AVP-1), or
  // doesn't refill at the rate.
  it("lets one second of requests through at once, then refills at the rate", () => {
    const store = build();
    expect(arrivals(store, "is-authorized", 5)).toEqual([
      "started",
      "started",
      "started",
      "started",
      "rejected",
    ]);
    expect(arrivals(store, "is-authorized", 2, 250)).toEqual([
      "started",
      "rejected",
    ]);
  });

  // Fails if the type stops reporting either rate, counts a refused request
  // as a token taken, or declares a reason other than the one it refuses with.
  it("reports its two rates, the requests taken, and the tokens left", () => {
    const store = build();
    arrivals(store, "is-authorized", 5);
    arrivals(store, "is-authorized-with-token", 2);
    expect(limitValues(store)).toEqual([
      {
        kind: "rate",
        name: "isAuthorizedRate",
        whenFull: { kind: "refuse", reason: "throttled" },
        ratePerSec: 4,
        burst: 4,
        taken: 4,
        refused: 1,
        tokensLeft: 0,
      },
      {
        kind: "rate",
        name: "isAuthorizedWithTokenRate",
        whenFull: { kind: "refuse", reason: "throttled" },
        ratePerSec: 3,
        burst: 3,
        taken: 2,
        refused: 0,
        tokensLeft: 1,
      },
    ]);
  });
});
