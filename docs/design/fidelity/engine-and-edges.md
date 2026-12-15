# Fidelity: Engine and edges

Where Wind Tunnel's model of the engine and its edges differs from AWS. How to read an entry, and the differences that matter most, are on the [fidelity index](../fidelity.md).

#### ENG-1: Edge latency is constant

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; it's M10 item 2.
- **Checked:** 2026-10-14
- **Wind Tunnel:** each edge has one fixed `latencyMs`, paid each way. No variation, packet loss, or connection setup.
- **AWS:** network latency between services in a Region varies, with occasional slow outliers.
- **Evidence:** Assumption.
- **Skew:** Optimistic. Tail latency is understated, especially across several hops.
- **To close:** let an edge's latency be a distribution, like service times.

#### ENG-2: Retries follow the edge's policy, not the AWS SDK's

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; the retry quota is a Roadmap stub in M10. [ADR-0025](../../adr/0025-give-each-failure-an-error-kind-and-retry-by-it.md) decision 6 leaves room for it.
- **Checked:** 2026-10-14
- **Wind Tunnel:** an edge retries by a custom policy (`maxAttempts`, a backoff, and one `baseDelayMs`) or by the AWS SDK standard preset: 3 attempts, full jitter, and a base delay of 1,000 ms after a throttle and 50 ms after a transient error. A target type's `sdkRetryDefaults` change the attempts and the transient delay on preset edges into it: DynamoDB's are 4 and 25 ms. The backoff is capped at 20 s. There's no retry quota: every caller retries as often as its policy allows, however many calls are failing. A new edge doesn't retry, where an SDK client would.
- **AWS:** the AWS SDKs retry automatically. Standard mode (the default) makes up to 3 attempts (4 for DynamoDB clients), with full jitter, a 20 s cap, and different base delays by error type: 50 ms for transient errors (25 ms for DynamoDB) and 1,000 ms for throttling. A **retry quota** (500 tokens per client; a retry costs 14 tokens for transient errors and 5 for throttling; successes refill it) stops retries when failures are widespread. Adaptive mode also rate-limits the client's first attempts. The page notes that this updated behavior is opt-in (`AWS_NEW_RETRIES_2026=true`) until it becomes the default, and older behavior differs by SDK.
- **Evidence:** Documented: [AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html).
- **Skew:** Pessimistic during outages, when preset edges keep retrying after an SDK's quota would have stopped them, adding load and holding their callers longer. Optimistic on an edge left with "no retries" that an SDK would retry on its own.
- **To close:** a retry quota per calling component and target type, on preset edges.
#### ENG-4: Timeouts don't cancel work

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** A new effect in ADR-0006's interface; it's M10 item 3.
- **Checked:** 2026-10-14
- **Wind Tunnel:** when a caller times out, it stops waiting, but the work it called runs to the end and keeps holding its resources (ADR-0006).
- **AWS:** a synchronous Lambda invocation keeps running after its caller disconnects, until it finishes or hits the function's own timeout. A database usually keeps running a query after the client gives up, unless the driver sends a cancel.
- **Evidence:** Assumption for both.
- **Skew:** Mixed. Roughly right for Lambda. For databases, it depends on the driver.
- **To close:** an optional cancel-on-timeout per edge, which needs a new effect in ADR-0006's interface.

#### ENG-5: Components have no timeouts of their own

