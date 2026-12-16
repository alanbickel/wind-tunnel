import type { CacheLookup } from "./call-cache";
import type { OnSettled } from "./call-outcome";
import type { CachedCall } from "./guarded-calls";
import type { UserRequest } from "./runtime-records";
import type { CacheLookupEvent, SimulationEvent } from "./simulation-events";

export interface CallThroughCacheInput {
  /** The guarded call and its cache. */
  readonly cached: CachedCall;
  readonly request: UserRequest;
  readonly onSettled: OnSettled;
}

/** What the engine lends a lookup: its clock, its observer, and the call. */
export interface CallThroughCacheContext {
  readonly nowMs: () => number;
  readonly observe: (event: SimulationEvent) => void;
  /** Makes the call as if it had no cache, then calls `onSettled` once. */
  readonly makeCall: (onSettled: OnSettled) => void;
}

/**
 * Looks the call up in its cache, once, before its first attempt
 * (ADR-0028 decisions 2.3 and 4.1). A hit succeeds at once with the answer
 * its entry stored, allowed or denied, and makes no call (ADR-0029 decision
 * 4.4). A miss makes the call, and its final outcome, after any retries,
 * settles the key before the caller hears it, so a success stores its answer.
 */
export function callThroughCache(
  { cached, request, onSettled }: CallThroughCacheInput,
  { nowMs, observe, makeCall }: CallThroughCacheContext,
): void {
  const lookup = cached.cache.lookup(nowMs());
  observe(lookupEvent({ cached, request, lookup, timeMs: nowMs() }));
  if (lookup.hit) {
    onSettled({ succeeded: true, answer: lookup.answer });
    return;
  }
  makeCall((outcome) => {
    const answer = outcome.succeeded ? outcome.answer : undefined;
    cached.cache.settled(lookup.key, { nowMs: nowMs(), answer });
    onSettled(outcome);
  });
}

interface LookupEventInput {
  readonly cached: CachedCall;
  readonly request: UserRequest;
  readonly lookup: CacheLookup;
  readonly timeMs: number;
}

/** The lookup event for one lookup: a hit, or a miss with its cause. */
function lookupEvent({
  cached: { plan },
  request,
  lookup,
  timeMs,
}: LookupEventInput): CacheLookupEvent {
  const base = {
    kind: "cache-lookup",
    timeMs,
    requestId: request.id,
    stepId: plan.stepId,
    ownerId: plan.ownerId,
    workflowId: plan.workflowId,
  } as const;
  if (lookup.hit) return { ...base, hit: true };
  return { ...base, hit: false, miss: lookup.miss };
}
