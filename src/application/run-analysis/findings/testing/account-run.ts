import type {
  AccountLimitUse,
  ComponentMetrics,
} from "../../../../domain/metrics/metrics-snapshot";
import { IMPLICIT_ACCOUNT_ID } from "../../../../domain/model/project";
import type { Project } from "../../../../domain/model/project";
import { sampleRecord } from "../../../testing/sample-record";
import {
  componentMetrics,
  sampleSnapshot,
} from "../../../testing/sample-snapshots";
import type { RunSoFar } from "../../run-so-far";

/** The account `accountRun` puts fn and fn-batch in, when grouped. */
export const GROUP_ID = "prod";

/** An account's Lambda concurrency of 10 slots, `peak` of them held at most. */
export function accountConcurrency(
  peak: number,
  refused = 0,
): Extract<AccountLimitUse, { kind: "concurrency" }> {
  return {
    type: "lambda",
    memberIds: ["fn", "fn-batch"],
    kind: "concurrency",
    name: "concurrency",
    whenFull: { kind: "refuse", reason: "throttled" },
    limit: 10,
    current: 0,
    peak,
    refused,
  };
}

/** One second of an `accountRun`. */
export interface AccountSecond {
  readonly fn?: Partial<ComponentMetrics>;
  readonly fnBatch?: Partial<ComponentMetrics>;
  /** The account's shared limits this second. */
  readonly limits: readonly AccountLimitUse[];
}

/**
 * A run of `sampleRecord`'s project with a second Lambda function,
 * `fn-batch`, where fn and fn-batch share an account: the group `prod`
 * named "Prod" if `grouped`, else the implicit account. The seconds are
 * 1, 2, ... in order.
 */
export function accountRun(
  seconds: readonly AccountSecond[],
  grouped = true,
): RunSoFar {
  const accountId = grouped ? GROUP_ID : IMPLICIT_ACCOUNT_ID;
  return {
    project: projectWithBatch(grouped),
    workloadId: "steady",
    snapshots: seconds.map(({ fn, fnBatch, limits }, index) => {
      const snapshot = sampleSnapshot({
        second: index + 1,
        fn,
        accounts: { [accountId]: { limits } },
      });
      return {
        ...snapshot,
        components: {
          ...snapshot.components,
          "fn-batch": componentMetrics(fnBatch),
        },
      };
    }),
  };
}

/** `sampleRecord`'s project with fn-batch added, in the group `prod` with fn if `grouped`. */
function projectWithBatch(grouped: boolean): Project {
  const base = sampleRecord.project;
  return {
    ...base,
    architecture: {
      ...base.architecture,
      components: [
        ...base.architecture.components,
        {
          id: "fn-batch",
          type: "lambda",
          name: "Batch function",
          config: {},
        },
      ],
      accountGroups: grouped
        ? [
            {
              id: GROUP_ID,
              name: "Prod",
              componentIds: ["fn", "fn-batch"],
              quotas: {},
            },
          ]
        : [],
    },
  };
}
