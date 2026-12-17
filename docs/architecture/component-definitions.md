# Component Definitions: How Service Types Plug Into the Engine

A short introduction to how a cloud service type (Lambda, RDS, …) is described in code and how the engine talks to it. For maintainers new to the code. Read [How the simulation engine works](simulation-engine.md) first; this page builds on its behavior primitives. The decision behind the design is [ADR-0006](../adr/0006-components-return-effects-to-the-engine.md).

Code: [`src/domain/components/`](../../src/domain/components/).

## Sections

Read this index, then only the section you need.

- [Three pieces](#three-pieces): definition, registry, and behavior, and how they connect to the engine
- [The conversation: calls in, effects out](#the-conversation-calls-in-effects-out): the effects a behavior returns and a request's life at one component
- [Worked example](#worked-example): traces of a worker pool and a queue
- [The AWS types](#the-aws-types): each registered type's limits, rejections, and config, and the seams between them
- [Rejection reasons](#rejection-reasons): the closed set of reasons and their error kinds
- [What a full limit does](#what-a-full-limit-does): a limit refuses or makes work wait
- [Request settings](#request-settings): what one call tells the component about itself
- [Account limits](#account-limits): limits shared by every component of a type in an account
- [Caches](#caches): how a type's components come to own the cache that guards a call
- [Authorizers](#authorizers): how a type opts in to authorizing another component's requests
- [The contract every definition must pass](#the-contract-every-definition-must-pass): what `checkComponentContract` enforces
- [Type-specific validation](#type-specific-validation): the three checks that ask the registry about types
- [Writing a new definition: checklist](#writing-a-new-definition-checklist): the steps, and which test fails for each missed piece

> **Status:** the interface, registry, validation, contract checker, and nine AWS service types exist, and the [engine](simulation-engine.md#the-engine-loop-a-requests-journey) drives them.

## Three pieces

How they connect to the rest of the code (the [legend](architecture-overview.md#the-system-at-a-glance) explains the colors):

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 320}}}%%
flowchart TB
    eng["<b>Engine</b><br/>[domain/engine]<br/>Topology, Simulation"]:::external
    load["<b>loadProject, SaveProject, RunSimulation</b><br/>[adapters, application]"]:::external
    tests["<b>Each definition's tests</b>"]:::external
    subgraph comp["domain/components"]
        def["<b>ComponentDefinition</b><br/>[Component: one per type, aws/*.ts]<br/>Config schema, defaults, actions, build()"]:::component
        reg["<b>ComponentRegistry</b><br/>[Component: ComponentRegistryMap]<br/>Looks definitions up by type, parses configs"]:::component
        beh["<b>ComponentBehavior</b><br/>[Component: aws/*-behavior.ts, or the shared base]<br/>One component's state during one run"]:::component
        val["<b>validateComponents, findStepIssues</b><br/>[Component]<br/>Type-specific checks: architecture, then runs"]:::component
        contract["<b>checkComponentContract</b><br/>[Component: with ContractHarness]<br/>Plays the engine's part against a definition"]:::component
    end
    prim["<b>Behavior primitives</b><br/>[domain/behaviors]<br/>RateLimit, ConcurrencyLimit, Queue, ServiceTime"]:::external
    def -->|"registered in"| reg
    eng -->|"build(config) per run"| reg
    reg -->|"definition.build()"| beh
    eng -->|"arrive, finish;<br/>effects back"| beh
    load -->|"findArchitectureIssues,<br/>findRunIssues"| val
    val -->|"looks up types, parses configs"| reg
    tests -->|"checkComponentContract(definition)"| contract
    contract -->|"build() per run"| def
    beh -->|"built from"| prim
    style comp fill:none,stroke:#666,stroke-dasharray:5 5
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef external fill:#999,stroke:#6b6b6b,color:#fff
    classDef planned fill:#fff,stroke:#1168bd,color:#1168bd,stroke-dasharray:5 5
```

| Piece | What it is | File |
|---|---|---|
| **Definition** | Static description of one type: its config schema (Zod), defaults, the actions it accepts, the request settings each action takes, and a `build` function | [`component-definition.ts`](../../src/domain/components/component-definition.ts) |
| **Registry** | Looks definitions up by `type` string. Parses configs and request settings, so callers don't need to know each type's shapes | [`component-registry.ts`](../../src/domain/components/component-registry.ts) |
| **Behavior** | The state of one component during one run: limits, wait lines, warm instances. Built fresh for each run | [`component-behavior.ts`](../../src/domain/components/component-behavior.ts) |

Adding a service type means writing a definition and registering it. The engine doesn't change.

## The conversation: calls in, effects out

A behavior never schedules events and never reads a clock. The engine calls it and it replies with **effects**, which the engine turns into events:

| Effect | Meaning | The engine then… |
|---|---|---|
| `started` (+ `serviceMs`) | This request begins work now | schedules the end of its service time, then makes its nested calls |
| `queued` | It's waiting inside the component | does nothing; a later call will return `started` for it |
| `rejected` (+ reason) | It didn't get in (e.g. `"throttled"`) | fails the call; the edge's retry policy may try again |
| `dispatched` | Start this request's `async` step now (queue types only) | runs the async step, then reports back with `dispatchFinished` |
| `denied` | This request's answer is no (authorizer types only), returned before it finishes | lets its work finish, then answers its authorizer step with a deny; throws for any other step |

The life of one request at one component:

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Queued: arrive → queued
    [*] --> Started: arrive → started
    [*] --> Rejected: arrive → rejected
    Queued --> Started: someone else's finish → started
    Started --> Finished: finish (engine: service time and nested calls done)
    Finished --> Dispatched: dispatched (queue types)
    Dispatched --> Finished: dispatchFinished ✗ (redeliver later)
    Dispatched --> [*]: dispatchFinished ✓
    Finished --> [*]
    Rejected --> [*]
```

Besides effects, a behavior exposes `inProgress` and `queueDepth`, and optionally its `limits` (live views of each concurrency or rate limit it enforces, e.g. RDS `connections`), type-specific `gauges` (sampled values), and `counters` (running totals, e.g. Lambda `coldStarts`). The engine reads them for [metrics](metrics.md#limits-and-their-use).

Nothing is ever cancelled. If a caller times out, the engine stops waiting for the answer, but the work here continues and is finished normally, just as a database keeps running a query after the Lambda that sent it gave up.

## Worked example

From [`component-behavior.txt`](../../src/domain/traces/component-behavior.txt), generated by a test using two of the test definitions in [`testing/fake-definitions.ts`](../../src/domain/components/testing/fake-definitions.ts). They're also the simplest reference implementations to copy from.

A pool of 2 workers with room for 1 waiter. Note `finish a` returning `started c`: the freed worker goes straight to the waiter, so the engine learns that a *different* request has started.

```text
t(ms)  engine calls  effects returned        inProgress  queueDepth
0      arrive a      started a (10 ms)       1           0
0      arrive b      started b (10 ms)       2           0
0      arrive c      queued c                2           1
0      arrive d      rejected d: queue-full  2           1
10     finish a      started c (10 ms)       2           0
10     finish b      (none)                  1           0
20     finish c      (none)                  0           0
```

A queue with one consumer. Sending a message is a short piece of work (`started`, 1 ms). Once the send finishes, the message waits in the backlog until a consumer is free. A failed delivery goes back to the end of the queue:

```text
t(ms)  engine calls           effects returned   inProgress  queueDepth
0      arrive m1 (enqueue)    started m1 (1 ms)  1           0
0      arrive m2 (enqueue)    started m2 (1 ms)  2           0
1      finish m1              dispatched m1      1           0
1      finish m2              (none)             0           1
30     dispatchFinished m1 ✗  dispatched m2      0           1
55     dispatchFinished m2 ✓  dispatched m1      0           0
80     dispatchFinished m1 ✓  (none)             0           0
```

## The AWS types

Code: [`src/domain/components/aws/`](../../src/domain/components/aws/). `createAwsComponentRegistry()` returns a registry with all nine.

| `type` | Built from | Rejects with (`rejectionReasons`, with each one's error kind) | Key config | Reports limits (when full) |
|---|---|---|---|---|
| `api-gateway` | `RateLimit` → overhead | `throttled` (HTTP 429): throttling | `overhead` | `requestRate` (refuses; the account's, shared by its APIs) |
| `lambda` | `ConcurrencyLimit` (reject) + `RateLimit` of 10 × concurrency a second + warm environments → cold start + compute | `throttled`: throttling | `coldStart`, `idleTimeoutSec`, `computeTime` | `concurrency`, `requestRate` (both refuse; the account's, shared by its Lambda functions) |
| `dynamodb` | one `RateLimit` for reads, one for writes → latency | `throttled`: throttling | `readUnitsPerSec`, `writeUnitsPerSec`, `burstSec`, `latency` | `readUnits`, `writeUnits` (both refuse) |
| `rds` | `ConcurrencyLimit` on connections (reject) → `ConcurrencyLimit` on query workers (queue) → query time | `too-many-connections`: transient | `maxConnections`, `queryWorkers`, `queryTime` | `connections` (refuses), `queryWorkers` (waits, holding `connections`) |
| `s3` | one `RateLimit` for reads, one for writes → a latency for each | `slow-down` (HTTP 503 Slow Down): throttling | `readsPerSec`, `writesPerSec`, `readLatency`, `writeLatency` | `readRate`, `writeRate` (both refuse) |
| `cognito` | one `RateLimit` that sign-ins and refreshes share → a latency for each | `too-many-requests` (`TooManyRequestsException`): throttling | `signInLatency`, `refreshLatency` | `userAuthentication` (refuses; the account's, shared by its user pools) |
| `verified-permissions` | one `RateLimit` for `IsAuthorized`, one for `IsAuthorizedWithToken` → a latency for each | `throttled` (`ThrottlingException`): throttling | `isAuthorizedPerSec`, `isAuthorizedWithTokenPerSec`, `isAuthorizedLatency`, `isAuthorizedWithTokenLatency` | `isAuthorizedRate`, `isAuthorizedWithTokenRate` (both refuse) |
| `neptune` | `CountingSemaphore` on query threads (queue, with a line of 8,192) → the step's `queryTime` | `throttled` (`ThrottlingException`): throttling | `queryThreads`; each step's `queryTime` ([request setting](#request-settings)) | `queryThreads` (waits, holding nothing; refuses once the line is full) |
| `sqs` | send latency → unbounded `Queue` → at most `consumerMaxConcurrency` dispatched at once | never | `consumerMaxConcurrency`, `sendLatency` | `consumerConcurrency` (waits, holding nothing) |

Durations (`overhead`, `coldStart`, …) are distributions from [`distribution.ts`](../../src/domain/random/distribution.ts); defaults are mostly lognormal, given as a median and a p99.

A few things to know:

- **API Gateway, DynamoDB, S3, Cognito, and Verified Permissions share one base.** Each is a spec for `rateLimitedServiceDefinition` ([`rate-limited-service.ts`](../../src/domain/components/rate-limited-service.ts)), not a behavior of its own: its limits, and for each action the limit it takes from, what a request costs (one token unless the action gives a `cost`, [worked out from its request settings](#request-settings)), and the setting its service time comes from. Two actions may share either a limit or a latency; the spec says which. The base refuses with the type's one reason when a bucket holds less than the request's cost, and builds a [`RateLimitedServiceBehavior`](../../src/domain/components/rate-limited-service-behavior.ts). Lambda, RDS, and SQS hold work or make it wait, so they keep their own behaviors.
- **Lambda cold starts are checked lazily.** Each finished invocation leaves a warm environment. An arriving request takes the most recently used one; environments idle longer than `idleTimeoutSec` are dropped at that moment. The concurrency slot covers the cold start, the compute time, and every nested call.
- **RDS holds a connection while a query waits for a worker.** That's what turns "the database is busy" into "the database refuses connections".
- **DynamoDB charges by the request.** A read takes read units by its step's `itemSizeKb` and `consistency`, a write takes write units by `itemSizeKb`, through the base's `cost`; a default read takes half a unit. Its bucket starts full (`burstSec`), and each bucket holds at least the largest request, so a 400 KB item isn't refused for ever (DDB-6).
- **S3, Cognito, and Verified Permissions hold one second of requests** in each bucket, start full, and have no burst setting. Each component stands for one key prefix or policy store, so quotas AWS shares more widely are per component here. (Cognito's rate is the account's.) The reasons are in the fidelity entries: S3-1 to S3-3, COG-2, COG-3, AVP-1, AVP-2, and AVP-4.
- **Neptune's query time comes only from the step.** A graph query's time depends on the query and the graph, so `queryTime` is a request setting on each `read` and `write` and the component has no latency setting (NEP-3). The behavior samples it in `arrive`, and keeps a waiting query's time until a thread frees up. The line of 8,192 is fixed, as AWS fixes it, and a query past it is refused as `throttled`.
- **SQS redelivers failed messages immediately**, to the back of the backlog. Real SQS waits for the visibility timeout and can move a message to a dead-letter queue; both need a timer effect, which ADR-0006 leaves for later.

Each type's fidelity page, in [`docs/design/fidelity/`](../design/fidelity/), has its AWS claims and the tag on each; the definition file in `aws/` has its defaults and ranges.

From [`aws-components.txt`](../../src/domain/traces/aws-components.txt). Lambda: two cold starts, a throttle, a warm reuse, and a cold start again after a long idle period:

```text
t(ms)  engine calls  effects returned       inProgress  queueDepth  why
0      arrive a      started a (320 ms)     1           0           cold start
0      arrive b      started b (320 ms)     2           0           cold start
0      arrive c      rejected c: throttled  2           0           2 of 2 busy
320    finish a      (none)                 1           0           a's env is warm
320    finish b      (none)                 0           0           b's env is warm
400    arrive d      started d (20 ms)      1           0           warm
420    finish d      (none)                 0           0
90000  arrive e      started e (320 ms)     1           0           idle > 60 s: cold
```

RDS with 3 connections and 1 worker. Queries b and c hold connections while they wait, so d is refused even though the database is only running one query:

```text
t(ms)  engine calls  effects returned                  inProgress  queueDepth  why
0      arrive a      started a (15 ms)                 1           0           connection 1
0      arrive b      queued b                          1           1           connection 2
0      arrive c      queued c                          1           2           connection 3
0      arrive d      rejected d: too-many-connections  1           2           no connection
15     finish a      started b (15 ms)                 1           1           worker passes to b
15     arrive e      queued e                          1           2           a's connection
30     finish b      started c (15 ms)                 1           1
45     finish c      started e (15 ms)                 1           0
60     finish e      (none)                            0           0
```

## Rejection reasons

A rejection carries a reason, such as `too-many-connections`. With the component's ID, it's the cause of the failure the findings explain ([findings design §2.4](../design/findings.md#24-how-a-failure-reaches-a-finding)). Each type lists every reason it may reject with in its definition's `rejectionReasons` ([ADR-0016](../adr/0016-component-types-list-every-rejection-reason.md)), a record from each reason to its error kind: `{ "too-many-connections": "transient" }`. The set is closed: the contract fails a rejection whose reason isn't on it. A reason means something only within its type, so two types may use the same one. `timeout` is never on a list: the engine puts it on a failure when a caller stops waiting.

A reason is one of these kinds:

- **A limit's refusal:** a limit refuses work when it's full, and declares this reason ([What a full limit does](#what-a-full-limit-does)). Such a reason has one more rule: it's used only while its limit is exhausted, so the findings can name the limit behind a failure. RDS's `too-many-connections` is one.
- **Any other reason**, such as a failed validation: a reason on the list that no limit declares. No rule ties it to a limit. No type has one yet.

Give each reason the error kind the AWS SDKs would give the error AWS answers with, as its fidelity profile records ([ADR-0025](../adr/0025-give-each-failure-an-error-kind-and-retry-by-it.md)):

- **`throttling`:** AWS refused for a rate or a quota, such as a 429 or `ProvisionedThroughputExceededException`. Retryable.
- **`transient`:** a failure that may pass, such as a 500, a 503 with no throttling code, or a dropped connection. Retryable.
- **`non-retryable`:** an error retrying can't fix, such as a `ValidationException`. The engine never retries it, however many attempts the edge has left.

The engine's own failures are transient, except `denied` (below). The transient ones are a timeout; `authorizer-failed`, when a component's authorizer step fails, with the authorizer's failure as its `cause` ([ADR-0029](../adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md) decision 2.3); and a failure from further down when it reaches the caller of the component it passed through (its cause stays the same; see [ENG-8](../design/fidelity/engine-and-edges.md#eng-8-a-failure-from-further-down-is-retryable-at-every-caller)). `denied`, when a component's authorizer step denies, is non-retryable, as API Gateway answers a deny with a 401 or 403 (ADR-0029 decision 2.2). A cause never nests: it's always the innermost failure. No type rejects with the engine's reasons or lists them. A different kind means a different reason: a type can't reject one reason with two kinds.

Keep each reason in one constant, used by the rejection, the list, and the limit that declares it, if any. `rds-behavior.ts` exports `TOO_MANY_CONNECTIONS`, and `rds.ts` gives its `reason` a kind. A type on the shared base gives its one reason's kind as the spec's `refusalKind`.

| Mistake | Caught by |
|---|---|
| A rejection whose reason isn't in `rejectionReasons` | The contract |
| `rejectionReasons` lists `timeout` | The contract |
| A reason whose kind isn't an error kind | The contract, and the types |
| A listed reason that the behavior never uses | Nothing: the contract sees only the reasons its scenario causes |

## What a full limit does

Each limit's `whenFull` says what happens to the next request once the limit is full ([ADR-0015](../adr/0015-findings-come-from-registered-detectors.md)):

- **It refuses:** the request is rejected, with the reason the limit declares, which must be one of the type's rejection reasons. RDS `connections` refuses with `too-many-connections`. Every token bucket refuses.
- **It makes work wait:** the request waits inside the component, and nothing is rejected. A waiting request may **hold** another limit of the same component while it waits, and the limit declares which. RDS `queryWorkers` makes queries wait, each holding one of the `connections`; SQS `consumerConcurrency` makes messages wait, holding nothing.

| Mistake | Caught by |
|---|---|
| A token bucket that declares it waits; a refusal that names a held limit; a wait with a reason | The types: `WhenFull` is a discriminated union, and a `RateLimitGauge` takes only a refusal |
| A refusing limit whose reason isn't in `rejectionReasons` | The contract |
| A limit's reason used while that limit has room (the wrong limit declares it) | The contract |
| A declaration that changes during a run; a held limit that's missing, is the limit itself, or doesn't refuse | The contract |
| A limit that refuses but declares a wait, when its reason is listed: the rejection reads as one with no limit behind it | Not the contract. The type's own `limitValues` test, and for the template types the rejection-reason tests in [`describeRejectionReasons`](../../src/adapters/templates/testing/describe-rejection-reasons.ts), which check whole runs |

## Request settings

A component's config is the same for every call; a request's **settings** are what one call tells the component about itself: a DynamoDB read's item size, an S3 object's size, a query's time. They're on the step that makes the call, since one table serves a 200-byte lookup in one workflow and a 40 KB history in another ([ADR-0024](../adr/0024-carry-request-settings-on-the-step.md)).

**Config or request settings?** A setting that's the same for every call to a component goes in `configSchema`. One that differs between calls to the same component, because it describes the request rather than the service, goes in `requestSettings`. Until a step can carry a mix, requests that vary within one call (mostly small reads, a few large ones) are modeled as one workflow per kind, weighted in the workload's mix ([ADR-0024, What this leaves open](../adr/0024-carry-request-settings-on-the-step.md#what-this-leaves-open)).

A type declares them per action, because a `read` and a `write` take different ones:

```ts
// From testing/fake-definitions.ts: the test item store's reads take settings; its writes take none.
export const itemStoreReadSettings = z.strictObject({
  itemSizeKb: z.number().int().min(1).max(400).default(4),
  msPerKb: z.number().nonnegative().default(1),
  consistency: z.enum(["eventual", "strong"]).default("eventual"),
});

export const itemStoreDefinition: ComponentDefinition<ItemStoreConfig> = {
  // …
  actions: ["read", "write"],
  requestSettings: { read: itemStoreReadSettings },
};
```

- **Every field has a `.default()`,** so the schema parses `{}`: a step stores only what it sets, and parsing fills in the rest. That's why the defaults are in the schema here, not in a separate object as `defaultConfig` is for config.
- **The schema is strict,** so a key the action doesn't take is an issue. An action with no schema takes none: no settings, or `{}`.
- **`arrive` gets them in `settings`,** parsed, with every default filled in, and `{}` for an action that takes none. The topology parses each step's settings once, when the run is built, so nothing is parsed per arrival. `ArriveInput` isn't generic over each action's settings, so a behavior reads them through a cast to its schema's output type (the registry parsed them with that schema), and its tests show the values it reads. `finish` doesn't get them: keep what you need with the request you hold.
- **A rate-limited type can charge by them.** An action in a `rateLimitedServiceDefinition` spec may give a `cost`: a function from the request's settings to the tokens it takes, any positive number, such as half a read unit. A request is refused if its bucket holds less than its cost, and the limit's `taken` adds up the costs, so it counts tokens, not requests. The limit's burst must hold the largest cost, or a request that costs more is refused for ever. An action without a `cost` takes one token. DynamoDB is the first type to give one.
- **A setting may be a distribution,** sampled in `arrive` from the random source `build` got, so a run stays deterministic for a seed.
- **The registry** checks and parses them for everyone else: `checkSettings(action, settings)` gives issues with paths relative to the settings, and `parseSettings(action, settings)` fills in the defaults and throws on invalid ones.

## Account limits

A type whose limits belong to the AWS account and Region, shared by every component of the type in one account, declares `accountLimits` ([ADR-0027](../adr/0027-share-account-level-limits-across-an-account-group.md)). Its `quotaSchema` follows the rules for request settings: strict, with a `.default()` on every field, which are AWS's defaults. An account group stores only the quotas it changes, by type; components in no account group are in the implicit account, which always has the defaults. Its `build` takes the parsed quotas and the configs of the account's components of the type, and returns the state they share (opaque to the engine) and the views of its limits. The engine calls it once per account and type before it builds the members, and passes the state to each member's `build` as `context.accountState`.

Lambda is the worked example ([`aws/lambda.ts`](../../src/domain/components/aws/lambda.ts)). Its `quotaSchema` holds `concurrency` (default 1,000), its builder makes one `ConcurrencyLimit` and one `RateLimit` of 10 × `concurrency` a second for the account, and every function's behavior takes from them. A function's config has no `concurrency`. The account reports both limits once, so a member doesn't. Declare only the limits AWS counts per account: Verified Permissions' quotas are per policy store, so it declares none.

A type built on `rateLimitedServiceDefinition` ([`rate-limited-service.ts`](../../src/domain/components/rate-limited-service.ts)) declares its account's rate limits in its spec's `accountLimits`, a quota schema and a bucket for each limit, and an action names one as its `limit`; the helper builds the account's buckets and takes the type's refusal from the spec. API Gateway's request rate and Cognito's `UserAuthentication` rate are declared this way.

## Caches

A type whose components answer some calls from a cache (API Gateway's authorizer cache, CloudFront, ElastiCache) declares `caches`. A step that is a call can then name one of its components as the owner of the cache that guards it, and a hit skips the call ([ADR-0028](../adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md) explains why). The type writes no cache code. The engine runs the cache, and the type's behavior never sees a lookup.

```ts
// From testing/fake-definitions.ts: the TTL bounds of API Gateway's authorizer cache.
export const workerPoolCaches: CacheDeclaration = {
  ttlSeconds: z.number().min(0).max(3600).default(300),
};

export const workerPoolDefinition: ComponentDefinition<WorkerPoolConfig> = {
  // …
  caches: workerPoolCaches,
};
```

- **The type declares only the TTL:** its bounds, and AWS's default as the `.default()`. A TTL of 0 must be allowed, because it disables the cache, as it does in AWS. Mark the default's evidence in the type's profile (API Gateway's is under its [Authorizers](../design/fidelity/api-gateway/api-gateway-profile.md#authorizers)); the defaults table is for `defaultConfig`.
- **The engine adds `hitRatio`,** from 0 to below 1 and 0 by default, for every type ([`cache-settings.ts`](../../src/domain/components/cache-settings.ts) `cacheSettingsSchema`). A hit ratio has no AWS default, so a cache makes every call until a step sets one.
- **A step stores only what differs from the defaults,** in `Step.cache` next to the owner's id ([The domain model](domain-model.md#workflows-are-call-trees-laid-over-the-architecture)).
- **The registry checks and parses them:** `declaresCaches`, `checkCacheSettings`, and `parseCacheSettings`. `findStepIssues` reports a cache on a step that isn't a call, an owner whose type declares no caches, and settings that don't fit.
- **The contract checks the declaration:** the TTL's default is within its own bounds (Zod doesn't check a default), and a negative TTL is refused.

What a cache does in a run is in [the engine guide](simulation-engine.md#caches-a-lookup-before-the-call), and what it reports is in [the metrics guide](metrics.md#caches).

## Authorizers

A calling component (an API) can make its first call an authorizer step (`role: "authorizer"`), and makes its other calls only if the authorizer allows the request ([ADR-0029](../adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md)). The role names no kind of authorizer, and the calling component's type declares nothing. The authorizer's type opts in by declaring `authorizer`:

```ts
// aws/lambda.ts: the API invokes the function.
authorizer: { action: "invoke", checkedByCaller: false },
// aws/cognito.ts: the API checks the token itself; the pool gets no request.
authorizer: { action: "check-token", checkedByCaller: true },
```

- **`action` is what an authorizer step names** on the type. The run checks accept it only on an authorizer step, so it needn't be one of the type's `actions` (Cognito's isn't); the [domain model](domain-model.md#workflows-are-call-trees-laid-over-the-architecture) lists the checks.
- **`checkedByCaller` says how the engine runs the step,** not what kind of authorizer it is. False: it's a real call, with its edge's timeout and retries, the type's limits, calls of its own, and a cache if the step has one. True: the step ends at once, allowed, with no arrival, edge, or latency, and a cache on it is a run issue.
- **An authorizer step ends one of three ways.** Allowed: the calling component goes on. Denied: the calling component fails the request as `denied`, non-retryable. Failed: it fails the request as `authorizer-failed`, with the authorizer's failure as the cause, so a run counts `"api: authorizer-failed (auth-fn: throttled)"` once and the findings look for the limit at `auth-fn`.
- **Only an authorizer can deny.** A behavior denies by returning a `denied` effect; the engine throws if a step that isn't an authorizer step is denied. No AWS type denies yet (APIGW-5).

What the engine does with each outcome is in [the engine guide](simulation-engine.md#authorizer-steps-a-call-the-caller-cant-do-without); what API Gateway's authorizers stand for in AWS is in its [profile](../design/fidelity/api-gateway/api-gateway-profile.md#authorizers).

## The contract every definition must pass

[`checkComponentContract`](../../src/domain/components/check-component-contract.ts) plays the engine's part against any definition, using the small event loop in [`ContractHarness`](../../src/domain/components/contract-harness.ts) rather than the real engine, so an engine bug can't hide a component bug. Its scenario has two overload bursts separated by a long quiet period (so warm instances go cold), random hold times standing in for nested calls, and 20% failed async deliveries. It checks that:

- every arrival gets exactly one outcome, and nothing is started twice or after a rejection;
- every queued request eventually starts, and all async work is eventually delivered;
- service times are finite and not negative;
- `inProgress` and `queueDepth` match what the effects imply, after every call;
- `gauges` and `counters` are finite, and counters never decrease;
- `limits` are the same on every read, declarations included; a limit whose waiting work holds another names a different limit of the same component, one that refuses; a concurrency limit's use stays within it; and a rate limit's bucket holds between 0 and its burst and never gives out more tokens than its burst and rate allow;
- each `requestSettings` schema is for an action the type accepts, parses `{}`, and rejects a key it doesn't know; the scenario sends each action's default settings to `arrive`;
- an `accountLimits.quotaSchema`, if there is one, parses `{}` and rejects a key it doesn't know;
- a `caches.ttlSeconds`, if there is one, has a default within its own bounds and refuses a negative TTL;
- a type with `accountLimits` shares them: with two members built on one account's state, the first fills a limit with its type's first action and the second is then held by it as the limit says (refused with its reason, or queued), and the refusals keep the rejection rules above;
- `rejectionReasons` doesn't list `timeout` and gives each reason an error kind; every rejection's reason, and every refusing limit's, is on it; and a rejection whose reason a limit declares happens while one such limit is exhausted, the member's own or its account's;
- the same seed produces exactly the same effects (no state shared between runs).

`checkComponentContract` runs the scenario twice through `createContractHarness`, the factory that builds each run's harness ([ADR-0009](../adr/0009-collaborators-come-from-factories.md)):

```mermaid
classDiagram
    direction TB
    class checkComponentContract {
        <<function>>
        checkComponentContract(definition) ContractReport
    }
    class createContractHarness {
        <<factory>>
        createContractHarness(input) ContractHarness
    }
    class ContractHarness {
        run() ScenarioResult
    }
    class ComponentDefinition~Config~ {
        <<interface>>
        build(config, context)
    }
    class ComponentBehavior~T~ {
        <<interface>>
        arrive(input)
        finish(input)
        dispatchFinished(input)
    }
    class EventQueue~T~ {
        <<interface>>
    }
    class RandomSource {
        <<interface>>
    }
    checkComponentContract ..> createContractHarness : twice, same seed
    createContractHarness ..> ContractHarness : creates
    createContractHarness ..> HeapEventQueue : creates
    createContractHarness ..> SeededRandom : creates two
    createContractHarness ..> ComponentDefinition : calls build()
    ContractHarness --> ComponentDefinition : definition
    ContractHarness --> ComponentBehavior : behavior
    ContractHarness --> EventQueue : events
    ContractHarness --> RandomSource : random
    HeapEventQueue ..|> EventQueue
    SeededRandom ..|> RandomSource
```

Every definition's test file includes:

```ts
expect(checkComponentContract(lambdaDefinition).violations).toEqual([]);
```

Its tests feed it deliberately broken definitions ([`check-component-contract.test.ts`](../../src/domain/components/check-component-contract.test.ts)).

## Type-specific validation

Three checks ask the registry about types (see [The domain model](domain-model.md#validation-who-checks-what) for the two groups). [`validateComponents`](../../src/domain/components/validate-components.ts), an architecture check that runs alongside `validateArchitecture`, checks that the type exists, the config passes the type's schema (issues get full paths like `architecture.components.3.config.workers`), and no two components of a type share a name. [`validateAccountQuotas`](../../src/domain/components/validate-account-quotas.ts), another, checks that each account group's quotas are for a type that declares account limits and that the group has a component of, and fit its schema. [`findStepIssues`](../../src/domain/components/find-step-issues.ts), a run check, checks that each step's action is one its target accepts, that the step's request settings fit what the type takes for that action, that only `deliversAsync` types carry `async` work, and that a step's cache guards a call and is owned by a type that declares `caches` ([Caches](#caches)).

## Writing a new definition: checklist

Start from the service's [fidelity profile](../design/fidelity/profile-spec.md), reviewed before any code. Its settings and ranges are the source of `configSchema` and `defaultConfig`; its quotas and behavior under load are the source of `limits` and each one's `whenFull`. Where the type departs from it, add the entry the profile names.

1. Write a Zod `configSchema` and a `defaultConfig` that passes it, and `edgeDefaults`: the latency, timeout, and retry policy of a new edge drawn from a component of the type. Most AWS types use `AWS_EDGE_DEFAULTS` ([`aws/edge-defaults.ts`](../../src/domain/components/aws/edge-defaults.ts)); API Gateway sets its own 29 s timeout. If its service's AWS SDK clients retry differently from the SDKs' standard mode, set `sdkRetryDefaults` (the attempts and base delay for an edge using the AWS SDK standard preset; [ADR-0025](../adr/0025-give-each-failure-an-error-kind-and-retry-by-it.md)), with a row in its profile's defaults table. The contract check fails out-of-range values for both.
2. Ask whether the type has a limit that is per account in AWS. If it has, declare it in `accountLimits` rather than in `limits` and the config ([Account limits](#account-limits)). List the `actions` it accepts; set `deliversAsync` only for queue-like types. If one call to it can differ from another in a way that changes its cost or time (an item's size, a query's shape), declare `requestSettings` for that action rather than putting the setting in the config ([Request settings](#request-settings)). If its components answer some calls from a cache, declare `caches` ([Caches](#caches)).
3. **A rate-limited request/response service** (each request takes its cost in tokens from a bucket, is refused when the bucket holds less, and is otherwise served, with nothing waiting) needs no class: write a spec for `rateLimitedServiceDefinition`, as [`aws/dynamodb.ts`](../../src/domain/components/aws/dynamodb.ts) does. The base then does steps 4 to 6 for it, given the spec's `refusal` and its `refusalKind`, all but testing its limits with `limitValues`. Otherwise, write the run-time state as a class that implements `ComponentBehavior<T>`, in its own `<type>-behavior.ts` file. It takes a `<Class>Dependencies` object of primitive interfaces (`RateLimit`, `ConcurrencyLimit`, `ServiceTime`) and doesn't construct them itself (ADR-0009). `build` creates the primitives from the config (`TokenBucket`, `CountingSemaphore`, `SampledServiceTime`) and passes them in, taking randomness only from `context.random`. See [`aws/lambda.ts`](../../src/domain/components/aws/lambda.ts) and [`aws/lambda-behavior.ts`](../../src/domain/components/aws/lambda-behavior.ts).
4. Return exactly one outcome from `arrive`, reading any request settings from its `settings`; pass freed resources to waiters in `finish`. Each method takes one input object (`ArriveInput`, `FinishInput`, `DispatchFinishedInput`).
5. List every reason the behavior rejects with in `rejectionReasons`, with its error kind from the type's fidelity profile, each in one constant that the limit declaring it, if any, also uses (see [Rejection reasons](#rejection-reasons)).
6. Declare each limit the type enforces in `limits`, built once in the constructor with `concurrencyGauge` or `rateGauge` ([`limit-gauges.ts`](../../src/domain/components/limit-gauges.ts)), and test its values with `limitValues`. The reports and the run panel then show its use without changes ([ADR-0014](../adr/0014-components-report-their-limits.md)). Give each limit its `whenFull` ([What a full limit does](#what-a-full-limit-does)): `{ kind: "refuse", reason }` with the one of the type's rejection reasons that its `rejected` effect carries, or `{ kind: "wait", holds }` naming the limit that waiting work keeps a slot of, if any. The findings read these instead of the type ([ADR-0015](../adr/0015-findings-come-from-registered-detectors.md)); the metrics guide lists [each type's declarations](metrics.md#limits-and-their-use).
7. Add a test that runs `checkComponentContract`, plus unit tests for the type's own behavior. The contract sends each action's default request settings; if other settings make a request cost more, run it again while it refuses, with `requestSettings` that send costly ones besides the defaults, as [`aws/dynamodb.test.ts`](../../src/domain/components/aws/dynamodb.test.ts) does with 40 KB items.
8. Register it in `createAwsComponentRegistry` ([`aws/index.ts`](../../src/domain/components/aws/index.ts)), or in a new registry function for another provider.
9. Write its field descriptors in [`application/details/fields/`](../../src/application/details/fields/) and list them in `createFieldCatalog`: one per setting, with what it means to a user in AWS terms, its default's evidence, and its range for a number; a `purpose`, the line the dock's Library shows after the type's name; and a `category`, one of `COMPONENT_CATEGORIES` ([`component-category.ts`](../../src/application/details/component-category.ts)). Give its `edgeEvidence` too: how sure each of its `edgeDefaults` is (`ASSUMED_EDGE_EVIDENCE` for `AWS_EDGE_DEFAULTS`). Request settings get descriptors in `requestFields`, by action, as config does; a setting that's one of a few named values (a `z.enum([...])`) gets a `choice` descriptor. The evidence must match the profile's [defaults table](../design/fidelity/profile-spec.md#default-values-and-their-evidence) and the engine page's edge rows. `field-evidence.test.ts` fails until every setting has a descriptor and matching evidence, `field-ranges.test.ts` until each range agrees with its schema, and `field-choices.test.ts` until a choice's options are exactly its enum's values. The Details tab and the Library then cover the type with no UI code.
10. Write its findings advice in a `<type>-advice.ts` in [`application/run-analysis/findings/catalog/`](../../src/application/run-analysis/findings/catalog/) and list it in `createFindingsCatalog`: words for each rejection reason and each limit, at both lengths, and for each limit the fixes you know, each with its claim and the fidelity entries behind it. A reason or limit without words prints as its ID, and a limit without advice shows no fix. Two tests list every type's by hand, so add the type's to both: `create-phrasebook.test.ts` (its limits) and `catalog-evidence.test.ts` (its limits with advice). See [`rds-advice.ts`](../../src/application/run-analysis/findings/catalog/rds-advice.ts).
11. Add its icon from react-aws-icons to `COMPONENT_ICONS` in [`ui/diagram/component-icons.ts`](../../src/ui/diagram/component-icons.ts), wrapped in `iconOf`. That's the only UI code a type adds.

What fails when a piece is missing, for a registered type:

| Missing | Caught by |
|---|---|
| A setting's descriptor, its evidence, or its row in its profile's defaults table | `field-evidence.test.ts` |
| The `purpose`, or a `category` from the list | `component-types.test.ts` (a missing `category` also fails the typecheck) |
| Findings advice, or its words for a rejection reason or limit | [`component-type-completeness.test.ts`](../../src/integration/component-type-completeness.test.ts) |
| The canvas icon | `component-type-completeness.test.ts` |
| A fidelity folder with the type's profile, whose defaults table has its rows, and its fidelity page | `component-type-completeness.test.ts`; `fidelity-pages.test.ts` fails for a page the index doesn't list |
| A row in this guide's table of types | `component-type-completeness.test.ts` |
| The contract check | `component-type-completeness.test.ts` runs it for every definition `aws/index.ts` exports, and fails for a registered type it doesn't export |
| A fix for a limit; a fidelity entry for each difference; a Did-you-know entry; a contract run with costly request settings | Nothing: the reviewer checks them |
