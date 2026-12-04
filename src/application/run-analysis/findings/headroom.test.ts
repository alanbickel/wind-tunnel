import { describe, expect, it } from "vitest";
import { headroom } from "./headroom";
import {
  accountConcurrency,
  accountRun,
  GROUP_ID,
} from "./testing/account-run";

const ofAccount = { accountId: GROUP_ID, type: "lambda", name: "concurrency" };

describe("headroom at an account's limit", () => {
  // Fails if an account's limit isn't a candidate, or `refused` can't
  // exclude it (an account's reference must match the account's peak).
  it("picks an account's limit, unless it is among those refused", () => {
    const run = accountRun([{ limits: [accountConcurrency(8)] }]);
    expect(headroom(run)?.limit).toMatchObject({
      owner: { kind: "account", accountId: GROUP_ID },
      peak: 8,
    });
    expect(headroom(run, [ofAccount])).toBeUndefined();
  });

  // Fails if a component's limit of the same name excludes the account's, or
  // the reverse.
  it("excludes only the limit named", () => {
    const run = accountRun([{ limits: [accountConcurrency(8)] }]);
    expect(
      headroom(run, [{ componentId: "fn", name: "concurrency" }]),
    ).toBeDefined();
  });

  // Fails if the cold starts of a member, or of a caller of a member, are
  // left out of the warm-up for the peak of the account's limit.
  it("explains a peak that came while a member cold-started", () => {
    const run = accountRun([
      {
        fn: { counters: { coldStarts: 3 } },
        limits: [accountConcurrency(8)],
      },
      { limits: [accountConcurrency(4)] },
    ]);
    const room = headroom(run);
    expect(room?.warmUp).toMatchObject({
      window: { fromMs: 0, toMs: 1_000 },
      warmPeak: 4,
    });
    expect([...(room?.warmUp?.coldStarts ?? [])]).toEqual([["fn", 3]]);
  });
});
