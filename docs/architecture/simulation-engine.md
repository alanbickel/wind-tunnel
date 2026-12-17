# How the Simulation Engine Works

A visual introduction to the engine's building blocks, for maintainers new to the code. Read the [architecture overview](architecture-overview.md) first, and keep the [glossary](../glossary.md) handy for terms like call, attempt, and visit. The full design is in the [MVP design](../design/mvp-design.md) (§3 and §4); this page explains the moving parts.

> **Status:** the event queue, behavior primitives, [component definitions](component-definitions.md), the engine loop, and [metrics](metrics.md) exist.

## The big idea: jump from event to event

The engine doesn't tick through time in fixed steps. It keeps a list of **things that will happen** (events), always handles the earliest one next, and moves the simulated clock straight to that event's time. Handling an event usually schedules more events in the future.

```mermaid
flowchart LR
    Q[(Event queue<br/>ordered by time)] -->|pop earliest| H[Set clock to event time<br/>and handle the event]
    H -->|may schedule<br/>new events| Q
    H -->|every simulated second| M[Metrics snapshot]
```

Example: a request arrives at t=0 and its service time is sampled as 15 ms. The engine schedules a `ServiceCompleted` event at t=15, then moves on to whatever is next. Nothing is simulated between t=0 and t=15 unless another event falls in that gap. This is why idle periods cost nothing.

## Event queue: earliest first, ties in order

[`EventQueue`](../../src/domain/engine/event-queue.ts) is implemented by [`HeapEventQueue`](../../src/domain/engine/heap-event-queue.ts), a binary heap. Each event gets a **sequence number** when it's scheduled. When two events are due at the same time, the lower sequence number comes out first. Without that rule, ties could resolve differently from run to run, and the same seed wouldn't always give the same results.

From [`event-queue.txt`](../../src/domain/traces/event-queue.txt):

```text
Scheduled in this order: t=20, t=5, t=20, t=0, t=20
Popped in this order:

t(ms)  seq  event
0      3    RequestArrived (req 1)
5      1    RequestArrived (req 2)
20     0    ServiceCompleted (req 1)
20     2    TimeoutFired (req 3)
20     4    RequestArrived (req 4)
```

## Behavior primitives

The engine doesn't know what "Lambda" or "RDS" are. Each component type is assembled from four small primitives in [`src/domain/behaviors/`](../../src/domain/behaviors/). Each one holds state; none of them schedules events or knows about the clock, except that `RateLimit` is told the current time. Three of them are interfaces (ADR-0009), each with one implementation.

| Primitive | Implemented by | Question it answers | Models |
|---|---|---|---|
| `RateLimit` | `TokenBucket` | "Is this request allowed right now?" | API Gateway throttling, DynamoDB capacity |
| `ConcurrencyLimit` | `CountingSemaphore` | "Is there a free slot? If not, wait or fail?" | Lambda concurrency, RDS connections and query workers |
| `Queue` | (a class) | "Who's next?" | SQS, and the wait line inside `CountingSemaphore` |
| `ServiceTime` | `SampledServiceTime` | "How long does this piece of work take?" | Compute time, query time, network overhead |

### RateLimit: a token bucket

Think of a bucket that holds up to `burst` tokens and gains `ratePerSec` tokens per second. Each request takes its cost in tokens, one unless its type charges by the request; with less than that left, the request is throttled and takes nothing. `burst` decides how big a sudden spike can be absorbed; `ratePerSec` decides what can be sustained.

```mermaid
flowchart LR
    R["Refill: ratePerSec<br/>(stops at burst)"] --> B[("Bucket<br/>tokens")]
    REQ[Request] --> C{"tokens ≥ cost?"}
    B -.-> C
    C -->|yes: take cost| OK[Allowed]
    C -->|no| T["Throttled (429)"]
```

The bucket starts full and refills *lazily*: when asked, it works out how many tokens accumulated since it was last asked. No timer events are needed.

From [`rate-limit.txt`](../../src/domain/traces/rate-limit.txt):

