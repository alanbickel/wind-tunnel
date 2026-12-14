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
  // misworded, or the shares are taken from the members' own peaks (9 + 5,
  // which never held at once) rather than the second that ended at the peak.
  it("words a refusing account's limit, its window, and the members' shares", () => {
    const run = accountRun([
      { limits: [accountConcurrency(4)] },
      {
        fn: { peakInProgress: 9, inProgress: 6 },
        fnBatch: { peakInProgress: 4, inProgress: 2 },
        limits: [{ ...accountConcurrency(10, 4), current: 8 }],
      },
      {
        fn: { peakInProgress: 7, inProgress: 7 },
        fnBatch: { peakInProgress: 5, inProgress: 3 },
        limits: [{ ...accountConcurrency(10, 6), current: 10 }],
      },
      { limits: [accountConcurrency(2)] },
    ]);

    const inRun = accountInRun({ run, accountId: GROUP_ID }, words);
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
    expect(gauge?.atPeak.reduce((n, m) => n + m.inProgress, 0)).toBe(
      gauge?.peak,
    );
  });

  // Fails if the line is still given when no second ended at the peak, from
  // a second whose members' slots don't add up to it.
  it("leaves out the members' shares when no second ended at the peak", () => {
    const run = accountRun([
      {
        fn: { peakInProgress: 7, inProgress: 3 },
        fnBatch: { peakInProgress: 3, inProgress: 1 },
        limits: [{ ...accountConcurrency(10, 1), current: 4 }],
      },
    ]);

    const [gauge] = accountInRun({ run, accountId: GROUP_ID }, words).limits;

    expect(gauge?.atThePeak).toBeUndefined();
    expect(gauge?.atPeak).toEqual([]);
  });

  // Fails if a limit that filled and made work wait, refusing nothing,
  // doesn't give the account the waited status.
  it("says an account waited when a limit filled without refusing", () => {
    const waits = {
      ...accountConcurrency(10),
      whenFull: { kind: "wait" as const, holds: undefined },
    };
    const run = accountRun([{ limits: [waits] }]);

    const inRun = accountInRun({ run, accountId: GROUP_ID }, words);

    expect(inRun.status).toBe("waited");
    expect(inRun.refusals).toEqual([]);
  });

  // Fails if an account whose limits never filled gets a status, a refused
  // line, a full gauge, or a window.
  it("has no status, refusals, or window for a limit that never filled", () => {
    const run = accountRun([{ limits: [accountConcurrency(4)] }]);

    const inRun = accountInRun({ run, accountId: GROUP_ID }, words);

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

    expect(
      accountInRun({ run, accountId: IMPLICIT_ACCOUNT_ID }, words).status,
    ).toBe("refused");
    expect(accountInRun({ run, accountId: GROUP_ID }, words).limits).toEqual(
      [],
    );
  });
});

describe("sharedLimitsOf", () => {
  // Fails if a member doesn't get its account's gauges, gets those of a type
  // it isn't, or one with no account limits (the API) gets any.
  it("gives a member its account's limits of its own type", () => {
    const run = accountRun([{ limits: [accountConcurrency(10, 2)] }]);

    const shared = sharedLimitsOf({ run, componentId: "fn" }, words);

    expect(shared?.accountId).toBe(GROUP_ID);
    expect(shared?.accountName).toBe("Prod");
    expect(shared?.limits.map((l) => l.label)).toEqual(["Lambda concurrency"]);
    expect(sharedLimitsOf({ run, componentId: "api" }, words)).toBeUndefined();
    expect(sharedLimitsOf({ run, componentId: "gone" }, words)).toBeUndefined();
  });

  // Fails if a function with reserved concurrency, which the run doesn't list
  // among the limit's members, still gets the shared gauge.
  it("gives a function with reserved concurrency no shared gauge", () => {
    const limit = { ...accountConcurrency(4), memberIds: ["fn"] };
    const run = accountRun([{ limits: [limit] }]);

    expect(sharedLimitsOf({ run, componentId: "fn" }, words)).toBeDefined();
    expect(
      sharedLimitsOf({ run, componentId: "fn-batch" }, words),
    ).toBeUndefined();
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
