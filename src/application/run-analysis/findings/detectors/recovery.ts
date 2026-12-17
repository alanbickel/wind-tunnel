import { runFinished, type RunSoFar } from "../../run-so-far";
import {
  accountLimitName,
  isAccountRef,
  limitUseIn,
  type LimitRef,
} from "../limit-ref";
import type { FailureCause } from "./failure-causes";
import type { RefusedLimit } from "./limit-refused";
import type {
  LimitPeakedAfterStatement,
  RecoveryStatement,
} from "./recovery-phrases";

// The recovery part of failed-requests (findings.md §2.1): whether the
// failures stopped before the run did. Like limit-refused, a helper that
// detector calls. Its phrases are in `recovery-phrases.ts`.

/** A failure cause, and the limits named as refusing it. */
export interface RecoveryInput {
  readonly run: RunSoFar;
  readonly cause: FailureCause;
  readonly limits: readonly RefusedLimit[];
}

/** When the failures stopped, and how much of each limit was used after. */
export function recovery(input: RecoveryInput): RecoveryStatement[] {
  const { run, cause } = input;
  const last = cause.seconds.at(-1) ?? 0;
  const lastSnapshot = run.snapshots.at(-1);
  if (last === run.snapshots.length - 1 || lastSnapshot === undefined) {
    return [{ kind: "requests-still-failing", finished: runFinished(run) }];
  }
  const lastFailedMs = run.snapshots[last]?.endMs ?? 0;
  const quietMs = lastSnapshot.endMs - lastFailedMs;
  return [
    { kind: "failures-stopped", lastFailedMs, quietMs },
    ...input.limits.map((limit) => peakAfter({ ...input, limit, after: last })),
  ];
}

/** A limit to read after the last failure. */
interface PeakAfterInput extends RecoveryInput {
  readonly limit: RefusedLimit;
  /** The index of the last snapshot with a failure. */
  readonly after: number;
}

function peakAfter({
  run,
  cause,
  limit,
  after,
}: PeakAfterInput): LimitPeakedAfterStatement {
  const { ref, use } = limit;
  const peaks = run.snapshots
    .slice(after + 1)
    .map((s) => limitUseIn(s, ref)?.peak ?? 0);
  const peak = Math.max(...peaks);
  return {
    kind: "limit-peaked-after",
    componentId: ownerOf(ref, cause),
    limitName: use.name,
    account: isAccountRef(ref) ? accountLimitName(run.project, ref) : undefined,
    limit: { kind: use.kind, limit: use.limit },
    peak,
  };
}

/**
 * The component whose limit it is: the refusing component, not the API a
 * failed authorizer's cause is at. An account's limit is worded by the
 * account, so the cause's component stands in.
 */
function ownerOf(ref: LimitRef, cause: FailureCause): string {
  return isAccountRef(ref) ? cause.componentId : ref.componentId;
}