```text
RateLimit { ratePerSec: 10, burst: 5 }  (one token every 100 ms)

t(ms)  tokens  requests (✓ allowed, ✗ throttled)
0      5.0     ✓✓✓✓✓✗✗✗      ← the burst absorbs 5 of the spike
50     0.5     ✗
100    1.0     ✓             ← after that, one request per 100 ms
...
1000   5.0     ✓✓✓           ← quiet for 700 ms: refilled, but capped at 5
```

### ConcurrencyLimit: slots, with an optional wait line

At most `limit` requests hold a slot at once. When all slots are taken, `whenFull` decides what happens: `reject` fails the request right away (Lambda throttling, RDS "too many connections"), and `queue` puts it in a wait line (RDS query workers).

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Admitted: slot free
    [*] --> Queued: full, whenFull = queue, line not full
    [*] --> Rejected: full, otherwise
    Queued --> Admitted: another holder released, slot passed on
    Admitted --> [*]: release()
    Rejected --> [*]
```

The important detail: when a holder calls `release()` and someone is waiting, the slot goes **straight to the next waiter**. It's never free in between, so a new arrival can't jump the line. `release()` returns that waiter so the caller (the engine) can start its work.

From [`concurrency-limit.txt`](../../src/domain/traces/concurrency-limit.txt):

```text
ConcurrencyLimit { limit: 2, whenFull: "queue", queueCapacity: 2 }

t(ms)  action     inUse  queued  in progress  result
0      acquire a  1      0       [a]          admitted
0      acquire b  2      0       [a, b]       admitted
0      acquire c  2      1       [a, b]       queued
0      acquire d  2      2       [a, b]       queued
0      acquire e  2      2       [a, b]       rejected
15     release a  2      1       [b, c]       slot passed to c
20     release b  2      0       [c, d]       slot passed to d
35     release c  1      0       [d]          slot freed
40     release d  0      0       []           slot freed
```

### Queue and ServiceTime

`Queue` is a plain first-in, first-out buffer, optionally capped. `ServiceTime` draws a duration from a [distribution](../../src/domain/random/distribution.ts) each time it's asked, so requests don't all take exactly as long:

| Distribution | Parameters | Shape |
|---|---|---|
| `constant` | `valueMs` | Always the same. Good for tests. |
| `exponential` | `meanMs` | Mostly short, occasionally long. Also used for gaps between random arrivals. |
| `lognormal` | `medianMs`, `p99Ms` | Always positive with a long tail: "usually 15 ms, 1 in 100 takes 60 ms or more". Realistic for service times. |

All randomness comes from the seeded [`RandomSource`](../../src/domain/random/random-source.ts), so a run is reproducible from its seed.

## How primitives combine into a component

A component definition chains primitives (see [Component definitions](component-definitions.md) for the interface). RDS is the most interesting one, because its two limits create Template A's failure:

```mermaid
flowchart LR
    IN[Query from Lambda] --> CONN{"Connections<br/>ConcurrencyLimit 90<br/>(reject)"}
    CONN -->|no connection| FAIL[Rejected]
    CONN -->|connection held| WORK{"Query workers<br/>ConcurrencyLimit 16<br/>(queue)"}
    WORK -->|waits in line| WORK
    WORK --> ST["ServiceTime<br/>~15 ms"]
    ST --> DONE[Done: release worker,<br/>then connection]
