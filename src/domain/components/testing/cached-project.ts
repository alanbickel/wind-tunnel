import type {
  Component,
  Edge,
  EdgeRetry,
  Project,
  StepCache,
  Workflow,
  Workload,
} from "../../model/project";
import { ComponentRegistryMap } from "../component-registry-map";
import {
  itemStoreDefinition,
  refuserDefinition,
  workerPoolDefinition,
} from "./fake-definitions";

// A project with one guarded call (ADR-0028). The worker pool `pool` owns
// the cache and makes two calls: the guarded one to `target`, then an
// unguarded one to `after`, so only the guarded step calls `target`.

/** The fake registry with the types `cachedProject` uses. */
export const cachedRegistry = new ComponentRegistryMap()
  .register(workerPoolDefinition)
  .register(itemStoreDefinition)
  .register(refuserDefinition);

const NO_RETRIES: EdgeRetry = {
  maxAttempts: 1,
  backoff: "none",
  baseDelayMs: 0,
};

const components: readonly Component[] = [
  {
    id: "pool",
    type: "test-worker-pool",
    name: "Pool",
    config: { workers: 10_000, serviceTime: { kind: "constant", valueMs: 1 } },
  },
  {
    id: "store",
    type: "test-item-store",
    name: "Store",
    config: { writeMs: 2 },
  },
  {
    id: "after",
    type: "test-item-store",
    name: "After",
    config: { writeMs: 2 },
  },
  {
    id: "refuser",
    type: "test-refuser",
    name: "Refuser",
    config: { reason: "busy" },
  },
];

/** The guarded call's cache, and what to change of the project's defaults. */
export interface CachedProjectInput {
  readonly cache: Omit<StepCache, "ownerId">;
  /** The guarded call's component: `store` succeeds, `refuser` always fails. */
  readonly target?: "store" | "refuser";
  readonly targetRetry?: EdgeRetry;
  readonly requestsPerSec?: number;
  readonly durationMs?: number;
  readonly seed?: number;
}

const edge = (to: string, retry: EdgeRetry = NO_RETRIES): Edge => ({
  id: `pool->${to}`,
  from: "pool",
  to,
  latencyMs: 1,
  timeoutMs: 1_000,
  retry,
});

/**
 * `pool` (a worker pool, the cache's owner) calls `target` through its cache,
 * then `after` uncached, in the workflow `main`, under the workload `load`.
 */
export function cachedProject(input: CachedProjectInput): Project {
  const target = input.target ?? "store";
  return {
    id: "p",
    name: "Cached",
    architecture: {
      components: [...components],
      edges: [edge(target, input.targetRetry), edge("after")],
      accountGroups: [],
    },
    workflows: [guardedWorkflow(target, input.cache)],
    workloads: [steadyLoad(input)],
  };
}

/** `main`: `pool` calls `target` through its own cache, then `after`. */
function guardedWorkflow(
  target: string,
  cache: CachedProjectInput["cache"],
): Workflow {
  return {
    id: "main",
    name: "Main",
    root: {
      id: "root",
      componentId: "pool",
      action: "invoke",
      calls: [
        {
          id: "guarded",
          componentId: target,
          action: "read",
          cache: { ownerId: "pool", ...cache },
        },
        { id: "after-call", componentId: "after", action: "write" },
      ],
    },
  };
}

/** `load`: `main` alone, at a steady rate (20/s for 20 s by default). */
function steadyLoad(input: CachedProjectInput): Workload {
  return {
    id: "load",
    name: "Load",
    durationMs: input.durationMs ?? 20_000,
    seed: input.seed ?? 1,
    mix: [{ workflowId: "main", weight: 1 }],
    profile: [{ atMs: 0, requestsPerSec: input.requestsPerSec ?? 20 }],
  };
}
