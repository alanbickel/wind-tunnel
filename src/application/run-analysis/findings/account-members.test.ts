import { describe, expect, it } from "vitest";
import { accountLimitsOf, accountOf, membersOf } from "./account-members";
import {
  accountConcurrency,
  accountRun,
  GROUP_ID,
} from "./testing/account-run";

const limits = [accountConcurrency(3)];
const run = accountRun([
  {
    fn: { arrivals: 100, peakInProgress: 6 },
    fnBatch: { arrivals: 40, peakInProgress: 2 },
    limits,
  },
  {
    fn: { arrivals: 50, peakInProgress: 3 },
    fnBatch: { arrivals: 10, peakInProgress: 4 },
    limits,
  },
]);

describe("membersOf", () => {
  // Fails if a member's share isn't its own metrics, summed (arrivals) or
  // maxed (peak) over the window, or a member is left out.
  it("gives each member of the type its requests started and peak in progress", () => {
    expect(
      membersOf({ run, owner: { accountId: GROUP_ID, type: "lambda" } }),
    ).toEqual([
      { componentId: "fn", started: 150, peakInProgress: 6 },
      { componentId: "fn-batch", started: 50, peakInProgress: 4 },
    ]);
  });

  // Fails if the window is ignored.
  it("totals only the seconds asked for", () => {
    expect(
      membersOf({
        run,
        owner: { accountId: GROUP_ID, type: "lambda" },
        seconds: [1],
      }),
    ).toEqual([
      { componentId: "fn", started: 50, peakInProgress: 3 },
      { componentId: "fn-batch", started: 10, peakInProgress: 4 },
    ]);
  });

  // Fails if the implicit account lists components that are in a group, or
  // a group lists components of another type.
  it("lists the ungrouped components of the type for the implicit account", () => {
    const ungrouped = accountRun([{ limits }], false);
    const owner = { accountId: "implicit-account", type: "lambda" };
    expect(
      membersOf({ run: ungrouped, owner }).map((m) => m.componentId),
    ).toEqual(["fn", "fn-batch"]);
    expect(membersOf({ run, owner })).toEqual([]);
    expect(
      membersOf({ run, owner: { accountId: GROUP_ID, type: "dynamodb" } }),
    ).toEqual([]);
  });
});

describe("accountOf and accountLimitsOf", () => {
  // Fails if a grouped component isn't in its group, or an ungrouped one in
  // the implicit account.
  it("finds a component's account", () => {
    expect(accountOf(run.project, "fn")).toBe(GROUP_ID);
    expect(accountOf(run.project, "api")).toBe("implicit-account");
  });

  // Fails if a component is given limits of another type or account.
  it("lists the limits the component's type shares in its account", () => {
    expect(accountLimitsOf(run, "fn").map((l) => l.owner)).toEqual([
      { accountId: GROUP_ID, type: "lambda" },
    ]);
    expect(accountLimitsOf(run, "table")).toEqual([]);
    expect(accountLimitsOf(run, "missing")).toEqual([]);
  });

  // Fails if a function that reserves (so isn't in the limit's memberIds) is
  // listed as a member, or is given the account's limits as its own.
  it("leaves out a function the run recorded as not taking from the account", () => {
    const reserving = accountRun([
      {
        fn: { arrivals: 100, peakInProgress: 6 },
        fnBatch: { arrivals: 40, peakInProgress: 2 },
        limits: [{ ...accountConcurrency(3), memberIds: ["fn"] }],
      },
    ]);
    const owner = { accountId: GROUP_ID, type: "lambda" };
    expect(
      membersOf({ run: reserving, owner }).map((m) => m.componentId),
    ).toEqual(["fn"]);
    expect(accountLimitsOf(reserving, "fn-batch")).toEqual([]);
    expect(accountLimitsOf(reserving, "fn")).toHaveLength(1);
  });
});
