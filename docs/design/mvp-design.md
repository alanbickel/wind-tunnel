# MVP Design: Domain Model, Simulation Engine, and Project Document

- **Status:** Draft
- **Date:** 2026-10-13
- **Related:** [Architecture overview](../architecture/architecture-overview.md), [ADR-0002](../adr/0002-use-clean-architecture-layering.md), [ADR-0004](../adr/0004-persist-projects-in-indexeddb.md)

This document describes what the first working version of Wind Tunnel contains and how its core works. It is written for maintainers who are new to the codebase. Read the [glossary](../glossary.md) and the [architecture overview](../architecture/architecture-overview.md) first.

## 1. MVP goal

Prove the concept: **load a template project, run a workload against it, and see where and why it breaks.**

In scope:

- Five component types: **API Gateway, Lambda, DynamoDB, RDS, SQS**.
- Workflows and workloads as defined in the project document (no editor yet).
- A deterministic simulation engine that runs headless.
- IndexedDB persistence and two bundled templates.
- A minimal UI: project list, read-only architecture view, a Run button, and metric charts.

Out of scope for the MVP: editing architectures on the canvas, animated request particles, run comparison, cost estimates, IaC import/export, DynamoDB partition modeling.

## 2. Milestones

The core is built and validated **without UI first**, so we can judge whether the simulation is convincing before investing in the interface.

| # | Milestone | Done when |
|---|---|---|
| M0 | Project scaffolding | Vite + React + strict TS, Vitest, ESLint with the import-boundary rule, CI running lint and tests |
| M1 | Domain model and engine, headless | Both templates run from a Node script and print metrics; Template A visibly fails and Template B doesn't |
| M2 | Application layer and persistence | Use cases work against the IndexedDB adapter (tested with `fake-indexeddb`) and the template catalog |
| M3 | Minimal UI | Create a project from a template, view it, run it, see charts |

## 3. Domain model

```mermaid
classDiagram
    class Project {
        id
        name
        architecture
        workflows
        workloads
    }
    class Architecture {
        components
        edges
    }
    class Component {
        id
        type
        name
        config
    }
    class Edge {
        id
        from
        to
        latencyMs
        timeoutMs
        retry
    }
    class Workflow {
        id
        name
        root: Step
    }
    class Step {
        componentId
        action
        calls: Step[]
        async?: Step
    }
    class Workload {
        id
        name
        mix
        profile
    }
    Project *-- Architecture
    Project *-- Workflow
    Project *-- Workload
    Architecture *-- Component
    Architecture *-- Edge
    Workflow *-- Step
    Step --> Component : targets
    Workload --> Workflow : weights
```

### 3.1 Components are built from behavior primitives

The engine does not know about "Lambda" or "RDS". It knows a few small **behavior primitives**, and each component type is a combination of them (Interface Segregation; see ADR-0002).

| Primitive | Behavior | When full |
|---|---|---|
| `ConcurrencyLimit` | At most *N* requests in progress | Reject, or wait in a queue (configurable) |
| `RateLimit` | Token bucket: steady rate *r*, burst *b* | Reject (e.g. HTTP 429) |
| `Queue` | FIFO buffer, optionally bounded | Reject when bounded and full |
| `ServiceTime` | How long one unit of work takes, sampled from a distribution (constant, exponential, lognormal) | n/a |

A **component definition** registers a type and says how to build it from its config. Adding a new service type means adding a definition, not editing the engine (Open/Closed):

```ts
interface ComponentDefinition<Config> {
  type: string;                       // "lambda"
  displayName: string;                // "AWS Lambda"
  configSchema: z.ZodType<Config>;    // validates config; see ADR-0005
  defaultConfig: Config;
  actions: StepAction[];              // actions it accepts, e.g. ["read", "write"]
  deliversAsync: boolean;             // queue-like: runs the `async` step of what it accepts
  build<T>(config: Config, context: { random: RandomSource }): ComponentBehavior<T>;
}
```

