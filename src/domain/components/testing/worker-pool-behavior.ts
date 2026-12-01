import { CountingSemaphore } from "../../behaviors/counting-semaphore";
import type {
  AcquireResult,
  ConcurrencyLimit,
} from "../../behaviors/concurrency-limit";
import type { ServiceTime } from "../../behaviors/service-time";
import { lookup } from "../../shared/kind-handlers";
import type {
  ArriveInput,
  ComponentBehavior,
  Effect,
  LimitGauge,
  RefuseWhenFull,
  WaitWhenFull,
} from "../component-behavior";
import { concurrencyGauge } from "../limit-gauges";

/** A request waits for a worker, keeping its place in the wait line. */
const WAIT_IN_LINE: WaitWhenFull = { kind: "wait", holds: "waitLine" };

/** Rejects a request that finds the wait line full. */
export const QUEUE_FULL: RefuseWhenFull = {
  kind: "refuse",
  reason: "queue-full",
};

/** Rejects a request that finds the account's pool of requests full. */
export const ACCOUNT_FULL: RefuseWhenFull = {
  kind: "refuse",
  reason: "account-full",
};

/**
 * What an account's worker pools share: a limit on the requests they hold
 * at once, running or waiting, which refuses when full.
 */
export interface WorkerPoolAccount {
  /** Tells the account's state from other types', which is opaque to the engine. */
  readonly kind: "worker-pool-account";
  readonly requests: ConcurrencyLimit<unknown>;
}

/** An account whose pools may hold `limit` requests at once. */
export function workerPoolAccount(limit: number): WorkerPoolAccount {
  return {
    kind: "worker-pool-account",
    requests: new CountingSemaphore<unknown>({ limit, whenFull: "reject" }),
  };
}

/** True if the opaque state a pool was built with is a worker pool account's. */
export function isWorkerPoolAccount(
  state: unknown,
): state is WorkerPoolAccount {
  return (
    typeof state === "object" &&
    state !== null &&
    "kind" in state &&
    state.kind === "worker-pool-account"
  );
}

/** The account's limit, as a view for the account to report. */
export function accountWorkersGauge(account: WorkerPoolAccount): LimitGauge {
  return concurrencyGauge({
    name: "accountWorkers",
    whenFull: ACCOUNT_FULL,
    source: account.requests,
  });
}

export interface WorkerPoolBehaviorDependencies<T> {
  /** The requests all the account's pools hold at once; a full one rejects. */
  readonly account: WorkerPoolAccount;
  /** Workers, with a wait line; a full line rejects. */
  readonly workers: ConcurrencyLimit<T>;
  /** Places in the wait line; `Infinity` if it's unbounded. */
  readonly waitLineCapacity: number;
  readonly serviceTime: ServiceTime;
}

/**
 * N workers with a wait line in front: ConcurrencyLimit (queue) →
 * ServiceTime. Its limits mirror RDS's: `workers` makes requests wait, and
 * each waiting request holds a place in the `waitLine`, which refuses.
 */
export class WorkerPoolBehavior<T> implements ComponentBehavior<T> {
  readonly limits: readonly LimitGauge[];
  private readonly account: ConcurrencyLimit<unknown>;
  private readonly workers: ConcurrencyLimit<T>;
  private readonly serviceTime: ServiceTime;

  /** What an arrival gets, by what the worker limit said. */
  private readonly outcomes: Readonly<
    Record<AcquireResult, (request: T) => Effect<T>>
  > = {
    admitted: (request) => this.start(request),
    queued: (request) => ({ kind: "queued", request }),
    rejected: (request) => ({
      kind: "rejected",
      request,
      reason: QUEUE_FULL.reason,
    }),
  };

  constructor({
    account,
    workers,
    waitLineCapacity,
    serviceTime,
  }: WorkerPoolBehaviorDependencies<T>) {
    this.account = account.requests;
    this.workers = workers;
    this.serviceTime = serviceTime;
    this.limits = [
      concurrencyGauge({
        name: "workers",
        whenFull: WAIT_IN_LINE,
        source: workers,
      }),
      concurrencyGauge({
        name: "waitLine",
        whenFull: QUEUE_FULL,
        source: {
          limit: waitLineCapacity,
          get inUse() {
            return workers.queued;
          },
        },
      }),
    ];
  }

  get inProgress(): number {
    return this.workers.inUse;
  }

  get queueDepth(): number {
    return this.workers.queued;
  }

  arrive({ request }: ArriveInput<T>): Effect<T>[] {
    if (this.account.acquire(request) !== "admitted") {
      return [{ kind: "rejected", request, reason: ACCOUNT_FULL.reason }];
    }
    const result = this.workers.acquire(request);
    // A request the pool turns away doesn't keep its place in the account.
    if (result === "rejected") this.account.release();
    return [lookup(this.outcomes, result)(request)];
  }

  finish(): Effect<T>[] {
    this.account.release();
    const next = this.workers.release();
    if (next === undefined) return [];
    return [this.start(next)];
  }

  private start(request: T): Effect<T> {
    return { kind: "started", request, serviceMs: this.serviceTime.next() };
  }
}
