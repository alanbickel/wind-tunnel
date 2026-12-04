import { describe, expect, it } from "vitest";
import type { LimitUse } from "../../../domain/metrics/metrics-snapshot";
import { noHeadroom } from "./no-headroom";
import {
  accountConcurrency,
  accountRun,
  GROUP_ID,
} from "./testing/account-run";

const fnConcurrency: LimitUse = {
  kind: "concurrency",
  name: "concurrency",
  whenFull: { kind: "refuse", reason: "throttled" },
  limit: 5,
  current: 0,
  peak: 5,
  refused: 1,
};

describe("noHeadroom", () => {
  // Fails if a component's own limit and its account's limit, both out in
  // the same second, are merged into one entry, or the account's refusals
  // are counted from only one member (fn-batch refuses 2, fn refuses 3), or
  // the account's members are left out, with their shares.
  it("lists a component's limit and an account's separately, the account counting every member's refusals", () => {
    const run = accountRun([
      {
        fn: {
          rejected: 3,
          arrivals: 8,
          peakInProgress: 5,
          limits: [fnConcurrency],
        },
        fnBatch: { rejected: 2, arrivals: 2, peakInProgress: 1 },
        limits: [accountConcurrency(10, 5)],
      },
    ]);
    const entries = noHeadroom(run);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      componentId: "fn",
      limitNames: ["concurrency"],
      rejected: 3,
    });
    expect(entries[1]).toMatchObject({
      accountId: GROUP_ID,
      type: "lambda",
      account: "Prod",
      rejected: 5,
      members: [
        { componentId: "fn", started: 8, peakInProgress: 5 },
        { componentId: "fn-batch", started: 2, peakInProgress: 1 },
      ],
    });
  });

  // Fails if an account's limit that is out but refused nothing is listed.
  it("leaves out an account's limit that ran out without refusing", () => {
    const run = accountRun([{ limits: [accountConcurrency(10)] }]);
    expect(noHeadroom(run)).toEqual([]);
  });
});