A `ComponentBehavior` is called by the engine (`arrive`, `finish`, `dispatchFinished`) and answers with effects (`started`, `queued`, `rejected`, `dispatched`); it never schedules events itself. For metrics it exposes `inProgress`, `queueDepth`, and optional type-specific `gauges` and `counters`. See [ADR-0006](../adr/0006-components-return-effects-to-the-engine.md) and the [component definitions guide](../architecture/component-definitions.md).

Every definition must pass a shared **contract test suite** (Liskov Substitution), `checkComponentContract`: it must eventually complete or reject every request it accepts, never complete a request twice, and report consistent metrics.

### 3.2 MVP component types

| Type | Built from | Key config (defaults) | What it teaches |
|---|---|---|---|
| **API Gateway** | `RateLimit` → `ServiceTime` | rate 10,000/s, burst 5,000, overhead ~10 ms | Account-level throttling, 429s |
| **Lambda** | `ConcurrencyLimit` (reject = throttle) + cold starts → `ServiceTime` | concurrency 1,000, cold start ~300 ms, idle timeout before an instance goes cold, compute time | Throttling; concurrency = rate × duration |
| **DynamoDB** | `RateLimit` per table → `ServiceTime` | read/write capacity per second, up to 300 s of saved-up burst capacity, ~5 ms latency | Throttling under capacity limits (partitions come later) |
| **RDS** | `ConcurrencyLimit` on connections (reject) **and** a second `ConcurrencyLimit` for query workers (queue) → `ServiceTime` | max connections 90, query workers 16, query time ~15 ms | Connection exhaustion; queueing when the database is CPU-bound |
| **SQS** | Unbounded `Queue` + pollers that pull into a consumer Lambda | consumer max concurrency (event source mapping, 10), batch size 1 for the MVP; failed messages are redelivered immediately (no visibility timeout yet) | Buffering, backlog, decoupling |

RDS has two limits on purpose. When queries arrive faster than the workers can handle them, they queue. That makes each Lambda invocation take longer, so more invocations are running at once. Each one holds a connection, so the connection limit is eventually hit. This feedback loop is the main lesson of Template A.

