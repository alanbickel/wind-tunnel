import { z } from "zod";
import { CountingSemaphore } from "../../behaviors/counting-semaphore";
import { SampledServiceTime } from "../../behaviors/sampled-service-time";
import type { EdgeSettings } from "../../model/edge-settings";
import { distributionSchema } from "../../random/distribution";
import type { CacheDeclaration } from "../cache-settings";
import type { ComponentBehavior } from "../component-behavior";
import type {
  AccountLimits,
  BuildContext,
  ComponentDefinition,
} from "../component-definition";
import type { RejectionReasons } from "../error-kind";
import { DenierBehavior } from "./denier-behavior";
import { ItemStoreBehavior } from "./item-store-behavior";
import { MessageQueueBehavior } from "./message-queue-behavior";
import { RefuserBehavior } from "./refuser-behavior";
import {
  ACCOUNT_FULL,
  accountWorkersGauge,
  isWorkerPoolAccount,
  QUEUE_FULL,
  workerPoolAccount,
  WorkerPoolBehavior,
} from "./worker-pool-behavior";

// Small, correct definitions for tests of the registry, validation, and the
// contract checker. They also serve as reference implementations of
// `ComponentBehavior`: one ordinary component, one queue-like one, one
// whose reads take request settings, and one that refuses everything.

/** A new edge from either: fast, with no retries. */
const TEST_EDGE_DEFAULTS: EdgeSettings = {
  latencyMs: 1,
  timeoutMs: 1_000,
  retry: { maxAttempts: 1, backoff: "none", baseDelayMs: 0 },
};

const workerPoolConfig = z.object({
  workers: z.number().int().min(1),
  /** Waiters allowed when all workers are busy; unbounded if omitted. */
  queueCapacity: z.number().int().min(0).optional(),
  serviceTime: distributionSchema,
});
type WorkerPoolConfig = z.infer<typeof workerPoolConfig>;

/**
 * The worker pool's account quotas, for tests of account groups (ADR-0027
 * decision 2.1): strict, with a default for every field. A run reads
 * `accountWorkers`: the requests the account's pools hold at once.
 * `accountRatePerSec` isn't read.
 */
export const workerPoolQuotas = z.strictObject({
  accountWorkers: z.number().int().min(0).default(100),
  accountRatePerSec: z.number().positive().default(50),
});

/** The worker pool's account limits: its quotas, and the state its pools share. */
export const workerPoolAccountLimits: AccountLimits<WorkerPoolConfig> = {
  quotaSchema: workerPoolQuotas,
  build: ({ quotas }) => {
    const account = workerPoolAccount(
      workerPoolQuotas.parse(quotas).accountWorkers,
    );
    return { state: account, limits: [accountWorkersGauge(account)] };
  },
};

/** The worker pool's caches: a TTL from 0 to 3,600 s, 300 s by default. */
export const workerPoolCaches: CacheDeclaration = {
  ttlSeconds: z.number().min(0).max(3600).default(300),
};

/**
 * N workers with a wait line in front: ConcurrencyLimit (queue) →
 * ServiceTime. The one test type that declares account limits, and the one
 * that holds caches, with the TTL bounds of API Gateway's authorizer cache.
 */
export const workerPoolDefinition: ComponentDefinition<WorkerPoolConfig> = {
  type: "test-worker-pool",
  displayName: "Test worker pool",
  configSchema: workerPoolConfig,
  defaultConfig: {
    workers: 4,
    queueCapacity: 8,
    serviceTime: { kind: "exponential", meanMs: 10 },
  },
  actions: ["invoke", "read"],
  accountLimits: workerPoolAccountLimits,
  caches: workerPoolCaches,
  deliversAsync: false,
  rejectionReasons: {
    [QUEUE_FULL.reason]: "throttling",
    [ACCOUNT_FULL.reason]: "throttling",
  },
  edgeDefaults: TEST_EDGE_DEFAULTS,
  build<T>(
    config: WorkerPoolConfig,
    { random, accountState }: BuildContext,
  ): ComponentBehavior<T> {
    if (!isWorkerPoolAccount(accountState)) {
      throw new Error("The worker pool needs its account's shared state");
    }
    return new WorkerPoolBehavior<T>({
      account: accountState,
      workers: new CountingSemaphore<T>({
        limit: config.workers,
        whenFull: "queue",
        queueCapacity: config.queueCapacity,
      }),
      waitLineCapacity: config.queueCapacity ?? Number.POSITIVE_INFINITY,
      serviceTime: new SampledServiceTime(config.serviceTime, random),
    });
  },
};

