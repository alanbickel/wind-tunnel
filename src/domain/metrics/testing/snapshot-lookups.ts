import type {
  AccountLimitUse,
  CacheMetrics,
  ComponentMetrics,
  LimitUse,
  RateLimitUse,
  MetricsSnapshot,
  WorkflowMetrics,
} from "../metrics-collector";

/**
 * Lookups for tests: a missing entry throws instead of returning `undefined`,
 * so assertions don't need `?.` at every step.
 */
export function workflowIn(
  snapshot: MetricsSnapshot,
  workflowId: string,
): WorkflowMetrics {
  const metrics = snapshot.workflows[workflowId];
  if (metrics === undefined) throw new Error(`No metrics for ${workflowId}`);
  return metrics;
}

export function componentIn(
  snapshot: MetricsSnapshot,
  componentId: string,
): ComponentMetrics {
  const metrics = snapshot.components[componentId];
  if (metrics === undefined) throw new Error(`No metrics for ${componentId}`);
  return metrics;
}

/** An account's limit by name; throws if the account or the limit is missing. */
export function accountLimitIn(
  snapshot: MetricsSnapshot,
  { accountId, name }: { accountId: string; name: string },
): AccountLimitUse {
  const account = snapshot.accounts[accountId];
  if (account === undefined) throw new Error(`No metrics for ${accountId}`);
  const limit = account.limits.find((l) => l.name === name);
  if (limit === undefined) throw new Error(`No limit named ${name}`);
  return limit;
}

/** The cache that guards a step; throws if the snapshot doesn't list it. */
export function cacheIn(
  snapshot: MetricsSnapshot,
  stepId: string,
): CacheMetrics {
  const cache = snapshot.caches.find((c) => c.stepId === stepId);
  if (cache === undefined) throw new Error(`No cache for ${stepId}`);
  return cache;
}

export function limitIn(
  metrics: Pick<ComponentMetrics, "limits">,
  name: string,
): LimitUse {
  const limit = metrics.limits.find((l) => l.name === name);
  if (limit === undefined) throw new Error(`No limit named ${name}`);
  return limit;
}

export function rateLimitIn(
  metrics: ComponentMetrics,
  name: string,
): RateLimitUse {
  const limit = limitIn(metrics, name);
  if (limit.kind !== "rate") throw new Error(`${name} isn't a rate limit`);
  return limit;
}
