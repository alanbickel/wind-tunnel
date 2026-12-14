import type { AccountSample } from "../engine/simulation-events";
import { LimitTally } from "./limit-tally";
import type { AccountLimitUse } from "./metrics-snapshot";

/** A tick's sample for one account, and what's needed to read it. */
export interface AccountTallySampleInput {
  readonly sample: AccountSample;
  /** The run's totals before this window, for the running totals' increase. */
  readonly soFar: AccountTally;
  /** The window's length. */
  readonly windowMs: number;
}

/** The use of one account's shared limits for one type. */
export class AccountTally {
  /** The account and the type whose components share the limits; set by the first sample. */
  accountId = "";
  type = "";
  memberIds: readonly string[] = [];
  readonly limitTally = new LimitTally();

  /** Records a tick's sample at the end of this window. */
  sample({ sample, soFar, windowMs }: AccountTallySampleInput): void {
    this.accountId = sample.accountId;
    this.type = sample.type;
    this.memberIds = sample.memberIds;
    this.limitTally.sample({
      samples: sample.limits,
      soFar: soFar.limitTally,
      windowMs,
    });
  }

  /** Adds a finished window into these run totals. */
  add(window: AccountTally): void {
    this.accountId = window.accountId;
    this.type = window.type;
    this.memberIds = window.memberIds;
    this.limitTally.add(window.limitTally);
  }

  /** Its limits, each tagged with the type and the members taking from them. */
  limits(): readonly AccountLimitUse[] {
    const { type, memberIds } = this;
    return this.limitTally.limits.map((limit) => ({
      ...limit,
      type,
      memberIds,
    }));
  }
}