> **Fidelity note:** In real Lambda, a database connection opened during initialization stays open for as long as the execution environment exists, even between invocations. The MVP simplifies this to "a connection is held for the duration of an invocation". Modeling connections per environment is a later fidelity improvement. This and every other known difference from AWS is listed, with sources, in [Fidelity: where Wind Tunnel differs from AWS](fidelity.md) (this one is [LMB-8](fidelity/lambda/lambda-fidelity.md#lmb-8-rds-connections-are-held-per-invocation-not-per-environment)).

### 3.3 Workflows are call trees

A workflow describes what one user request does. Each step targets a component and can make **nested calls** while it runs. Nesting matters: a Lambda holds its concurrency slot (and its RDS connection) while it waits for its downstream calls. That's why problems downstream spread back upstream.

```ts
interface Step {
  componentId: string;
  action: "invoke" | "read" | "write" | "enqueue";
  calls?: Step[];   // made in order while this step holds its resources
  async?: Step;     // only on "enqueue": work done later, when a consumer takes the message
}
```

Example, "Create order" in Template B:

```text
api (invoke)
└─ fn-api (invoke)
   └─ orders-queue (enqueue)          ← the user's request completes once this succeeds
      └─ async: fn-writer (invoke)    ← runs later, when the queue's consumer pulls the message
         └─ orders-db (write)
```

**Validation rule:** every parent → child call must follow an edge in the architecture. The edge provides the network latency, timeout, and retry policy for that call.

### 3.4 Workloads use an open arrival model

A workload has a **mix** (relative weights of workflows) and a **profile** (target request rate over time, given as points with linear interpolation between them):

```ts
interface Workload {
  id: string;
  name: string;
  durationMs: number;
  mix: { workflowId: string; weight: number }[];
  profile: { atMs: number; requestsPerSec: number }[];
}
```

The stored document (§6) gives these times in seconds (`durationSec`, `atSec`); the document mapper converts them.

Arrivals are random (a Poisson process), following the profile's rate. Requests keep arriving at the target rate however slow the system gets. This is called an **open model**.

> **Key concept: open vs. closed workload models.** In a *closed* model, a fixed number of users each wait for a response before sending the next request. When the system slows down, they automatically send less, which hides overload. Real internet traffic behaves more like an *open* model: new users keep arriving whether or not the system is coping. Load tests that use closed models often make systems look healthier than they are. (Search: "coordinated omission".)

## 4. Simulation engine

### 4.1 Discrete-event simulation

The engine does not advance in fixed time steps. It keeps a **priority queue of future events** ordered by simulated time, repeatedly takes the earliest one, and processes it, which may schedule new events. Simulated time jumps directly from one event to the next, so idle periods cost nothing.

Internal event types (`ScheduledWork` in code): `user-due`, `attempt-reaches-target` (after edge latency), `visit-service-done`, `attempt-answered` (after edge latency), `attempt-timed-out`, `call-retry-due`, and `visit-nothing-to-deliver`. Metrics ticks are emitted by the loop itself, outside the queue, when `tickMs` is set ([ADR-0007](../adr/0007-metrics-observe-the-engine.md)). What happens is reported to an observer as `SimulationEvent`s; see the [engine guide](../architecture/simulation-engine.md#the-engine-loop-a-requests-journey).

```mermaid
stateDiagram-v2
    [*] --> Arrived
    Arrived --> Admitted: limits allow
    Arrived --> Rejected: throttled / no connection
    Admitted --> Waiting: queued for a worker
    Waiting --> Servicing: worker free
    Admitted --> Servicing: worker free
    Servicing --> CallingDownstream: has nested calls
    CallingDownstream --> Servicing: call returned
    Servicing --> Completed: work done
    Servicing --> TimedOut: edge timeout
    CallingDownstream --> Failed: downstream rejected / timed out
    Rejected --> Retrying: retry policy allows
    TimedOut --> Retrying: retry policy allows
    Retrying --> Arrived
    Completed --> [*]
    Rejected --> [*]
    Failed --> [*]
    TimedOut --> [*]
```

### 4.2 Determinism

Given the same project, workload, and **seed**, a run produces exactly the same results. This makes bugs reproducible, lets tests assert exact numbers, and allows replay later.

- All randomness comes from a `RandomSource` interface. The engine never calls `Math.random`. Because the engine lives in `domain` and `domain` cannot import from `application`, `RandomSource` is **defined in `domain`**, along with its seeded implementation (a small, pure algorithm such as mulberry32). The engine receives a `RandomSource` as a parameter, so tests can pass in a scripted one.
- Simulated time is a number of milliseconds inside the engine; the wall clock is never used.
- Events with the same timestamp are ordered by a sequence number assigned when they were scheduled.

### 4.3 Output: metrics snapshots

The engine runs as fast as it can and emits a **snapshot every simulated second** containing, per component:

- arrivals, completions, failures, rejections, timeouts
- in-progress count and queue depth (current and peak)
- latency percentiles (p50, p95, p99) from a fixed-bucket histogram
- for queue-like components, async deliveries and their latency
- each limit the component enforces, with its use and peak against it, e.g. RDS connections held out of `maxConnections` ([ADR-0014](../adr/0014-components-report-their-limits.md))
- type-specific gauges and counters, e.g. Lambda cold starts

and, per workflow, requests started, succeeded, and failed (with failures grouped by cause), and latency percentiles of successful requests. Run totals have the same shape. The engine emits ticks; a `MetricsCollector` observer builds the snapshots ([ADR-0007](../adr/0007-metrics-observe-the-engine.md), [metrics guide](../architecture/metrics.md)).

Separating computation from display is intentional: the UI replays snapshots at any speed, and the same engine can feed charts, tests, or a command-line report.

### 4.4 Scale expectations

Each request generates roughly 5 to 15 events. A 60-second run at 2,000 requests per second is about 1 to 2 million events, which should take a few seconds in a Web Worker. Much larger runs will need an aggregate (queueing-math) mode; that's a later decision.

## 5. Application layer

### 5.1 Ports

| Port | Purpose | MVP adapter |
|---|---|---|
| `ProjectRepository` | Load, save, list, and delete projects | IndexedDB (`idb`) |
| `TemplateCatalog` | List templates and load one | Bundled JSON |
| `SimulationRunner` | Start a run and stream snapshots | Web Worker (in-process for tests) |
| `Clock` | Current wall-clock time for timestamps like `createdAt`, as an ISO 8601 string | `Date` |
| `IdGenerator` | New unique IDs | `crypto.randomUUID()` |
| `StoragePersistence` | Ask the browser not to evict saved projects ([ADR-0004](../adr/0004-persist-projects-in-indexeddb.md)). Firefox prompts the user, so ask after the first project is created, not at startup | `navigator.storage.persist()` |

The repository and the catalog exchange **`ProjectRecord`s**: a domain `Project` plus `createdAt`, `updatedAt`, `source`, and `layout`. Adapters map records to and from the project document (§6), so use cases never see the stored format ([ADR-0008](../adr/0008-ports-exchange-project-records.md)). The ports are in `src/application/ports/`; in-memory fakes, a sample record, and `checkProjectRepositoryContract` are in `src/application/testing/`.

### 5.2 MVP use cases

`ListProjects`, `ListTemplates`, `CreateProjectFromTemplate`, `OpenProject`, `SaveProject`, `DeleteProject`, `RunSimulation`, in `src/application/use-cases/`. Each is a class that takes its ports in the constructor and does its work in `execute`. `OpenProject` was planned as `LoadProject` and renamed so it isn't confused with the adapter's `loadProject`, which parses documents. `ListTemplates` was added so the UI can offer templates without touching the catalog adapter.

## 6. Project document (persistence format)

This is the stored and exported shape described in ADR-0004. It is separate from the domain entities; a mapper in `src/adapters/persistence/` converts between them. In code, the shape below is defined as a Zod schema ([ADR-0005](../adr/0005-use-zod-for-schema-validation.md)) and the TypeScript types are derived from it; it's written as interfaces here for readability. Every document is parsed against the schema before it reaches the domain. In code: `projectDocumentV4Schema` (objects are strict, so unknown keys are errors) and `loadProject`, which runs the schema, then the architecture checks (`validateArchitecture` and `validateComponents`); the workflows' and workloads' checks stop a run, not loading (ADR-0019) ([domain model guide](../architecture/domain-model.md#validation-who-checks-what)).

```ts
interface ProjectDocumentV4 {
  schemaVersion: 4;            // version 1 had no step IDs and was dropped (ADR-0020); 2 → 3 dropped Lambda's `concurrency`, 3 → 4 API Gateway's `ratePerSec` and `burst`
  id: string;
  name: string;
  description?: string;
  createdAt: string;   // ISO 8601
  updatedAt: string;
  source?: { templateId: string; templateVersion: number };

  architecture: {
    components: {
      id: string;                       // stable, referenced by edges and workflows
      type: string;                     // "api-gateway" | "lambda" | "dynamodb" | "rds" | "sqs"
      name: string;
      config: Record<string, unknown>;  // validated by the component definition
    }[];
    edges: {
      id: string;
      from: string;
      to: string;
      latencyMs: number;
      timeoutMs: number;
      retry:                            // a custom policy, or the AWS SDK standard preset
        | { maxAttempts: number; backoff: "none" | "exponential" | "exponential-jitter"; baseDelayMs: number }
        | { preset: "aws-sdk-standard"; maxAttempts?: number };
    }[];
  };

  workflows: { id: string; name: string; root: StepDocument }[];
  workloads: {
    id: string;
    name: string;
    durationSec: number;
    seed: number;
    mix: { workflowId: string; weight: number }[];
    profile: { atSec: number; requestsPerSec: number }[];
  }[];

  layout: { nodes: Record<string, { x: number; y: number }> };   // keyed by component id
}

interface StepDocument {
  id: string;                  // unique among the project's steps; never shown (ADR-0020)
  componentId: string;
  action: "invoke" | "read" | "write" | "enqueue";
  settings?: Record<string, unknown>; // only the request settings the step sets (ADR-0024)
  calls?: StepDocument[];
  async?: StepDocument;
}
```

**IndexedDB layout (database version 1):** database `wind-tunnel`, one object store `projects` with key path `id` and an index on `updatedAt` for "recent projects". A `runs` store will be added in a later database version.

**Load-time checks:** the schema version is known (otherwise migrate or refuse), all IDs are unique, every edge and step points at an existing component, every step follows an edge, mix weights are positive, and the profile's times increase.

## 7. Templates

Every template uses the **same workloads**, so their results can be compared directly. Each workload has the same mix (80% *Get order*, 20% *Create order*) and seed 42; only the shape of the traffic differs. The lunch rush comes first, so it's the default.

| Workload | Profile | Length | What it tests |
|---|---|---|---|
| **Lunch rush** | 200 requests/s for 10 s, ramping to 2,000 requests/s at 20 s, holding until 40 s, then back down to 200 requests/s at 50 s | 60 s | A short spike |
| **Steady day** | 200 requests/s throughout | 60 s | Calm traffic: what a healthy run looks like |
| **Long rush** | Like the lunch rush, but holding 2,000 requests/s until 140 s, back to 200 at 150 s | 200 s | The same spike held for two minutes: a queue whose consumers can't keep up |

Each template's expected behavior below is for the lunch rush. What the other two workloads show is at the end of this section.

### Template A: "Serverless API with RDS"

```mermaid
flowchart LR
    U((Users)) --> API[API Gateway]
    API --> FN[Lambda: fn-orders]
    FN --> DB[(RDS: orders-db<br/>90 connections, 16 workers)]
```

- *Get order:* api → fn-orders → orders-db (read)
- *Create order:* api → fn-orders → orders-db (write)

**Expected behavior:** At 200 requests/s everything is fine. During the spike, queries arrive faster than 16 workers can handle them, so they queue, invocations get longer, and Lambda concurrency rises past 90. Every invocation beyond that can't get a connection and fails. Errors and p99 latency both jump.

### Template B: "Serverless API with DynamoDB + SQS"

```mermaid
flowchart LR
    U((Users)) --> API[API Gateway]
    API --> FN[Lambda: fn-api]
    FN --> DDB[(DynamoDB: orders-read)]
    FN --> Q[[SQS: orders-queue]]
    Q --> W[Lambda: fn-writer<br/>max concurrency 15]
    W --> DB[(RDS: orders-db)]
```

- *Get order:* api → fn-api → orders-read (read)
- *Create order:* api → fn-api → orders-queue (enqueue), then later fn-writer → orders-db (write)

**Expected behavior:** Reads go to DynamoDB, which has capacity to spare. Writes are accepted as soon as they're queued, so API latency stays flat. During the spike the queue grows, then empties after the spike ends. fn-writer never uses more than 15 connections, so RDS never runs out.

> **Key concept: what Template B costs.** Users get "accepted" (HTTP 202) instead of "done" for writes, and a write may be visible only after the queue catches up. Reading data that may briefly be out of date (eventual consistency) is the price of absorbing spikes.

If M1 shows these two behaviors clearly, the concept works.

### Template files and their settings

Templates A and B are `src/adapters/templates/template-a.json` and `template-b.json` (ADR-0004), and load through `loadProject`. Their components use their type's defaults except where noted. JSON can't hold comments, so the reasons for their other settings are recorded here; Template C's are in [its own table](#template-cs-settings):

| Setting | Value | Why |
|---|---|---|
| API Gateway → Lambda edges | 1 attempt, 29 s timeout | API Gateway doesn't retry integrations (APIGW-3); 29 s is the REST API integration maximum (ENG-5) |
| Lambda → RDS edges | 1 attempt, 5 s timeout | Database drivers don't retry by default (Assumption) |
| fn-api → orders-read | AWS SDK standard: 4 attempts, full jitter, from 1,000 ms after a throttle and 25 ms after a transient error | The AWS SDK's DynamoDB client retries a throttle on its own (ENG-2) |
| fn-api → orders-queue | 3 attempts, exponential jitter, 50 ms base | Like the AWS SDK's standard mode (ENG-2) |
| orders-queue → fn-writer | 1 attempt | SQS redelivers failed messages itself (SQS-1) |
| orders-read `readUnitsPerSec`, `burstSec` | 2,500, 5 | Read units a second: headroom over the 1,600 reads/s peak, which draws about 800 units/s at half a unit per default read, without leaning on a full 300 s bucket, which would hide throttling (DDB-2) |
| orders-queue `consumerMaxConcurrency` | 15 | Low enough that the backlog grows during the spike, high enough that it drains before the run ends (see below). Tried: 40 and 20 left almost no backlog; 12 left 825 messages at 60 s |
| Edge latencies | 1–2 ms | Same-Region calls; nonzero so redelivery loops advance time |
| Steady day rate | 200 requests/s | The lunch rush's calm rate. At 250, nothing fails, but Template A's 16 query workers all fill at once on two of the three test seeds, so the run no longer shows clear headroom |
| Long rush peak | 2 minutes, then calm until 200 s | The shortest peak whose slowest writes (p99) land later than API Gateway's 29 s integration timeout: a write no synchronous API could have waited for. A 90 s peak lands them in about 25 s; 300 s lands them in 83 s but takes 25 s to simulate. The backlog is empty by about 187 s on every test seed |

### What the templates show under the lunch rush (after the M1 tuning pass)

Seed 42; other seeds give similar numbers. The full reports are in `src/adapters/cli/reports/`, and `src/adapters/templates/scenarios/lunch-rush.suite.ts` asserts these lessons with loose thresholds on three seeds.

| | Template A | Template B |
|---|---|---|
| Failed requests | 44% (28,841), all `orders-db: too-many-connections` | 0 |
| When | From about 14 s to 47 s, during the ramp and peak; none before or after | n/a |
| RDS connections | 90 of 90 (16 running queries, 74 waiting) through the peak | At most 15 (the consumer cap) |
| User-facing p99 (successful requests) | About 120 ms calm, 210 ms at peak | About 110 ms throughout |
| Queue backlog | n/a | Grows from about 17 s to a peak of 1,937 messages at about 42 s, empty by 54 s |
| Time until a write lands (p99) | Same as the response | 6.2 s |

Template A's p99 rises less than you might expect, because refused requests fail fast and latency counts only successful ones. The error rate carries its lesson. In AWS, the lesson would be stronger (LMB-8, RDS-2, RDS-4).

### The steady day and the long rush

The other two workloads split the templates differently: under the steady day both are healthy, and under the long rush Template B fails nothing but falls behind. Seed 42 again; `npm run simulate -- --template <id> --workload <id>` prints the full reports.

| | Template A | Template B |
|---|---|---|
| **Steady day** | No failures. Busiest limit: orders-db's query workers, at most 14 of 16 busy; connections at most 14 of 90 | No failures. Writes land within 248 ms (p99). The consumer cap fills only in the first second, while fn-writer cold-starts |
| **Long rush: failed requests** | 51% (139,042), all `orders-db: too-many-connections`, in every second from 15 s to 146 s; none after | 0 |
| **Long rush: queue backlog** | n/a | Grows by about 85 messages a second for the whole peak, because writes arrive at about 400 a second and 15 consumers deliver about 315. Peaks at 10,197 at 142 s, empty by 185 s |
| **Long rush: writes** | Same as the response | Answered within 114 ms (p99), but land 32.6 s later (p99), past API Gateway's 29 s timeout |

Under the long rush, Template B degrades without failing: a finding for it is a warning, not an error. It's also the only workload that would catch a read capacity too small to last a long peak: with `readUnitsPerSec` cut to 1,500 and *Get order*'s read strongly consistent, so each read takes a whole unit ([findings §1.7](findings.md#17-variant-template-b-long-rush-read-capacity-cut-to-1500-a-second-failing)), the lunch rush still fails nothing, because the 5 s burst bucket covers its 20 s peak, but the long rush empties the bucket. Reads then fail as `orders-read: throttled` after their retries, and `fn-api` throttles too, because its invocations hold their concurrency while they wait to retry. Findings §1.7 explains the run.

### Template C: "Serverless API with an authorizer"

An API whose bottleneck is authorization, and whose fix is the authorizer's cache. It's the path Verified Permissions sets up when a policy store is linked to an API and a Cognito user pool: API Gateway sends each request's token to a Lambda authorizer, which asks Verified Permissions (`IsAuthorizedWithToken`) whether to allow it. A policy store answers 200 of those a second (AVP-1), a tenth of the lunch rush's peak.

```mermaid
flowchart LR
    U((Users)) --> API[API Gateway]
    API -->|authorizer, cache off| AUTH[Lambda: fn-authorizer]
    AUTH --> AVP[Verified Permissions: policy-store<br/>200 token checks/s]
    API --> FN[Lambda: fn-orders]
    FN --> DDB[(DynamoDB: orders-table)]
    POOL[Cognito: user-pool]
```

- *Get order:* api → fn-authorizer → policy-store (`is-authorized-with-token`), then api → fn-orders → orders-table (read)
- *Create order:* the same authorizer, then api → fn-orders → orders-table (write)

The authorizer is API Gateway's first call, with the authorizer role ([ADR-0029](../adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md)). The integration behind it is one function and a table with capacity to spare, so the only limit a run reaches is Verified Permissions'.

**The user pool is on the canvas, but no workflow calls it.** Users sign in once a session, and each request's token is checked by Verified Permissions, not by the pool, so a request sends the pool nothing. These workloads have no sign-in workflow; the pool's own quota (120 sign-ins a second per account) is a lesson for a workload that has one.

**The template ships with the cache off,** so a run shows the problem. Each authorizer step carries API Gateway's cache with `ttlSeconds` 0, which turns it off, and `hitRatio` 0.99, so turning it on means only setting the TTL to 120 s, the TTL of the authorizer Verified Permissions sets up. Until a user can do that in the app ([#450](https://github.com/alanbickel/wind-tunnel/issues/450)), a variant run does it.

**Expected behavior:** With the cache off, every request calls Verified Permissions. At 200 requests a second it's at its limit already, and during the spike it refuses nine calls in ten. API Gateway fails each such request as `authorizer-failed`, with the throttle as its cause, and the finding's fixes lead with the cache. With the cache on, a cached decision skips both the authorizer's invocation and its Verified Permissions call ([ADR-0028](../adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md)), so few calls reach Verified Permissions: 206 in the lunch rush's first second, while the cache is empty, at most 148 in any second after it, and almost none by the peak. Nothing fails ([findings §1.10](findings.md#110-variant-template-c-lunch-rush-authorizer-cache-on-healthy)).

> **Key concept: a cache needs a margin for its warm-up.** At the peak, 2,000 requests a second against a limit of 200 means the cache must answer nine lookups in ten. A 90% hit ratio isn't enough, though: the cache starts empty, and every caller's first request misses. Those first requests crowd into the ramp, so misses run well above the steady rate just when traffic climbs.

#### Template C's settings

The template is `src/adapters/templates/template-c.json`. Components use their type's defaults except where noted:

| Setting | Value | Why |
|---|---|---|
| Authorizer cache `ttlSeconds` | 0 (off); 120 in the cache-on variant | Ships off so the run shows the problem. 120 s is the TTL of the authorizer Verified Permissions sets up for an API (Documented: [policy stores linked to an API and a user pool](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/policy-stores_api-userpool.html)) |
| Authorizer cache `hitRatio` | 0.99 | One request in a hundred misses: each signed-in user makes about 100 requests in 2 minutes, about one a second at the peak, a chatty client such as one polling for its order's status. Tried in a prototype: 0.95 still failed 12% of the cache-on lunch rush during the cache's warm-up, because a caller's first request always misses, so the ratio sets the number of distinct callers: the lunch rush's roughly 66,000 requests at 0.95 are about 20 requests a caller, so about 3,300 callers whose first requests miss during the ramp (at 0.99, about 100 requests a caller and 650 callers); 0.98 cleared the lunch rush but failed 117 requests in the long rush's warm-up, whose higher mean rate gives it more callers. At 0.99, Verified Permissions' bucket was never more than 29% drawn on any workload or seed |
| fn-authorizer `computeTime` | lognormal, median 5 ms, p99 20 ms | Assumption: the authorizer only reads the token and forwards it; its time is its Verified Permissions call |
| fn-authorizer → policy-store edge | 1 attempt, 5 s timeout | AVP-7: in AWS the authorizer's SDK retries a throttle, which this template leaves out |
| API Gateway → Lambda edges | 1 attempt, 29 s timeout | As Templates A and B (APIGW-3, ENG-5) |
| fn-orders → orders-table | AWS SDK standard retries, 5 s timeout | As Template B's fn-api → orders-read: the AWS SDK's DynamoDB client retries a throttle on its own (ENG-2) |
| Edge latencies | 1–2 ms | As Templates A and B: same-Region calls |
| orders-table | 2,500 read and 500 write units a second, 5 s burst, as Template B's orders-read | Capacity to spare at the peak: 1,600 reads and 400 writes a second |
| Account group | Every component in one account, `prod` | The authorizer and the handler share the account's Lambda concurrency (1,000), as they do in AWS. At the peak they hold about 110 slots |

#### What Template C shows

The shipped template, on seed 42 ([findings §1.9 to §1.11](findings.md#19-template-c-lunch-rush-failing)). `src/adapters/templates/scenarios/auth-path.suite.ts` asserts the lessons with loose thresholds: the lunch rush's on three seeds, and the steady day's on seed 42 only, because two known fidelity gaps ([AVP-1](fidelity/verified-permissions/verified-permissions-fidelity.md#avp-1-each-rates-burst-is-one-second-of-requests), [AVP-7](fidelity/verified-permissions/verified-permissions-fidelity.md#avp-7-template-cs-authorizer-doesnt-retry-a-throttled-call)) decide its few failures.

| | Cache off (as shipped) | Cache on (variant) |
|---|---|---|
| **Lunch rush: failed requests** | 82% (53,898), all `API Gateway: authorizer failed: policy-store: throttled`, from 11 s to 52 s | 0 |
| **Lunch rush: Verified Permissions** | Its bucket out in every second of the spike; every request calls it, so at the 2,000 a second peak 1,800 of 2,000 calls (90%) are refused, and over the run 53,898 of 65,970 (82%) | At most 55 of 200 tokens drawn; 98% of lookups hit (every miss is a key's first lookup, or one whose call is in flight) |
| **Lunch rush: user-facing p99** | 185 ms (*Get order*) and 260 ms (*Create order*), of the requests that succeed | 114 ms and 108 ms: a hit skips the authorizer's invocation |
| **Steady day** | At the limit: 200 requests a second against 200. Seed 42 fails 4 requests from 55 s to 57 s; seeds 7 and 2026 fail none, with the bucket up to about half drawn | No failures; after the first second, at most 3 of the bucket's 200 tokens drawn |
| **Long rush** | 85% failed, as the lunch rush but longer. No run is recorded: it adds nothing the lunch rush doesn't show | No failures; no run is recorded |

The steady day with the cache off is a lesson of its own: calm traffic already uses the whole quota, so there's no headroom, and whether a second throttles is down to chance. Lambda concurrency never comes near its limit (at most 105 of 1,000 in the lunch rush), so the finding is Verified Permissions', not the authorizer function's.

## 8. Testing strategy

| Layer | Test type | Notes |
|---|---|---|
| Domain primitives | Unit tests | Exact numbers, thanks to determinism |
| Component definitions | Shared contract tests | Every type runs the same suite |
| Engine | Scenario suites (`src/adapters/templates/scenarios/`, run by `src/adapters/templates/runs/`) | Templates as fixtures; assert broad outcomes ("A has >5% errors during the spike; B has <0.1%") rather than exact values, so tuning doesn't break tests |
| Persistence adapter | Integration tests | `fake-indexeddb` in Node |
| UI | Component tests | Added in M3; kept light |

## 9. Decisions and open questions

- **Validation:** Zod, per [ADR-0005](../adr/0005-use-zod-for-schema-validation.md).
- **Headless runner:** M1 includes a small Node script (`npm run simulate -- --template template-a`) that prints a text report. It stays useful after M1 for debugging and benchmarks.
- **Canvas and charts:** React Flow ([ADR-0010](../adr/0010-draw-diagrams-with-react-flow-behind-our-own-component.md)) and Recharts ([ADR-0011](../adr/0011-draw-charts-with-recharts-behind-our-own-components.md)), each imported only by the folder that wraps it.
