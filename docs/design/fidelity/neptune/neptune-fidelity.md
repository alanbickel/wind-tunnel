# Fidelity: Neptune

Where Wind Tunnel's model of Amazon Neptune differs from AWS. How to read an entry, and the differences that matter most, are on the [fidelity index](../../fidelity.md). Its settings and defaults are in its [profile](neptune-profile.md).

#### NEP-1: The thread count is set directly, not by an instance class

- **Status:** Open
- **Kind:** Setting
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-11-29
- **Wind Tunnel:** `queryThreads` (default 4) sets how many queries run at once. Any count is allowed.
- **AWS:** you choose an instance class, and it has 2 query threads per vCPU: 4 for a large, 8 for an xlarge, 32 for a 4xlarge. The class also sets memory, about two thirds of it the buffer cache, and the WebSocket connection limit (NEP-6). A thread count that's not twice a class's vCPUs has no instance.
- **Evidence:** Documented: [instance types](https://docs.aws.amazon.com/neptune/latest/userguide/instance-types.html), [DB clusters and instances](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-db-clusters.html#feature-overview-sizing-instances). Assumption: a large instance as the default.
- **Skew:** Minor, while the count is one a class has.
- **To close:** an instance-class setting that derives the threads, once something else the class sets (memory, connections) is modeled.

#### NEP-2: Each query takes one thread

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-11-29
- **Wind Tunnel:** a `read` or `write` takes one query thread for its time.
- **AWS:** SPARQL queries, openCypher queries, and Gremlin reads on the DFE engine "can, under certain circumstances, use more than one execution thread per query". Every openCypher query uses the DFE engine. AWS's sizing advice starts from one thread per query.
- **Evidence:** Documented: [instance types](https://docs.aws.amazon.com/neptune/latest/userguide/instance-types.html), [parameters](https://docs.aws.amazon.com/neptune/latest/userguide/parameters.html). AWS doesn't say when, or how many.
- **Skew:** Optimistic for openCypher and SPARQL workloads: the threads run out sooner than the model shows.
- **To close:** threads per query as a request setting on the step.

#### NEP-3: A query's time doesn't depend on the instance or its load

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** ENG-6 for load (M10 item 1). Nothing for caches; no Roadmap item yet.
- **Checked:** 2026-11-29
- **Wind Tunnel:** each query takes a time drawn from its step's `queryTime`, whatever the instance's size, how busy it is, or what it has cached.
- **AWS:** a query reads graph pages from the buffer cache, or from storage on a miss, so the same query is slower with a cold cache or a smaller instance; AWS suggests a larger instance if the cache hit rate stays under 99.9%. A write holds its thread while four of six storage copies acknowledge. The result cache (off by default) and the `r5d` lookup cache can answer queries faster. Performance scales with compute up to `r5.12xlarge`, less beyond it.
- **Evidence:** Documented: [instance types](https://docs.aws.amazon.com/neptune/latest/userguide/instance-types.html), [DB clusters and instances](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-db-clusters.html#feature-overview-sizing-instances), [parameters](https://docs.aws.amazon.com/neptune/latest/userguide/parameters.html). Assumption: the default time.
- **Skew:** Mixed: optimistic for a cold cache or under contention (ENG-6), pessimistic where a cache would answer.
- **To close:** service times that grow with utilization (ENG-6); a cache-hit share, if a template needs one.

#### NEP-4: Queries don't time out

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** the timer (M8 item 19), and a way for a component to end its work early, which ENG-5 needs too (M8 item 21).
- **Checked:** 2026-11-29
- **Wind Tunnel:** a query waits in the line as long as it takes, then runs for its whole time.
- **AWS:** `neptune_query_timeout` defaults to 120,000 ms, set per cluster, per instance, or lower per query. It's counted from when the query joins the line, so "a slow-moving queue can make many queries time out as soon as they are dequeued", with `TimeLimitExceededException` (HTTP 500). With slow queries, the line's 8,192 places take longer than the timeout to drain, so queries time out before the line fills and refuses any.
- **Evidence:** Documented: [query queuing](https://docs.aws.amazon.com/neptune/latest/userguide/access-graph-queuing.html), [parameters](https://docs.aws.amazon.com/neptune/latest/userguide/parameters.html), [engine error codes](https://docs.aws.amazon.com/neptune/latest/userguide/errors-engine-codes.html).
- **Skew:** Optimistic under overload: queries that would fail succeed late. Until it's modeled, an edge `timeoutMs` under the query timeout shows the caller giving up.
- **To close:** a timeout setting, 120,000 ms by default, that fails a query when it's reached, waiting or running. A component can only refuse a request when it arrives today, so this needs the timer.

#### NEP-5: A cluster is separate components, and nothing stops a write to a replica

- **Status:** Open
- **Kind:** Setting
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-11-29
- **Wind Tunnel:** a component is one instance. A cluster with read replicas is several Neptune components, with read steps pointed at the replicas. A replica takes writes like any other component, and each step calls one component, so a step's reads aren't spread across replicas.
- **AWS:** a cluster has one primary, which takes all writes, and up to 15 read replicas on the same storage; a write to a replica is refused with `ReadOnlyViolationException`. The reader endpoint picks a replica for each connection by DNS round robin, not for each query: "Neptune does not load balance", so spreading queries is the application's job. Replicas usually lag the primary by much less than 100 ms.
- **Evidence:** Documented: [DB clusters and instances](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-db-clusters.html), [endpoints](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-endpoints.html), [engine error codes](https://docs.aws.amazon.com/neptune/latest/userguide/errors-engine-codes.html).
- **Skew:** Mixed: a design that writes to a replica works in the model; a design that spreads one kind of read across replicas can't be drawn.
- **To close:** a role setting (primary or replica) that refuses writes on a replica, and a way to spread one step's calls across several components.

#### NEP-6: Connections are free and unlimited

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** LMB-8, connections held per execution environment (M8 item 26).
- **Checked:** 2026-11-29
- **Wind Tunnel:** the type has no connection limit.
- **AWS:** each instance takes a limited number of concurrent WebSocket connections, 2,048 for a large, and refuses new ones past it. Gremlin clients usually keep a WebSocket open, so each Lambda execution environment can hold one. An idle connection closes after 20 to 25 minutes. HTTPS requests have no stated limit.
- **Evidence:** Documented: [limits](https://docs.aws.amazon.com/neptune/latest/userguide/limits.html).
- **Skew:** Optimistic for many Lambda environments with WebSocket clients against a small instance.
- **To close:** a connection limit per instance, once connections are held per environment (LMB-8).

#### NEP-7: A query under the limits always succeeds

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-11-29
- **Wind Tunnel:** a query that gets a thread, or a place in the line, is served.
- **AWS:** a query can also fail with `ConcurrentModificationException` when writes conflict, `MemoryLimitExceededException` when its thread needs more memory than it's given, or `QueryLimitExceededException` when a limited resource runs out. All are HTTP 500, "OK to retry". Conflicts grow with concurrent writes to the same part of the graph; AWS doesn't say how often.
- **Evidence:** Documented: [engine error codes](https://docs.aws.amazon.com/neptune/latest/userguide/errors-engine-codes.html), [instance types](https://docs.aws.amazon.com/neptune/latest/userguide/instance-types.html).
- **Skew:** Optimistic for write-heavy designs that touch the same vertices.
- **To close:** a share of writes that conflict, on the step, if a template needs one.

#### NEP-8: No Neptune Serverless

- **Status:** Open
- **Kind:** Setting
- **Depends on:** auto scaling ("Later in M8").
- **Checked:** 2026-11-29
- **Wind Tunnel:** an instance's capacity is fixed.
- **AWS:** a `db.serverless` instance's capacity grows and shrinks between a minimum and a maximum in Neptune capacity units (NCUs) of about 2 GiB of memory each, from 1 to 128, as CPU, memory, and network load reach its current capacity. It scales up more slowly from a low capacity, and AWS doesn't say how its query threads follow.
- **Evidence:** Documented: [Serverless capacity scaling](https://docs.aws.amazon.com/neptune/latest/userguide/neptune-serverless-capacity-scaling.html). Assumption: that its threads grow with it.
- **Skew:** Pessimistic for a design that would use Serverless.
- **To close:** a Serverless setting, or type, on auto scaling.
