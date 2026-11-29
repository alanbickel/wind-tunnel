# Profile: Neptune

What Amazon Neptune exposes and enforces, researched before the type's code ([a service's profile](../profile-spec.md)). Where the model differs from AWS is in its [fidelity entries](neptune-fidelity.md).

- **Checked:** 2026-11-29
- **The model, in one line:** a component is one provisioned Neptune instance. Each query takes one of its query threads for the time its step gives it; past the threads, queries wait in a first-in, first-out line of 8,192, and past the line they're refused as `ThrottlingException`.
- **Model choices:**
  - **One component is one instance, not a cluster.** The query threads and the line belong to an instance, and Neptune doesn't spread queries across a cluster's instances: the reader endpoint picks a replica per connection, and the application balances reads itself. So a read replica is a second Neptune component that read steps call (NEP-5).
  - **`read` and `write`, as RDS has.** Both take a thread from the same pool and wait in the same line, so under load they differ only in their time, which the step gives. The two actions keep reads and writes apart in the results, and leave room for a replica that refuses writes (NEP-5).
  - **The thread count, not an instance class.** AWS gives each instance 2 query threads per vCPU, set by its instance class; the class also sets memory, which the model doesn't use. So the setting is `queryThreads`, as RDS's is `queryWorkers`, and its help names the class it stands for (NEP-1).
  - **The line is fixed at 8,192, not a setting.** AWS doesn't let you change it. The user guide gives it as "approximately 8000" on one page and 8,192 on another; the type uses the exact one.
  - **The query's time comes only from the step** ([ADR-0024](../../../adr/0024-carry-request-settings-on-the-step.md)): a graph query's time depends on the query and the graph, not the database, so a lookup and a deep traversal against one instance are two steps with two times. There's no latency setting on the component.
  - **One thread per query.** Some queries use more than one thread (NEP-2); AWS's own sizing advice starts from one.
  - **No query timeout.** Neptune times a query out 120 seconds after it joins the line, but a component can't fail a request after a delay without the timer (NEP-4).
- **Shape:** a pool of workers with a bounded line, built from RDS's pieces: a `CountingSemaphore` that queues when full, with a `queueCapacity` of 8,192, whose `acquire` refuses once the line is full; and a `SampledServiceTime` built from the step's distribution, sampled in `arrive`. Unlike RDS, there's no connection pool in front of it (NEP-6). No new primitive and no change in `src/domain/engine/`. Its behavior is its own, not a generalized RDS behavior: RDS's takes a connection first and reads no request settings.

## Actions