```

Under load, queries wait for one of the 16 workers while still holding a connection. Waiting longer means more connections are held at once, until the 90th is taken and new requests fail.

## How accounts share limits

Some limits belong to an AWS account, so every component of the type in the account takes from one pool ([ADR-0027](../adr/0027-share-account-level-limits-across-an-account-group.md)). The topology ([`project-topology.ts`](../../src/domain/engine/project-topology.ts)) builds the state before any component:

1. It lists the accounts that have members: the account groups in the project's order, then the implicit account, which holds the components in no group.
2. For each account, and each type with members in it that declares `accountLimits`, it calls the type's `buildAccountState` once, with the quotas the group stores for the type (none for the implicit account) and the members' configs.
3. It builds each member with that state in `BuildContext.accountState`, as it hands over the run's randomness. The engine never looks inside the state, so it knows no type by name.

The members' behaviors take from the state and still only return effects. A member whose config gives it a level of its own (a function with reserved concurrency) is built with the state but doesn't take from it: the type's `takesFromAccount` says so, and the engine records the IDs of those that do as the account's `memberIds`, which the snapshot carries to run analysis. The engine calls behaviors one at a time, so a shared pool needs no locking. The state also gives the account's limit views, and the tick sampler reads them after every call into any member, not only on ticks, so an account's peaks are exact ([ADR-0014](../adr/0014-components-report-their-limits.md)). The [metrics guide](metrics.md) says how they're reported.

## How a profile becomes arrivals

A workload's profile is a list of points (time, requests per second). [`rateAt`](../../src/domain/engine/arrivals.ts) draws a straight line between neighboring points, and [`PoissonArrivalProcess`](../../src/domain/engine/poisson-arrival-process.ts) turns that line into arrival times by **thinning**: it draws candidate arrivals at the highest rate of any point, then keeps each candidate at time *t* with probability `rateAt(t) / highest rate`. Arrivals stop at the workload's `durationMs`.

Two cases put a point at or past the duration:

- **The slope.** The first point at or after the duration is the end of the line the run is on, so the rate before the duration follows the line toward it. With 2,000 requests/s at 40 s and 200 at 50 s, a 45 s run ends at 1,100 requests/s, not 2,000, and the 5 s from 40 s to 45 s see about 7,750 arrivals, not the 10,000 a flat 2,000 would give. Points after that one change nothing about the rate.
- **The draws.** The highest rate counts every point, past the duration included. A point past the duration that is the new highest changes the candidate stream, so the same seed gives another run with the same distribution. A point that isn't the highest changes no draw.

A profile that ends before the duration holds its last rate to the end: `rateAt` returns the last point's rate past it.

The numbers above are checked in [`arrivals.test.ts`](../../src/domain/engine/arrivals.test.ts) ("a profile point past the run's end"), so they stay true.

## The engine loop: a request's journey

[`simulate()`](../../src/domain/engine/create-simulation.ts) runs one workload against a project. `createSimulation` builds each component's behavior from the registry, along with the run's other collaborators, and passes them all to `Simulation`, which pops events until the workload's duration is over. What happens is reported to an **observer** callback as `SimulationEvent`s (`workflow-started`, `component-arrived`, `component-started`, `component-rejected`, `edge-attempt-failed`, …). The [metrics collector](metrics.md) is such an observer; with `tickMs` set, the engine also reports a `metrics-tick` with every component's state each simulated second.

Two kinds of "event" meet in the loop, and the code names them apart. What `Simulation` puts on its own queue is **`ScheduledWork`** (`user-due`, `attempt-reaches-target`, `attempt-timed-out`, …): internal, and never seen outside the engine. What it reports to the observer is a **`SimulationEvent`**, whose kind names its subject (`component-…`, `edge-…`, `workflow-…`, `metrics-tick`). In code, a type ending in `Event` is always one the observer sees.

| Piece | File | Job |
|---|---|---|
| `ArrivalProcess` | [`arrival-process.ts`](../../src/domain/engine/arrival-process.ts), [`poisson-arrival-process.ts`](../../src/domain/engine/poisson-arrival-process.ts), [`arrivals.ts`](../../src/domain/engine/arrivals.ts) (`rateAt`) | When users arrive (Poisson, following the profile's rate) and which workflow each runs |
| `backoffMs` | [`backoff.ts`](../../src/domain/engine/backoff.ts) | Wait before a retry: fixed, exponential, or exponential with full jitter (capped at 20 s), from the policy's base delay for the failure's error kind |
| `resolveRetry` | [`resolve-retry.ts`](../../src/domain/engine/resolve-retry.ts) | Turns an edge's retries, a custom policy or the AWS SDK standard preset, into the attempts, backoff, and base delay per error kind the engine runs, with the target type's `sdkRetryDefaults` for the preset ([ADR-0025](../adr/0025-give-each-failure-an-error-kind-and-retry-by-it.md)) |
| `simulate`, `createSimulation` | [`create-simulation.ts`](../../src/domain/engine/create-simulation.ts) | Builds a run's collaborators (random streams, `Topology`, `TickSampler`, `EventQueue`, `ArrivalProcess`) and runs it |
| `Simulation` | [`simulation.ts`](../../src/domain/engine/simulation.ts) | The loop: calls, attempts, timeouts, retries, and turning component effects into events |
| `ScheduledWork` | [`scheduled-work.ts`](../../src/domain/engine/scheduled-work.ts) | What the loop schedules on its `EventQueue` and handles when it falls due |
| `SimulationEvent`, `SimulationInput` | [`simulation-events.ts`](../../src/domain/engine/simulation-events.ts) | The public types: what a run takes, and the events it reports to the observer |
| `Topology` | [`topology.ts`](../../src/domain/engine/topology.ts), [`project-topology.ts`](../../src/domain/engine/project-topology.ts) | Looks up a run's components, edges, and workflows; builds each component's behavior from the registry, resolves each edge's retries against its target's type, and parses the request settings of each step the workload runs ([ADR-0024](../adr/0024-carry-request-settings-on-the-step.md)), and builds the cache of each guarded call it runs ([Caches](#caches-a-lookup-before-the-call)) |
| `CallCache`, `callThroughCache` | [`call-cache.ts`](../../src/domain/engine/call-cache.ts), [`cached-call.ts`](../../src/domain/engine/cached-call.ts), [`guarded-calls.ts`](../../src/domain/engine/guarded-calls.ts), [`cache-calibration.ts`](../../src/domain/engine/cache-calibration.ts) | A guarded call's TTL cache, the lookup before its first attempt, and the key count it's calibrated to ([ADR-0028](../adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md)) |
| `Call`, `Attempt`, `Visit` | [`runtime-records.ts`](../../src/domain/engine/runtime-records.ts) | The records a run creates: a request makes calls, a call makes attempts, an attempt becomes a visit |
| `TickSampler` | [`tick-sampler.ts`](../../src/domain/engine/tick-sampler.ts), [`interval-tick-sampler.ts`](../../src/domain/engine/interval-tick-sampler.ts), [`no-tick-sampler.ts`](../../src/domain/engine/no-tick-sampler.ts) (runs without `tickMs`) | Reports a `metrics-tick` with every component's state every `tickMs`, and tracks peaks between ticks |

How the pieces connect (the [legend](architecture-overview.md#the-system-at-a-glance) explains the colors):

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 320}}}%%
flowchart TB
    caller["<b>simulateWithMetrics, tests</b><br/>[domain/metrics, tests]"]:::external
    subgraph eng["domain/engine"]
        create["<b>createSimulation</b><br/>[Component: factory]<br/>Builds a run's collaborators<br/>and random streams"]:::component
        sim["<b>Simulation</b><br/>[Component]<br/>The loop: calls, attempts,<br/>visits, timeouts, retries"]:::component
        queue["<b>EventQueue</b><br/>[Component]<br/>ScheduledWork, earliest first"]:::component
        topo["<b>Topology</b><br/>[Component]<br/>Components, edges, workflows"]:::component
        arr["<b>ArrivalProcess</b><br/>[Component]<br/>When users arrive,<br/>which workflow they run"]:::component
        ticks["<b>TickSampler</b><br/>[Component]<br/>A metrics-tick every tickMs"]:::component
    end
    reg["<b>ComponentRegistry</b><br/>[domain/components]"]:::external
    beh["<b>ComponentBehavior</b><br/>[domain/components]<br/>one per component"]:::external
    obs["<b>Observer</b><br/>[e.g. MetricsCollector]"]:::external
    caller -->|"simulate(input)"| create
    create -->|"builds and wires"| sim
    sim -->|"schedules, pops"| queue
    sim -->|"looks up"| topo
    sim -->|"next arrival"| arr
    sim -->|"ticks due, peaks"| ticks
    topo -->|"build() per component"| reg
    sim -->|"arrive, finish;<br/>effects back"| beh
    sim -->|"SimulationEvent"| obs
    ticks -->|"metrics-tick"| obs
    style eng fill:none,stroke:#666,stroke-dasharray:5 5
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef external fill:#999,stroke:#6b6b6b,color:#fff
    classDef planned fill:#fff,stroke:#1168bd,color:#1168bd,stroke-dasharray:5 5
```

