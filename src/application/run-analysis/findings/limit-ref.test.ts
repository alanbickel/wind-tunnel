import { describe, expect, it } from "vitest";
import type { LimitUse } from "../../../domain/metrics/metrics-snapshot";
import { IMPLICIT_ACCOUNT_ID } from "../../../domain/model/project";
import { sampleSnapshot } from "../../testing/sample-snapshots";
import { limitPeaks } from "../limit-peaks";
import {
  accountConcurrency,
  accountRun,
  GROUP_ID,
} from "./testing/account-run";
import {
  accountLimitLabel,
  componentLimits,
  exhaustedIn,
  isAccountRef,
  limitUseIn,
  refOfPeak,
  reportedLimits,
  sameLimit,
  type AccountLimitRef,
  type ComponentLimitRef,
} from "./limit-ref";

const fnConcurrency: LimitUse = {
  kind: "concurrency",
  name: "concurrency",
  whenFull: { kind: "refuse", reason: "throttled" },
  limit: 5,
  current: 0,
  peak: 5,
  refused: 0,
};

const ofComponent: ComponentLimitRef = {
  componentId: "fn",
  name: "concurrency",
};
const ofAccount: AccountLimitRef = {
  accountId: GROUP_ID,
  type: "lambda",
  name: "concurrency",
};

const run = accountRun([
  { fn: { limits: [fnConcurrency] }, limits: [accountConcurrency(10)] },
  {
    fn: { limits: [{ ...fnConcurrency, peak: 1 }] },
    limits: [accountConcurrency(4)],
  },
]);
const [full, room] = run.snapshots;

describe("limitUseIn", () => {
  // Fails if a component's limit is read from the account, or the reverse.
  it("reads a component's limit from the component and an account's from the account", () => {
    expect(limitUseIn(full, ofComponent)?.limit).toBe(5);
    expect(limitUseIn(full, ofAccount)?.limit).toBe(10);
  });

  // Fails if a limit of another type or name, another account, or a missing
  // snapshot gives a use.
  it("finds nothing the snapshot doesn't report", () => {
    expect(limitUseIn(full, { ...ofAccount, type: "rds" })).toBeUndefined();
    expect(limitUseIn(full, { ...ofAccount, name: "x" })).toBeUndefined();
    expect(
      limitUseIn(full, { ...ofAccount, accountId: IMPLICIT_ACCOUNT_ID }),
    ).toBeUndefined();
    expect(limitUseIn(undefined, ofAccount)).toBeUndefined();
  });
});

describe("exhaustedIn", () => {
  // Fails if an account's limit isn't judged by limitExhausted's rule on the
  // account's own use.
  it("says an account's limit ran out in the second it held every slot", () => {
    expect(exhaustedIn(full, ofAccount)).toBe(true);
    expect(exhaustedIn(room, ofAccount)).toBe(false);
    expect(exhaustedIn(undefined, ofAccount)).toBe(false);
  });
});

describe("sameLimit and isAccountRef", () => {
  // Fails if a component's and an account's limit of one name are equal, or
  // two accounts' are.
  it("tells the two cases and their owners apart", () => {
    expect(isAccountRef(ofAccount)).toBe(true);
    expect(isAccountRef(ofComponent)).toBe(false);
    expect(sameLimit(ofAccount, { ...ofAccount })).toBe(true);
    expect(sameLimit(ofComponent, { ...ofComponent })).toBe(true);
    expect(sameLimit(ofAccount, ofComponent)).toBe(false);
    expect(sameLimit(ofComponent, ofAccount)).toBe(false);
    expect(sameLimit(ofAccount, { ...ofAccount, accountId: "other" })).toBe(
      false,
    );
    expect(sameLimit(ofAccount, { ...ofAccount, type: "rds" })).toBe(false);
  });
});

describe("reportedLimits", () => {
  // Fails if an account's limit is left out, is listed more than once, or
  // comes before the components'.
  it("lists the components' limits, then each account's once", () => {
    expect(reportedLimits(run).map((l) => l.ref)).toEqual([
      ofComponent,
      ofAccount,
    ]);
    expect(componentLimits(run).map((l) => l.componentId)).toEqual(["fn"]);
  });
});

describe("accountLimitLabel", () => {
  // Fails if the implicit account isn't "the default account", or a group
  // isn't named by its name.
  it("names the implicit account, or the group", () => {
    expect(accountLimitLabel(run.project, ofAccount)).toBe(
      "Prod's lambda concurrency",
    );
    expect(
      accountLimitLabel(run.project, {
        ...ofAccount,
        accountId: IMPLICIT_ACCOUNT_ID,
      }),
    ).toBe("the default account's lambda concurrency");
  });
});

describe("refOfPeak", () => {
  // Fails if a peak's owner is turned into the wrong case of reference.
  it("refers to the limit a peak is of", () => {
    const peaks = limitPeaks({
      ...run,
      snapshots: [
        sampleSnapshot({
          second: 1,
          fn: { limits: [fnConcurrency] },
          accounts: { [GROUP_ID]: { limits: [accountConcurrency(1)] } },
        }),
      ],
    });
    expect(peaks.map(refOfPeak)).toEqual([ofComponent, ofAccount]);
  });
});