const messageQueueConfig = z.object({
  /** Consumers working at once: async deliveries in flight. */
  consumers: z.number().int().min(1),
  sendMs: z.number().nonnegative(),
});
type MessageQueueConfig = z.infer<typeof messageQueueConfig>;

/**
 * Accepts `enqueue`, buffers messages, and dispatches their async work to at
 * most `consumers` at once. Failed deliveries go to the back of the queue.
 */
export const messageQueueDefinition: ComponentDefinition<MessageQueueConfig> = {
  type: "test-message-queue",
  displayName: "Test message queue",
  configSchema: messageQueueConfig,
  defaultConfig: { consumers: 2, sendMs: 1 },
  actions: ["enqueue"],
  deliversAsync: true,
  rejectionReasons: {},
  edgeDefaults: TEST_EDGE_DEFAULTS,
  build<T>(config: MessageQueueConfig): ComponentBehavior<T> {
    return new MessageQueueBehavior<T>(config);
  },
};

const itemStoreConfig = z.object({ writeMs: z.number().nonnegative() });
type ItemStoreConfig = z.infer<typeof itemStoreConfig>;

/**
 * A read's request settings: strict, with a default for every field, as
 * ADR-0024 requires. Writes take none.
 */
export const itemStoreReadSettings = z.strictObject({
  itemSizeKb: z.number().int().min(1).max(400).default(4),
  msPerKb: z.number().nonnegative().default(1),
  consistency: z.enum(["eventual", "strong"]).default("eventual"),
});

/**
 * A store whose reads take request settings: a read's time is its
 * `itemSizeKb` × `msPerKb`, so a test sees which settings reached
 * `arrive`. Writes take `writeMs` and no settings.
 */
export const itemStoreDefinition: ComponentDefinition<ItemStoreConfig> = {
  type: "test-item-store",
  displayName: "Test item store",
  configSchema: itemStoreConfig,
  defaultConfig: { writeMs: 2 },
  actions: ["read", "write"],
  requestSettings: { read: itemStoreReadSettings },
  deliversAsync: false,
  rejectionReasons: {},
  edgeDefaults: TEST_EDGE_DEFAULTS,
  build<T>(config: ItemStoreConfig): ComponentBehavior<T> {
    return new ItemStoreBehavior<T>(config);
  },
};

/** The refuser's reasons: one that retrying can't fix, and one it can. */
export const REFUSER_REASONS = {
  invalid: "non-retryable",
  busy: "throttling",
} as const satisfies RejectionReasons;

const refuserConfig = z.object({
  reason: z.enum(["invalid", "busy"]),
});
type RefuserConfig = z.infer<typeof refuserConfig>;

/**
 * Rejects every request with the reason its config names, so a test can
 * watch the engine retry a failure, or not, by its error kind (ADR-0025).
 */
export const refuserDefinition: ComponentDefinition<RefuserConfig> = {
  type: "test-refuser",
  displayName: "Test refuser",
  configSchema: refuserConfig,
  defaultConfig: { reason: "invalid" },
  actions: ["invoke", "read"],
  deliversAsync: false,
  rejectionReasons: REFUSER_REASONS,
  edgeDefaults: TEST_EDGE_DEFAULTS,
  build<T>(config: RefuserConfig): ComponentBehavior<T> {
    return new RefuserBehavior<T>(config);
  },
};

const denierConfig = z.object({ serviceMs: z.number().nonnegative() });
type DenierConfig = z.infer<typeof denierConfig>;

/**
 * An authorizer the engine sends requests to, which denies every one
 * (ADR-0029 decision 2.5). No AWS type denies yet (APIGW-5), so this is
 * the only producer of a deny.
 */
export const denierDefinition: ComponentDefinition<DenierConfig> = {
  type: "test-denier",
  displayName: "Test denier",
  configSchema: denierConfig,
  defaultConfig: { serviceMs: 2 },
  actions: ["invoke"],
  authorizer: { action: "invoke", checkedByCaller: false },
  deliversAsync: false,
  rejectionReasons: {},
  edgeDefaults: TEST_EDGE_DEFAULTS,
  build<T>(config: DenierConfig): ComponentBehavior<T> {
    return new DenierBehavior<T>(config);
  },
};