`createSimulation` is the only place these are built ([ADR-0009](../adr/0009-collaborators-come-from-factories.md)). `Simulation` sees only the interfaces; the factory picks each implementation:

```mermaid
classDiagram
    direction TB
    class createSimulation {
        <<factory>>
        createSimulation(input) Simulation
    }
    class Simulation {
        run() SimulationResult
    }
    class EventQueue~T~ {
        <<interface>>
        schedule(timeMs, payload)
        pop()
    }
    class Topology {
        <<interface>>
        component(id)
        edgeFor(fromId, toId)
        workflow(id)
        settingsFor(step)
        cacheFor(step)
        checkedByCaller(step)
    }
    class ArrivalProcess {
        <<interface>>
        next(afterMs)
        pickWorkflow()
    }
    class TickSampler {
        <<interface>>
        ticksBefore(timeMs)
        finalTick()
        trackPeaks(component)
    }
    class RandomSource {
        <<interface>>
    }
    Simulation --> EventQueue : events
    Simulation --> Topology : topology
    Simulation --> ArrivalProcess : arrivals
    Simulation --> TickSampler : ticks
    Simulation --> RandomSource : retryRandom
    HeapEventQueue ..|> EventQueue
    ProjectTopology ..|> Topology
    PoissonArrivalProcess ..|> ArrivalProcess
    IntervalTickSampler ..|> TickSampler
    NoTickSampler ..|> TickSampler
    SeededRandom ..|> RandomSource
    createSimulation ..> Simulation : creates
    createSimulation ..> HeapEventQueue : creates
    createSimulation ..> ProjectTopology : creates, via buildTopology
    createSimulation ..> PoissonArrivalProcess : creates
    createSimulation ..> IntervalTickSampler : creates if tickMs is set
    createSimulation ..> NoTickSampler : creates otherwise
    createSimulation ..> SeededRandom : creates, one per stream
```

