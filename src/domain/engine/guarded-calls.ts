import type { CacheSettings } from "../components/cache-settings";
import type { ComponentRegistry } from "../components/component-registry";
import type { Project, StepCache, Workload } from "../model/project";
import { stepsOfWorkflow } from "../model/step-tree";
import { lookup } from "../shared/kind-handlers";
import { meanRate } from "./arrivals";
import { keyCount } from "./cache-calibration";
import { CallCache } from "./call-cache";
import type { RandomStreams } from "./simulation-events";

/**
 * Whether a guarded call's cache looks up (ADR-0028 decision 2.5):
 * `disabled` for a TTL of 0, as in AWS, and `no-hit-ratio` for a ratio
 * not set yet. Either way every call is made.
 */
export type CacheState = "caching" | "disabled" | "no-hit-ratio";

/** A guarded call the workload reaches, as the run worked it out before it began. */
export interface GuardedCallPlan {
  readonly stepId: string;
  /** The component whose cache guards the call. */
  readonly ownerId: string;
  readonly workflowId: string;
  /** The component the call goes to: the one a hit doesn't reach. */
  readonly componentId: string;
  /** The step's cache settings with the owner type's defaults filled in. */
  readonly settings: CacheSettings;
  /** The workload's mean rate times the workflow's share of the mix. */
  readonly plannedRequestsPerSec: number;
  /** The keys lookups draw from; undefined when the cache is off. */
  readonly keyCount: number | undefined;
  readonly state: CacheState;
}

/** A guarded call whose cache looks up: its plan, and the cache the run uses. */
export interface CachedCall {
  readonly plan: GuardedCallPlan;
  readonly cache: CallCache;
}

/** Every guarded call the workload reaches, and the caches of those that look up. */
export interface GuardedCalls {
  /** In the project's workflow and step order, off caches included. */
  readonly plans: readonly GuardedCallPlan[];
  /** By step ID; only the calls whose cache is `caching`. */
  readonly cached: ReadonlyMap<string, CachedCall>;
}

export interface GuardedCallsInput {
  readonly project: Project;
  readonly registry: ComponentRegistry;
  /** Each cache draws its keys from the stream `cache:<step id>`. */
  readonly random: RandomStreams;
  readonly workload: Workload;
}

/** A guarded step's ID, component, and cache, and the workflow it's in. */
interface GuardedStep {
  readonly stepId: string;
  readonly componentId: string;
  readonly cache: StepCache;
  readonly workflowId: string;
}

/**
 * Plans each guarded call the workload can reach, and builds a cache for
 * each one whose TTL and hit ratio are both above 0 (ADR-0028 decisions 2.2
 * and 2.5). Throws on an owner without caches, which the run checks rule out.
 */
export function buildGuardedCalls(input: GuardedCallsInput): GuardedCalls {
  const plans = guardedSteps(input).map((guarded) => planOf(guarded, input));
  const cached = new Map<string, CachedCall>();
  for (const plan of plans) {
    if (plan.keyCount === undefined) continue;
    const cache = new CallCache({
      keyCount: plan.keyCount,
      ttlSeconds: plan.settings.ttlSeconds,
      random: input.random(`cache:${plan.stepId}`),
    });
    cached.set(plan.stepId, { plan, cache });
  }
  return { plans, cached };
}

/** The guarded steps of the workflows in the workload's mix. */
function guardedSteps({ project, workload }: GuardedCallsInput): GuardedStep[] {
  const inMix = new Set(workload.mix.map((m) => m.workflowId));
  return project.workflows
    .filter((workflow) => inMix.has(workflow.id))
    .flatMap((workflow) =>
      stepsOfWorkflow(workflow).flatMap((step) =>
        step.cache === undefined
          ? []
          : [
              {
                stepId: step.id,
                componentId: step.componentId,
                cache: step.cache,
                workflowId: workflow.id,
              },
            ],
      ),
    );
}

/** A guarded step's settings, planned rate, key count, and state. */
function planOf(
  { stepId, componentId, cache, workflowId }: GuardedStep,
  input: GuardedCallsInput,
): GuardedCallPlan {
  const settings = settingsOf(cache, input);
  const plannedRequestsPerSec = plannedRate(workflowId, input.workload);
  const state = stateOf(settings);
  return {
    stepId,
    ownerId: cache.ownerId,
    workflowId,
    componentId,
    settings,
    plannedRequestsPerSec,
    keyCount: lookup(KEY_COUNTS, state)({ settings, plannedRequestsPerSec }),
    state,
  };
}

/** A guarded step's cache settings, parsed by its owner's type. */
function settingsOf(
  { ownerId, ...settings }: StepCache,
  { project, registry }: GuardedCallsInput,
): CacheSettings {
  const owner = project.architecture.components.find((c) => c.id === ownerId);
  const type = owner && registry.get(owner.type);
  if (type === undefined) throw new Error(`No cache owner "${ownerId}"`);
  return type.parseCacheSettings(settings);
}

/** The workload's mean rate times the workflow's share of the mix's weights. */
function plannedRate(workflowId: string, workload: Workload): number {
  const total = workload.mix.reduce((sum, m) => sum + m.weight, 0);
  if (total <= 0) return 0;
  const weight = workload.mix
    .filter((m) => m.workflowId === workflowId)
    .reduce((sum, m) => sum + m.weight, 0);
  const rate = meanRate(workload.profile, workload.durationMs);
  return (rate * weight) / total;
}

/** A TTL of 0 disables the cache before a ratio of 0 counts (decision 2.5). */
function stateOf(settings: CacheSettings): CacheState {
  if (settings.ttlSeconds <= 0) return "disabled";
  return settings.hitRatio <= 0 ? "no-hit-ratio" : "caching";
}

/** What a key count is worked out from. */
interface KeyCountBasis {
  readonly settings: CacheSettings;
  readonly plannedRequestsPerSec: number;
}

/** Only a cache that's caching has keys. */
const KEY_COUNTS: Record<
  CacheState,
  (basis: KeyCountBasis) => number | undefined
> = {
  caching: ({ settings, plannedRequestsPerSec }) =>
    keyCount({
      ratePerSec: plannedRequestsPerSec,
      ttlSeconds: settings.ttlSeconds,
      hitRatio: settings.hitRatio,
    }),
  disabled: () => undefined,
  "no-hit-ratio": () => undefined,
};