- **Status:** Open
- **Kind:** Setting
- **Depends on:** The timer effect (M8 item 19); Lambda's timeout is M8 item 21. API Gateway's integration timeout has no Roadmap item yet.
- **Checked:** 2026-10-14
- **Wind Tunnel:** only edges time out. A Lambda function waiting on a slow database waits as long as it takes, holding its concurrency slot.
- **AWS:** a Lambda function has a timeout (default 3 s, up to 900 s); when it's reached, the invocation is stopped and its execution environment is reset (see LMB-4). API Gateway REST APIs have an integration timeout of 50 ms to 29 s (Regional and private APIs can request more).
- **Evidence:** Documented: [Lambda function timeout](https://docs.aws.amazon.com/lambda/latest/dg/configuration-timeout.html), [API Gateway REST API quotas](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-execution-service-limits-table.html).
- **Skew:** Mixed. With a slow database, real functions are cut off at their timeout, which frees concurrency sooner but adds cold starts.
- **To close:** a `timeoutSec` on Lambda and API Gateway, and a way for a component to end its own work early. Until then, set the caller's edge `timeoutMs` to match: no more than 29,000 ms on API Gateway → Lambda edges.

#### ENG-6: Service times don't depend on load

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; it's M10 item 1.
- **Checked:** 2026-10-14
- **Wind Tunnel:** each service time is drawn from a fixed distribution. Load only adds the waiting that's modeled explicitly (RDS query workers, Neptune query threads and their line, SQS backlog).
- **AWS:** real services often slow down as they get busier (CPU contention, garbage collection, lock contention), before any explicit limit is reached.
- **Evidence:** Assumption.
- **Skew:** Optimistic near saturation.
- **To close:** service times that grow with utilization, per component type.

#### ENG-7: Users don't give up or retry

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; it's M10 item 4.
- **Checked:** 2026-10-14
- **Wind Tunnel:** arrivals follow the workload's profile (an open Poisson model). The user's call to a workflow's root has no timeout and no retries.
- **AWS:** not an AWS behavior, but real clients time out, retry (browsers, mobile apps, SDKs), or leave.
- **Evidence:** Assumption (a modeling choice).
- **Skew:** Mixed. Users giving up reduces load; client retries add to it.
- **To close:** an optional client edge on workflows, with a timeout and retry policy.

#### ENG-8: A failure from further down is retryable at every caller

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet. It matters once an edge into Lambda can use the AWS SDK standard preset (#318).
- **Checked:** 2026-11-24
- **Wind Tunnel:** a component whose nested call failed answers its own caller with a transient error, whatever the failure's kind further down, so the caller's policy may retry it. The cause (the component and reason) passes up unchanged ([ADR-0025](../../adr/0025-give-each-failure-an-error-kind-and-retry-by-it.md) decision 1.3).
- **AWS:** depends on the service in between. API Gateway answers a failed integration with a 5xx error, which the SDKs class as transient. A Lambda function's error doesn't change `Invoke`'s status code: a synchronous call gets a 200 with the `X-Amz-Function-Error` header, which the SDKs don't retry.
- **Evidence:** Documented: [Lambda `Invoke`](https://docs.aws.amazon.com/lambda/latest/api/API_Invoke.html), [AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html).
- **Skew:** Pessimistic on an edge into Lambda that follows the SDK: it retries a function error the SDK would return, adding load. None on a custom policy, which stands for the caller's own retry logic and may retry a function's errors, as a Step Functions Task's `Retry` can.
- **To close:** let a type say what kind a failure from below becomes when it passes through it.

#### ENG-9: The implicit account's quotas are fixed

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-12-04
- **Wind Tunnel:** components in no account group share one implicit account, whose quotas are AWS's defaults and can't be edited. To change a quota, you make an account group first and put the components in it ([ADR-0027](../../adr/0027-share-account-level-limits-across-an-account-group.md) decision 1.3).
- **AWS:** an account's quotas can be raised, by request or, for some, by Service Quotas, and a real account's may be.
- **Evidence:** Documented: [Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html).
- **Skew:** Pessimistic when the real account has raised the quota; none otherwise. A project run on defaults that its real account has raised throttles in the model where AWS wouldn't, until you group its components and set the quota.
- **To close:** editable quotas for the implicit account.

#### ENG-10: Cache keys are uniform

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-12-14
- **Wind Tunnel:** each lookup in a guarded call's cache picks its key uniformly from the cache's key count, which is calibrated so that the steady-state hit share is the hit ratio you set ([ADR-0028](../../adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md) decision 2).
- **AWS:** a cache's key comes from the request: a Lambda authorizer's token, a CloudFront object's cache key, or the key an application reads from ElastiCache. Real traffic is skewed, with a few hot keys (active users, popular objects) taking most of the lookups.
- **Evidence:** Documented that the authorizer's key is the request's token source ([Configure a Lambda authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html)). The skew is an Assumption about traffic, which AWS doesn't document.
- **Skew:** Pessimistic while a cache warms. With skewed keys the hot ones fill first and the share climbs fast, so a cold cache warms slower in the model than in AWS. The calibration absorbs the skew in steady state.
- **To close:** a skewed key distribution (Zipf, with a skew setting), and a calibration worked out for it.

#### ENG-11: A cache's key count is calibrated once, at the workload's mean planned rate

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-12-14
- **Wind Tunnel:** before the run, the engine works out a guarded call's key count from its planned rate (the workload's mean rate times the workflow's share of the mix), its TTL, and the hit ratio set, and keeps it for the whole run (ADR-0028 decision 2.2). A burst is the same keys looked up more often, so it raises the share. Requests that fail before they reach the call lower its rate, and so its share, but not its key count.
- **AWS:** the number of distinct keys is set by the traffic. A burst from new users brings new tokens, and so new keys. The same users calling more often doesn't.
- **Evidence:** Assumption (a modeling choice).
- **Skew:** Mixed. Optimistic during a burst of new callers, whose keys the model doesn't add. A profile whose mean is far from its usual rate (a short spike in a long, quiet run) gives a key count that fits neither.
- **To close:** a key count that follows the rate, or keys per caller once requests have callers.

#### ENG-12: Concurrent misses for one key aren't coalesced

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; needed before CloudFront is modeled (AUTH, unfiled).
- **Checked:** 2026-12-14
- **Wind Tunnel:** every lookup that misses makes the call, including a lookup for a key whose call is still in flight. The run counts it as an `in-flight` miss (ADR-0028 decision 2.3).
- **AWS:** CloudFront collapses simultaneous requests for one cache key. The later ones wait for the first one's response, and its logs count them as hits. AWS doesn't say whether API Gateway's authorizer cache does the same. With ElastiCache used cache-aside, the application decides, and nothing coalesces unless it does.
- **Evidence:** Documented for CloudFront: [request collapsing](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/RequestAndResponseBehaviorCustomOrigin.html#request-custom-traffic-spikes). An Assumption for the authorizer, whose [configuration page](https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html) doesn't say.
- **Skew:** Pessimistic where AWS coalesces: more calls reach the guarded component. It's minor for a fast call such as an authorizer's. For a slow one, such as an origin's, it isn't.
- **To close:** a per-type choice to coalesce, where a lookup for a key in flight waits for that call's outcome.

#### ENG-13: A cache starts empty

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-12-14
- **Wind Tunnel:** every guarded call's cache is empty when a run starts, so the first lookup for each key misses as `cold`. A run shorter than the TTL never reaches the hit ratio set (ADR-0028 decision 2.4).
- **AWS:** a cache in service holds what its recent traffic stored. It's empty only when it's new or has been flushed.
- **Evidence:** Assumption (a modeling choice).
- **Skew:** Pessimistic at the start of a run: for about one TTL, more calls are made than a warm cache would make. It matters for a long TTL (up to 3,600 s for the authorizer) and a short run.
- **To close:** an option to start a cache warm, at its steady state.

#### ENG-14: A hit is free, and an entry leaves only when its TTL passes

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; ElastiCache and CloudFront (AUTH, unfiled) need it closed.
- **Checked:** 2026-12-14
- **Wind Tunnel:** a hit answers the call at once and uses none of the owner's capacity. An entry stays until its TTL passes, and nothing caps how many a cache holds (ADR-0028 decision 5).
- **AWS:** a hit takes time: a lookup at the edge, or a round trip to ElastiCache. CloudFront may evict an object that isn't requested often before it expires, to make room for others. ElastiCache evicts by its memory policy when it's full. AWS doesn't document a cap on the authorizer cache's entries.
- **Evidence:** Documented for CloudFront: [expiration](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Expiration.html). An Assumption for the authorizer and ElastiCache, until their profiles are researched.
- **Skew:** Optimistic: hits are quicker than in AWS, and more frequent when a cache would be full.
- **To close:** a type whose hit takes time models it in its own work. Eviction by capacity comes with the types that need it, ElastiCache and CloudFront.

#### ENG-15: Async work can't be authorized

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-12-15
- **Wind Tunnel:** an authorizer step must be a call, its calling component's first. A workflow's root and a queue's async work can't be one, so a run check stops a run that has one (ADR-0029 decision 5.1). A queue delivers its async work without waiting on an authorizer.
- **AWS:** a delivery can wait on an authorization of its own. An EventBridge API destination whose connection uses OAuth exchanges its client ID and secret for a token at the authorization endpoint, and when the token is about to expire and no event has refreshed it, the next event waits while EventBridge fetches a new one, "which may increase invocation latency or result in a failed invocation".
- **Evidence:** Documented: [authorization methods for connections](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-target-connection-auth.html).
- **Skew:** Optimistic for async work that's authorized on delivery: no token fetch slows or fails a delivery. No type models a delivery that authorizes yet, so no template is affected.
- **To close:** an authorizer step under a queue's delivery, run before its async work, when a type that authorizes its deliveries (an EventBridge API destination) needs one.

## Default values and their evidence

| Component | Setting | Default | Evidence |
|---|---|---|---|
| Edges | backoff cap | 20 s | Documented ([AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html)) |
| Edges from every type | `latencyMs` | 1 ms | Assumption (ENG-1) |
| Edges from every type | `retry` | 1 attempt, no retries | Assumption: the caller retries only if you say so; the AWS SDKs would retry on their own (ENG-2). The AWS SDK standard preset is a choice, not a default (ADR-0025) |
| Edges with the AWS SDK standard preset | attempts; backoff; base delay after a throttle, after a transient error | 3; full jitter; 1,000 ms, 50 ms | Documented ([AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html)); a target type's `sdkRetryDefaults` change the attempts and the transient delay (ENG-2) |
| Edges from API Gateway | `timeoutMs` | 29,000 ms | Documented: a REST API's integration timeout is 29 s at most, unless a Regional or private API requests more ([quotas](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-execution-service-limits-table.html)); see ENG-5 |
| Edges from the other types | `timeoutMs` | 5,000 ms | Assumption: a client timeout of our choosing (ENG-5) |