A **call** goes from a caller to a step's component along an edge and is made of one or more **attempts**:

```mermaid
sequenceDiagram
    participant C as Caller (e.g. fn)
    participant E as Engine
    participant T as Target (e.g. db)
    C->>E: nested call
    E->>E: schedule arrival (+latency) and timeout (+timeoutMs)
    E->>T: arrive(action, the step's settings)
    T-->>E: started (serviceMs) / queued / rejected
    Note over E,T: after serviceMs: the target's own nested calls, in order
    E->>T: finish()
    E->>C: answer (+latency)
    Note over C,E: rejected, timed out, or an error from further down:<br/>retry after backoff if its kind is retryable, or fail the caller's step
```

Rules worth knowing:

- **Latency is paid both ways.** An edge's `latencyMs` is one-way; an answer travels back the same edge.
- **A step's order is fixed:** its own service time, then its nested calls one at a time, then `finish`. If a nested call fails for good, the remaining calls are skipped and the step fails.
- **Timeouts don't cancel anything.** The caller stops waiting, and the target's work runs to the end and holds its resources (ADR-0006).
- **A failure is retried by its error kind** ([ADR-0025](../adr/0025-give-each-failure-an-error-kind-and-retry-by-it.md)). A rejection takes the kind its type gives its reason; a timeout, and an error from further down as the component it passed through answers its caller, are transient. Throttling and transient failures are retried as the edge's policy allows; a non-retryable one never is, and the caller gets it unchanged. Retries happen at each edge, so they multiply across layers.
- **A preset edge resolves against its target's type.** The AWS SDK standard preset starts from 3 attempts, full jitter, and base delays of 1,000 ms after a throttle and 50 ms after a transient failure. The target type's `sdkRetryDefaults` go over those, and the edge's own `maxAttempts` over both. So a preset edge into DynamoDB makes 4 attempts and waits from 25 ms after a transient failure and 1,000 ms after a throttle; with `maxAttempts: 2` on the edge, it makes 2. A custom policy uses its one base delay for both kinds.
- **The user's call to the root step has no edge:** no latency, no timeout, no retries.
- **Async work** starts when a queue-like component returns `dispatched`. The user already has an answer by then; `component-async-finished` reports when the work landed.
- **Each part has its own random stream** (`arrivals`, `workflows`, `retries`, `component:<id>`, `cache:<step id>`), seeded from the workload's seed. Changing one component's config doesn't move the arrival times, so two runs are comparable.
- **A run that loops without advancing time is stopped** with an error after 1,000,000 events at one instant.