| Wind Tunnel action | Neptune requests | Limit it counts against | Evidence |
|---|---|---|---|
| `read` | A query that only reads: Gremlin, openCypher, or SPARQL, over HTTPS or a WebSocket | A query thread; past them, a place in the line | Documented ([DB clusters and instances](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-db-clusters.html#feature-overview-sizing-instances)) |
| `write` | A query that writes: an insert, update, or delete. Only the primary instance takes them | A query thread; past them, a place in the line | Documented ([DB clusters and instances](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-db-clusters.html), [endpoints](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-endpoints.html)) |
| None | Bulk loading, streams, Neptune ML, status and management requests | Their own | Out of scope for this type |

Steps already take `read` and `write`, so the type adds no step action.

## Settings

Settings AWS exposes that could change how an instance behaves under load.

| Setting | AWS default | Range | Modeled |
|---|---|---|---|
| Instance class | None (you choose one); `db.t3.medium` and `db.t4g.medium` are for development only | `db.t4g.medium` to the largest `r`, `x2`, and `x2iedn` sizes | As `queryThreads`, 2 per vCPU of the class (NEP-1) |
| A query's time | None: it depends on the query and the graph | None | Yes, as `queryTime` on each `read` and `write` step |
| `neptune_query_timeout` | 120,000 ms | 10 ms to 2,147,483,647 ms, per cluster, per instance, or per query | No (NEP-4) |
| Read replicas | None | 0 to 15 per cluster | As separate components (NEP-5) |
| `neptune_dfe_query_engine` | `viaQueryHint`; openCypher always uses the DFE engine | `enabled`, `viaQueryHint` | No: one thread per query (NEP-2) |
| `neptune_result_cache` | 0 (off) | 0, 1 | No: every query takes its step's time (NEP-3) |
| `neptune_lookup_cache` | On for `r5d` instances, off otherwise | 0, 1 | No (NEP-3) |
| Serverless capacity (`db.serverless`) | None | 1 to 128 NCUs | No (NEP-8) |

Evidence: Documented: [parameters](https://docs.aws.amazon.com/neptune/latest/userguide/parameters.html), [instance types](https://docs.aws.amazon.com/neptune/latest/userguide/instance-types.html), [DB clusters and instances](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-db-clusters.html), [Serverless capacity scaling](https://docs.aws.amazon.com/neptune/latest/userguide/neptune-serverless-capacity-scaling.html).

## Default values and their evidence

What the type starts with, and how sure each default is.

| Component | Setting | Default | Evidence |
|---|---|---|---|
| Neptune | `queryThreads` | 4 | Documented: 2 query threads per vCPU, and a large instance has 2 vCPUs ([instance types](https://docs.aws.amazon.com/neptune/latest/userguide/instance-types.html)); Assumption: a large instance, the smallest meant for production (NEP-1) |
| Neptune | `queryTime` (a read or write step's) | median 10 ms, p99 50 ms | Assumption: a short lookup from a client in the same VPC, which AWS says can get single-digit-millisecond responses ([basic operational guidelines](https://docs.aws.amazon.com/neptune/latest/userguide/best-practices-general-basic.html)) (NEP-3) |

The line's 8,192 isn't a setting: it's fixed in the definition, as AWS fixes it ([query queuing](https://docs.aws.amazon.com/neptune/latest/userguide/access-graph-queuing.html)).

## Quotas

| Quota | Default | Raisable | Scope | Modeled |
|---|---|---|---|---|
| Queries running at once | 2 per vCPU of the instance class | Only with a larger class | Per instance | Yes, as `queryThreads` |
| Queries waiting in the line | 8,192, "regardless of the instance size" | No | Per instance | Yes, fixed |
| Concurrent WebSocket connections | 512 for a medium, 2,048 for a large, doubling with each size to 32,768 | Only with a larger class | Per instance | No (NEP-6) |
| HTTP request size | 150 MB | No | Per request | No: refused whatever the load |
| Read replicas | 15 | No | Per cluster | As separate components (NEP-5) |
| Bulk load jobs waiting | 64 | No | Per cluster | No: out of scope |

Evidence: Documented: [query queuing](https://docs.aws.amazon.com/neptune/latest/userguide/access-graph-queuing.html), [limits](https://docs.aws.amazon.com/neptune/latest/userguide/limits.html), [DB clusters and instances](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-db-clusters.html).

## Behavior under load

- **Past the query threads:** queries wait in a server-side line and are taken first in, first out as threads come free. Documented: [DB clusters and instances](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-db-clusters.html#feature-overview-sizing-instances).
- **Past the line:** refused with `ThrottlingException`, HTTP 500, "OK to retry". The AWS SDKs match the error code before the status, and class `ThrottlingException` as a throttling error, so an SDK client (`neptunedata`) retries it after a jittered wait of up to 1,000 ms and then up to 2,000 ms. Gremlin and openCypher drivers have retry rules of their own. Documented: [engine error codes](https://docs.aws.amazon.com/neptune/latest/userguide/errors-engine-codes.html), [AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html).
- **How long the line lasts:** a full line holds 8,192 × the query time ÷ the threads of waiting. At the defaults, about 20 seconds; with 4 threads and 100 ms queries, about 205 seconds, longer than the 120-second timeout, so queries time out before the line fills (NEP-4). Derived from the documented numbers above.
- **The query timeout:** 120 seconds by default, counted from when the query joins the line, so "a slow-moving queue can make many queries time out as soon as they are dequeued", with `TimeLimitExceededException`, HTTP 500 (NEP-4). Documented: [query queuing](https://docs.aws.amazon.com/neptune/latest/userguide/access-graph-queuing.html), [parameters](https://docs.aws.amazon.com/neptune/latest/userguide/parameters.html).
- **Other refusals,** which depend on the query and the data rather than the load alone: `ConcurrentModificationException` for conflicting writes, `MemoryLimitExceededException` when a query's thread runs out of memory, and `QueryLimitExceededException` (NEP-7). Documented: [engine error codes](https://docs.aws.amazon.com/neptune/latest/userguide/errors-engine-codes.html), [instance types](https://docs.aws.amazon.com/neptune/latest/userguide/instance-types.html).
- **Connections:** a WebSocket connection past the instance's limit is refused; HTTPS requests have no stated connection limit (NEP-6). Documented: [limits](https://docs.aws.amazon.com/neptune/latest/userguide/limits.html).
- **Scaling:** none for a provisioned instance: more capacity means a larger instance class or another replica. Changing the writer's class by failing over to a resized replica takes about 3 to 5 seconds of downtime. Neptune Serverless scales an instance's capacity (NEP-8). Documented: [basic operational guidelines](https://docs.aws.amazon.com/neptune/latest/userguide/best-practices-general-basic.html).
- **Latency:** AWS publishes none. A query's time depends on the query, the graph, and the buffer cache; writes also wait for four of six storage copies to acknowledge, which holds the thread without using CPU (NEP-3). Documented: [DB clusters and instances](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-db-clusters.html#feature-overview-sizing-instances).

## Rejection reasons

Each reason the type rejects with, and its [error kind](../../../glossary.md#error-kind), which decides whether an edge may retry it (ADR-0025).

| Reason | Error kind | Evidence |
|---|---|---|
| `throttled` | throttling | Documented: a `ThrottlingException` when the line is full ([query queuing](https://docs.aws.amazon.com/neptune/latest/userguide/access-graph-queuing.html)), which the SDKs class as throttling by its code, although its HTTP status is 500 ([AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html)) |
