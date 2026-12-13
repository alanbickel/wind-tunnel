import { describe, expect, it } from "vitest";
import { IMPLICIT_ACCOUNT_ID } from "../../domain/model/project";
import {
  GROUP_ID,
  accountConcurrency,
  accountRun,
} from "./findings/testing/account-run";
import {
  accountInRun,
  accountStatuses,
  sharedLimitsOf,
} from "./account-in-run";

const words = { typeNameOf: () => "Lambda", nameOf: (id: string) => id };

describe("accountInRun", () => {
  // Fails if the account's status, its refused line, its gauge's readout, the
  // window it was full, or the members' shares at the peak are left out or
  // misworded, or the members' shares don't add up to the peak.
  it("words a refusing account's limit, its window, and the members' shares", () => {
    const run = accountRun([
      { limits: [accountConcurrency(4)] },
      {
        fn: { peakInProgress: 7 },
        fnBatch: { peakInProgress: 3 },
        limits: [accountConcurrency(10, 4)],
      },
      {
        fn: { peakInProgress: 6 },
        fnBatch: { peakInProgress: 4 },
        limits: [accountConcurrency(10, 6)],
      },
      { limits: [accountConcurrency(2)] },
    ]);

    const inRun = accountInRun(run, GROUP_ID, words);
    const [gauge] = inRun.limits;

    expect(inRun.status).toBe("refused");
    expect(inRun.refusals).toEqual([
      "Refused 10 requests at its Lambda concurrency",
    ]);
    expect(gauge?.label).toBe("Lambda concurrency");
    expect(gauge?.readout).toBe("10 of 10 · 100%");
    expect(gauge?.full).toBe(true);
    expect(gauge?.fullWindow).toBe("All in use from 1 s to 3 s.");
    expect(gauge?.atThePeak).toBe("At the peak: fn 7, fn-batch 3.");
    expect(gauge?.members.reduce((n, m) => n + m.peakInProgress, 0)).toBe(
      gauge?.peak,
    );
  });

  // Fails if an account whose limits never filled gets a status, a refused
  // line, a full gauge, or a window.
  it("has no status, refusals, or window for a limit that never filled", () => {
    const run = accountRun([{ limits: [accountConcurrency(4)] }]);

    const inRun = accountInRun(run, GROUP_ID, words);

    expect(inRun.status).toBeUndefined();
    expect(inRun.refusals).toEqual([]);
    expect(inRun.limits[0]?.readout).toBe("4 of 10 · 40%");
    expect(inRun.limits[0]?.full).toBe(false);
    expect(inRun.limits[0]?.fullWindow).toBeUndefined();
  });

  // Fails if the default account has no In this run, or a group's
  // limits show in it.
  it("gives the default account its own, apart from a group's", () => {
    const run = accountRun([{ limits: [accountConcurrency(10, 2)] }], false);

    expect(accountInRun(run, IMPLICIT_ACCOUNT_ID, words).status).toBe(
      "refused",
    );
    expect(accountInRun(run, GROUP_ID, words).limits).toEqual([]);
  });
});

describe("sharedLimitsOf", () => {
  // Fails if a member doesn't get its account's gauges, gets those of a type
  // it isn't, or one with no account limits (the API) gets any.
  it("gives a member its account's limits of its own type", () => {
    const run = accountRun([{ limits: [accountConcurrency(10, 2)] }]);

    const shared = sharedLimitsOf(run, "fn", words);

    expect(shared?.accountId).toBe(GROUP_ID);
    expect(shared?.accountName).toBe("Prod");
    expect(shared?.limits.map((l) => l.label)).toEqual(["Lambda concurrency"]);
    expect(sharedLimitsOf(run, "api", words)).toBeUndefined();
    expect(sharedLimitsOf(run, "gone", words)).toBeUndefined();
  });
});

describe("accountStatuses", () => {
  // Fails if an account that refused isn't listed with refused, or one that
  // didn't is listed at all.
  it("lists the accounts that refused, and no others", () => {
    const refused = accountRun([{ limits: [accountConcurrency(10, 1)] }]);
    const quiet = accountRun([{ limits: [accountConcurrency(3)] }]);

    expect([...accountStatuses(refused)]).toEqual([[GROUP_ID, "refused"]]);
    expect([...accountStatuses(quiet)]).toEqual([]);
  });
});