From [`simulation.txt`](../../src/domain/traces/simulation.txt). Each edge allows 2 attempts, and fn → db times out after 100 ms. First, all is well:

```text
t(ms)  where  what happened
0      user   starts "get"
0      api    arrived (invoke)
0      api    started, 10 ms of work
11     fn     arrived (invoke)
11     fn     started, 320 ms of work      ← cold start (300) + compute (20)
332    db     arrived (read)
332    db     started, 15 ms of work
347    db     finished, answer sent
348    fn     finished, answer sent
349    api    finished, answer sent
349    user   gets an answer after 349 ms
```

Then the database takes 150 ms per query. Each fn → db attempt times out; when fn gives up, api retries fn, which tries the database twice more. **One user request becomes four queries**, and the abandoned ones still run to the end:

```text
t(ms)  where    what happened
332    db       started, 150 ms of work
431    fn->db   attempt 1 failed (db: timeout), retry at 441
442    db       started, 150 ms of work
482    db       finished, answer sent                         ← nobody is listening
541    fn->db   attempt 2 failed (db: timeout), no retries left
541    fn       finished with error (db: timeout)
542    api->fn  attempt 1 failed (db: timeout), retry at 552
553    fn       started, 20 ms of work                        ← warm this time
574    db       started, 150 ms of work
...
784    api->fn  attempt 2 failed (db: timeout), no retries left
784    user     gets an error after 784 ms (db: timeout)
834    db       finished, answer sent
```

## Caches: a lookup before the call

A guarded call (a step with a `cache`; see [the domain model](domain-model.md#workflows-are-call-trees-laid-over-the-architecture)) is looked up in its cache before it's made. A hit answers the call at once with the answer its entry stored, allowed or (for an authorizer step) denied: its component never sees it, and nothing under it runs. A miss that succeeds stores its answer; one that fails stores nothing. A miss makes the call as usual. The caller's own work and its other calls happen either way ([ADR-0028](../adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md)).

```mermaid
flowchart LR
    caller["Caller's step<br/>reaches the call"] --> lookup{"lookup<br/>(once per call)"}
    lookup -->|"hit"| ok["Success at once<br/>no arrival at the component"]
    lookup -->|"miss: cold, expired,<br/>or in-flight"| makeCall["Make the call<br/>attempts and retries as usual"]
    makeCall --> settled{"Final outcome"}
    settled -->|"success"| store["Store an entry<br/>that expires a TTL later"]
    settled -->|"failure"| nothing["Store nothing"]
```

**Before the run, the topology calibrates each cache** ([`guarded-calls.ts`](../../src/domain/engine/guarded-calls.ts) `buildGuardedCalls`). The call's planned rate, λ, is the workload's mean rate times its workflow's share of the mix. The key count is N = λ × TTL × (1 − hitRatio) / hitRatio, rounded, and at least 1 (`keyCount`). With keys drawn uniformly from N, each key misses once and then hits for a TTL, so in steady state the hit share is the ratio set. For example, λ = 10/s, a 300 s TTL, and a ratio of 0.9 give N = 333 keys. At 0.5/s, the same settings give 16.7, so 17.

**A cache with either setting at 0 is off,** and the topology builds no cache for it. Every call is made and nothing is looked up. Its plan still says why: `disabled` for a TTL of 0, as in AWS, or `no-hit-ratio` for a ratio not set yet.

**During the run,** a cache that's on works like this ([`cached-call.ts`](../../src/domain/engine/cached-call.ts) `callThroughCache`, [`call-cache.ts`](../../src/domain/engine/call-cache.ts) `CallCache`):

- **One lookup per call, before its first attempt.** Retries go through `sendAttempt` and don't look the cache up again. `Topology.cacheFor(step)` gives the step's cache, or undefined for a step without one or a cache that's off.
- **The key is drawn from the cache's own stream,** `cache:<step id>`, so a cache doesn't move any other draw.
- **It's a hit if the key holds an unexpired entry.** A miss has one cause, checked in this order: `in-flight` (a call for the key is still out, since nothing coalesces them), `cold` (the key never held an entry), or `expired`.
- **An entry is stored when a missed call succeeds,** after any retries, as its caller sees it: the guarded component's work and everything under it. It expires a TTL later. A call that fails stores nothing, so the key's next lookup misses too.
- **Each lookup is reported as a `cache-lookup` event,** with the step, the owner, the workflow, and whether it hit, or why it missed. The [metrics](metrics.md#caches) count them.

So the hit share a run gets differs from the ratio set wherever the traffic does. A cold cache misses at first, a burst raises the share and a quiet stretch lowers it, and a slow call adds `in-flight` misses. ENG-10 to ENG-14 on the [engine's fidelity page](../design/fidelity/engine-and-edges.md) list where this differs from AWS.

## Authorizer steps: a call the caller can't do without

An authorizer step (`role: "authorizer"`) is its calling component's first call, and the engine runs it like any other call, through its cache if it has one, with three differences ([ADR-0029](../adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md)):

- **A token check makes no call.** When the authorizer's type declares `checkedByCaller` (Cognito), `Topology.checkedByCaller(step)` is true and `call` settles the step as a success at once: no arrival, no edge, no event, and no latency. The engine asks the topology, never a type's name.
- **A failed authorizer is the caller's failure.** When the step fails, the calling component's visit fails with `{ componentId: <the caller>, reason: "authorizer-failed", cause: <the authorizer's failure> }` (`failureOfChild` in [`simulation.ts`](../../src/domain/engine/simulation.ts)), and that passes up unchanged like any failure from further down. The cause is the innermost failure, so an authorizer whose own authorizer failed passes on that failure, and a cause never has one of its own. Metrics count it once, as `"api: authorizer-failed (auth-fn: throttled)"`; the findings look up the refusing limit, and its advice, at the cause's component, after the calling type's advice for `authorizer-failed` (`TypeAdvice.reasons`).
- **A deny stops the caller.** An authorizer's type denies a request by returning a `denied` effect; the visit still does its work and completes, and its answer is a success whose answer is no, so its edge doesn't retry it. The calling component's visit then fails with `{ componentId: <the caller>, reason: "denied" }`, non-retryable (`stoppedBy` in [`simulation.ts`](../../src/domain/engine/simulation.ts)). The engine throws on a deny for any step that isn't an authorizer step. No AWS type denies yet (APIGW-5).

APIGW-5 to APIGW-12 on [API Gateway's fidelity page](../design/fidelity/api-gateway/api-gateway-fidelity.md) list where this differs from AWS.

## Traces are tests

The timelines on this page are generated by [`src/domain/traces/simulation-engine.test.ts`](../../src/domain/traces/simulation-engine.test.ts) and saved as `.txt` snapshots next to it. If a change alters behavior, that test fails and the diff shows the new timeline. If the change is intended, run `npx vitest run src/domain/traces/simulation-engine --update` to update the snapshots, then update the excerpts on this page to match.

To understand a primitive better, add a scenario to that file and run it; reading the output is often quicker than stepping through a debugger.

## Measuring speed

Whole-template timings swing ±30% between runs, so compare the million-event engine test instead, alternating runs of the old and new code: `npx vitest run src/domain/engine/simulation.test.ts -t "loops without advancing" --reporter verbose`. It ran in 1.1–1.7 s at R2's close. For the old code, use a `git worktree` with `node_modules` linked as a junction, and remove the junction before removing the worktree.
