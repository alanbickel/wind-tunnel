# AWS: Did You Know?

AWS facts and at-scale behaviors collected while building Wind Tunnel. Some of these may later appear as in-app tips.

Each entry has the fact, why it matters at scale, and a source. AWS quotas change over time, so re-check the source before showing an entry in the app.

---

### Lambda concurrency is shared across the whole account

By default, all Lambda functions in an account share a pool of **1,000 concurrent executions per region**. One function that is busy or stuck can use up the pool and cause other functions to be throttled. Reserved concurrency limits how much one function can take.

**At scale:** a traffic spike on one endpoint can throttle unrelated functions.
**Source:** [Lambda concurrency](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html)

### Reserved concurrency is a guarantee and a cap, and 0 turns the function off

Reserved concurrency sets part of the account's pool aside for one function. That function always has it, and can never use more. The rest of the account shares what's left, so the reservation is gone from every other function's pool whether the reserved function is busy or idle. AWS keeps at least **100 concurrent executions unreserved**, so with the default 1,000 you can reserve at most 900. A reservation of **0** isn't "none": it throttles every invocation of the function, which is how you switch one off.

**At scale:** reserving capacity for a critical function protects it from a noisy neighbor, but it also shrinks the shared pool the other functions throttle on. Wind Tunnel treats the request rate as following concurrency to each level, 10 × the reserved slots for the function and 10 × what's left for the rest; AWS doesn't say whether a reserved function's requests also count against the account's rate.
**Source:** [Configuring reserved concurrency](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html)

### The throttled function may not be the one using the pool

When the account's pool is full, CloudWatch shows `Throttles` on whichever functions were refused, which may be the quiet ones. To find who holds the pool, compare each function's `ConcurrentExecutions` against the account-wide `ConcurrentExecutions` (the metric with no function dimension), or `UnreservedConcurrentExecutions` for the functions without reserved concurrency.

**At scale:** a function's throttle alarm says it was refused, not that it caused the refusal. Wind Tunnel's throttle findings name each function's share of the account's concurrency for the same reason.
**Source:** [Lambda function metrics](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics-types.html)

### RDS connection limits depend on instance size

An RDS instance's `max_connections` defaults to a value based on its memory, often in the hundreds for small instances. Lambda can scale to 1,000 concurrent executions, each opening its own connection.

**At scale:** Lambda → RDS is a classic way to run out of connections. RDS Proxy pools and shares connections to prevent it.
**Source:** [RDS max connections](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Limits.html#RDS_Limits.MaxConnections)

### DynamoDB throughput is limited per partition, not just per table

Each DynamoDB partition supports up to **3,000 read capacity units and 1,000 write capacity units** per second. A table with plenty of total capacity can still throttle if traffic concentrates on one partition key (a "hot partition").

**At scale:** partition key design matters as much as total capacity.
**Source:** [Partition key design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html)

### API Gateway has account-level throttling

API Gateway applies a default account-level limit per region (**10,000 requests per second, with a burst of 5,000**) across all APIs in the account. Requests above the limit get `429 Too Many Requests`.

The limit is a **token bucket**: AWS calls the burst "the maximum bucket size", and the rate is how fast tokens are added. Each request takes a token. A quiet API saves up to 5,000 tokens, so a sudden spike can briefly pass 10,000 requests per second; sustained traffic above the rate drains the bucket, and throttling starts when it's empty. AWS also calls these limits "targets rather than guaranteed request ceilings".

**At scale:** several APIs in one account compete for the same limit. Whether a spike is throttled depends on how full the bucket was when it arrived, not only on the spike's size.
**Source:** [API Gateway throttling](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html)

### Retries without jitter can keep an outage going

When a dependency slows down, clients that retry immediately or on fixed intervals add load to it just as it's struggling. AWS recommends exponential backoff **with jitter** (randomized delays) so retries spread out instead of arriving in synchronized waves.

**At scale:** retry storms can keep a system down after the original problem is fixed.
**Source:** [Timeouts, retries, and backoff with jitter (Amazon Builders' Library)](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)

### SQS standard queues deliver at least once

SQS standard queues support very high throughput, but a message can occasionally be delivered more than once, and order isn't guaranteed. FIFO queues guarantee order and exactly-once processing, with lower throughput.

**At scale:** consumers of standard queues must be idempotent.
**Source:** [SQS standard queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues.html)

### Lambda database connections outlive the invocation

AWS recommends opening database connections outside the handler so warm execution environments can reuse them. That means each execution environment holds its connection while it's idle between invocations, not just while it's running. The number of open connections tracks how many environments exist, which can be higher than current concurrency after a spike.

**At scale:** after a spike, idle Lambda environments can keep holding RDS connections.
**Source:** [Lambda best practices](https://docs.aws.amazon.com/lambda/latest/dg/best-practices.html)

### SQS messages expire if the backlog lasts too long

SQS keeps a message for **4 days by default**, configurable from 1 minute up to **14 days**. A message that isn't processed within that time is deleted, even if it was never handled.

**At scale:** a queue protects against short spikes, but if consumers are slower than the incoming rate for days, messages are lost. Watch the age of the oldest message (`ApproximateAgeOfOldestMessage`), not just how many are queued.
**Source:** [SQS message retention](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-basic-architecture.html)

### Lambda pulls from SQS; SQS never pushes

When SQS "triggers" a Lambda function, the **Lambda service** is polling the queue through an **event source mapping**, fetching batches and invoking the function. On success Lambda deletes the messages; on failure they reappear after the visibility timeout and are retried, or moved to a dead-letter queue.

**At scale:** because the consumer side controls the pace, a queue can absorb a spike while consumers drain it at a safe rate.
**Source:** [Using Lambda with Amazon SQS](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html)

### Limit SQS consumers with maximum concurrency, not reserved concurrency

An SQS event source mapping has a **maximum concurrency** setting (2 to 1,000) that stops the pollers from pulling more messages than that many concurrent invocations can handle. Capping the function with **reserved concurrency** instead makes Lambda throttle invocations while the pollers keep pulling: the messages return to the queue, and repeated throttling can send healthy messages to the dead-letter queue.

**At scale:** this is how a queue consumer protects a database with a fixed connection limit (Template B caps `fn-writer` at 15 so RDS never runs out of connections).
**Source:** [Configuring maximum concurrency for SQS event sources](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-scaling.html)

### A timeout upstream doesn't stop the work downstream

When API Gateway hits its integration timeout (**29 seconds** by default for REST APIs), it returns `504` to the client, but the Lambda function keeps running until it finishes or reaches its own timeout. Likewise, a database usually keeps executing a query after the Lambda that sent it gives up.

**At scale:** timed-out requests still use capacity. When clients retry, each retry adds new work on top of the abandoned work that is still running, so retries make overload worse. Wind Tunnel models this: a timeout stops the caller from waiting, but never cancels the callee ([ADR-0006](../adr/0006-components-return-effects-to-the-engine.md)).
**Source:** [API Gateway quotas (integration timeout)](https://docs.aws.amazon.com/apigateway/latest/developerguide/limits.html), [Lambda function timeout](https://docs.aws.amazon.com/lambda/latest/dg/configuration-timeout.html)

### DynamoDB saves up unused capacity for bursts

A provisioned DynamoDB table keeps up to **300 seconds** of unused read and write capacity and spends it when traffic exceeds the provisioned rate. AWS uses the same burst capacity for background work and doesn't guarantee it's available.

**At scale:** a short spike may pass without throttling, then the same spike an hour later is throttled because the burst was already spent. Size provisioned capacity for the sustained rate, or use on-demand mode for unpredictable traffic.
**Source:** [DynamoDB burst capacity](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/burst-adaptive-capacity.html)

### Cold starts count toward Lambda concurrency

A cold start (downloading code and running the initialization code outside the handler) happens inside the execution environment, so it holds a concurrency slot the whole time. During a spike, many environments start at once, every one of them pays the cold start, and concurrency climbs faster than the request rate alone suggests. AWS doesn't publish how long an idle environment stays warm.

**At scale:** concurrency ≈ requests per second × duration, and during a spike the duration includes the cold start. Provisioned concurrency keeps environments initialized ahead of time.
**Source:** [Lambda execution environment lifecycle](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html), [Understanding Lambda function scaling](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html)

### Fast Lambda functions hit a request rate limit before concurrency

Lambda limits requests per second as well as concurrency: **10 × the concurrency limit**, for the account and for a function with reserved concurrency. At the default 1,000, that's 10,000 requests a second. A function that takes 200 ms reaches 1,000 concurrency at 5,000 requests a second, so concurrency runs out first; one that takes 50 ms would need 20,000 a second to fill it, so the rate runs out first, at half its concurrency. Both throttle with `429 TooManyRequestsException`.

**At scale:** for a function under 100 ms, making it faster doesn't raise how much traffic it can take. Only more concurrency does, since the rate is tied to it.
**Source:** [Understanding Lambda function scaling, concurrency and requests per second](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html#concurrency-vs-requests-per-second)

### Retries at every layer multiply

If a client makes up to 3 attempts against an API, the Lambda function behind it makes up to 3 attempts at its database call, and the database is the slow part, one user request can become **3 × 3 = 9** database queries. AWS's guidance is to retry at one layer only and to cap retries with a token bucket so a struggling service isn't buried.

**At scale:** when a database slows down, retries can multiply its load several times over, exactly when it can least afford it. Wind Tunnel's engine trace shows a 2 × 2 case: one request, four queries ([engine guide](../architecture/simulation-engine.md#the-engine-loop-a-requests-journey)).
**Source:** [Timeouts, retries, and backoff with jitter (Amazon Builders' Library)](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)

### Averages hide the requests users complain about; CloudWatch can show percentiles

CloudWatch can report percentile statistics such as `p99` for many metrics (for example API Gateway `Latency` and Lambda `Duration`), not just `Average`. When 1% of requests wait seconds for a database connection, the average barely moves, but p99 jumps. Most AWS service metrics are also published once a minute, so a 10-second spike is diluted across the whole minute. To see what Wind Tunnel's per-second snapshots show, look at `Maximum` or `p99` at the finest period available.

The CloudWatch metrics closest to Wind Tunnel's: Lambda `ConcurrentExecutions` and `Throttles`, RDS `DatabaseConnections`, and SQS `ApproximateNumberOfMessagesVisible` (backlog) and `ApproximateAgeOfOldestMessage`.

**At scale:** alarm on p99 latency and on throttles or rejections, not on average latency.
**Source:** [CloudWatch statistics and percentiles](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/cloudwatch_concepts.html#Percentiles), [Lambda function metrics](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics-types.html)

### Lambda can't scale out instantly, and an SQS consumer starts at five

Each Lambda function can add at most **1,000 execution environments every 10 seconds**. An SQS event source mapping starts with **5 concurrent invocations** and adds up to **300 more per minute** (up to 1,250), even if its maximum concurrency is set higher.

**At scale:** a queue absorbs a spike instantly, but draining it takes longer than the consumer's maximum concurrency suggests, because the consumer has to ramp up first.
**Source:** [Lambda concurrency, scaling rate](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html), [SQS event source mapping scaling](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-scaling.html)

### Your code may never see a DynamoDB throttle, because the SDK retries it

The AWS SDKs automatically retry `ProvisionedThroughputExceededException`. DynamoDB clients make up to **4 attempts** by default, backing off from about a second for throttling errors. Separately, DynamoDB reads are **eventually consistent by default**, and one read capacity unit covers **two** eventually consistent reads (up to 4 KB each), versus one strongly consistent read.

**At scale:** throttling often shows up as latency, not errors. Requests slow down by seconds while the SDK retries, and errors appear only once retries run out. A Lambda function waits through its SDK's retries, so a throttled table lengthens the function's duration, and with it the concurrency the function needs (requests a second × duration): a throttled table can throttle the function that calls it.
**Source:** [DynamoDB error handling](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Programming.Errors.html), [AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html), [DynamoDB provisioned capacity](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/provisioned-capacity-mode.html), [Lambda concurrency](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html)

### A failed SQS message waits out the visibility timeout before it's retried

When a Lambda function fails on an SQS message, the message isn't retried at once: it stays hidden until the queue's **visibility timeout** ends (**30 s by default**), then becomes visible again. Lambda recommends a visibility timeout of **at least six times the function's timeout**, so a retry can wait minutes. By default, an error anywhere in a batch returns the whole batch. With a redrive policy, a message received more than `maxReceiveCount` times moves to a dead-letter queue; Lambda recommends setting it to **at least 5**.

**At scale:** a database refusing a few connections looks harmless to the API, because users were told "accepted". But every write that failed once lands at least a visibility timeout late, and one that keeps failing ends up in the dead-letter queue, where nothing writes it unless you redrive it. Watch the function's errors and the dead-letter queue, not only the queue's backlog.
**Source:** [Creating and configuring an SQS event source mapping](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html), [SQS visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html)

### S3's request rate is per prefix, and it grows only gradually

An S3 bucket has no single request limit. Each **partitioned prefix** (the start of the object key) serves at least **3,500 writes** (`PUT`, `COPY`, `POST`, `DELETE`) and **5,500 reads** (`GET`, `HEAD`) per second, and a bucket can have any number of prefixes, so spreading keys over 10 prefixes gives 10 times the rate. Over a prefix's rate, S3 answers **`503 Slow Down`**. Under sustained load it raises the rate on its own, but **gradually**, and AWS doesn't say how fast; until it's done, some requests keep getting 503s.

**At scale:** a key layout that puts every hot object under one prefix (a date, a tenant, `uploads/`) caps the whole bucket at one prefix's rate. A sudden launch-day spike gets 503s that a slow ramp to the same rate wouldn't, because S3 had time to scale. The SDKs retry `SlowDown` as a throttling error, so it often shows up as seconds of latency first.
**Source:** [S3 performance guidelines](https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance.html), [S3 performance design patterns](https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance-design-patterns.html), [AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html)

### An SSE-KMS bucket can be throttled by KMS before S3

With SSE-KMS encryption and no S3 Bucket Key, **every upload and download** makes S3 call AWS KMS on your behalf (`GenerateDataKey` or `Decrypt`). Those calls count against the account's **shared KMS request quota in the Region** (10,000 to 100,000 per second, depending on the Region), along with every other use of KMS in the account. An **S3 Bucket Key** cuts those calls by up to 99%. The default, SSE-S3, makes no KMS calls.

**At scale:** a busy bucket can fail on KMS throttling while S3 itself has room, and it can starve other services in the account that use KMS. Turn on S3 Bucket Keys for SSE-KMS buckets.
**Source:** [KMS request quotas](https://docs.aws.amazon.com/kms/latest/developerguide/requests-per-second.html), [S3 Bucket Keys](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucket-key.html)

### A DynamoDB request's cost grows with its item, in steps

A read uses one read capacity unit per started **4 KB** of the item, and half that if it's eventually consistent, the default; a write uses one write capacity unit per started **1 KB**. A 4.1 KB item costs as much to read as an 8 KB one, and a 400 KB item, DynamoDB's largest, takes 400 write units to write.

**At scale:** a table's capacity is in units, not requests, so 1,000 read units serve 2,000 eventually consistent reads of a 1 KB item a second, but only 100 strongly consistent reads of a 40 KB one. Growing an item past a 4 KB (reads) or 1 KB (writes) boundary raises the cost of every request for it. In Wind Tunnel, each step sets its item's size, and a read's consistency.
**Source:** [DynamoDB provisioned capacity](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/provisioned-capacity-mode.html), [DynamoDB constraints](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html)

### Token refreshes share Cognito's sign-in quota, and so do all your user pools

Cognito counts sign-ins and token refreshes against one quota, `UserAuthentication`: **120 requests per second** by default, for **every user pool in the account and Region together**. A client refreshes about once per access token lifetime (1 hour by default), so an app whose users stay signed in all day spends much of the quota on refreshes, not sign-ins. You can raise the quota, but you pay for the rate above 120. Checking a token, on the other hand, costs nothing: an HTTP API's JWT authorizer verifies its signature with the pool's public keys, cached for up to two hours, and never calls the pool.

**At scale:** a morning rush of sign-ins, or shortening token lifetimes for security, can get `TooManyRequestsException` for every app in the account, including ones on other user pools. Cognito also limits **one user to 10 requests a second**, so a load test that signs in the same test account over and over is throttled long before the quota.
**Source:** [Quotas in Amazon Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/quotas.html), [JWT authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html)

### An authorizer that asks Verified Permissions caps your API at 200 requests a second

Verified Permissions allows **200 `IsAuthorized` and 200 `IsAuthorizedWithToken` requests a second per policy store**, each raisable. The Lambda authorizer it sets up for an API Gateway REST API calls `IsAuthorizedWithToken` for every request its cache doesn't answer, so with caching off, an API that API Gateway would let through at 10,000 requests a second is refused with `ThrottlingException` past 200. The cache it sets up holds each decision for **120 seconds**, which saves both the authorizer's Lambda invocation and the call to Verified Permissions. Unlike Cognito's quota, these are per policy store, not shared by the account. The two batch APIs each have a quota of their own, 30 requests a second of up to 30 decisions each: up to 900 decisions a second each, if they share a principal or a resource.

**At scale:** cache the authorizer's decisions, and raise the quota before a launch. A cached decision, or a token Verified Permissions checks, stays good after you revoke the token or delete the user: Verified Permissions checks only the token's signature and expiry, so a revoked token works until it expires, plus up to the cache's TTL. Writing policies is much slower than reading them, at 10 a second per policy store, so a design that creates a policy for each new user meets that first. The authorizer calls Verified Permissions through an AWS SDK, which retries a `ThrottlingException` after backing off for up to a second, then up to two, inside the same invocation. So with caching off, a throttled policy store makes each authorizer invocation hold its Lambda slot for seconds, and a spike can use up the account's concurrency and throttle your handlers too (AVP-7).
**Source:** [Quotas for Amazon Verified Permissions](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html), [API-linked policy stores](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/policy-stores_api-userpool.html), [Authorization with Amazon Verified Permissions](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-authorization-with-avp.html)

### A cached Lambda authorizer answers every method, so its policy has to cover them all

When a Lambda authorizer's result caching is on (300 s by default, up to 3,600 s), API Gateway keys the cached policy on the token (or the request's identity sources), not on the method. The next request with that token, to any method that uses the same authorizer, gets the cached policy without invoking the function. So AWS says a caching authorizer "must return a policy that is applicable to all methods across an API". An authorizer that returns a policy for just the method it was asked about allows that one method and then denies the others for the rest of the TTL, which looks like a random 403. A deny is answered with a 403 and isn't retried; an authorizer that errors or is throttled fails the request instead.

**At scale:** the cache is what keeps an authorizer Lambda from doubling your Lambda invocations: it shares its account's concurrency with your handlers, so with caching off, a traffic spike throttles authorizers and handlers together. Return a wildcard resource in the policy, or turn caching off only for an authorizer that truly decides per method. Wind Tunnel gives each method its own cache (APIGW-6), so it shows more authorizer invocations than AWS would.
**Source:** [Configure a Lambda authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html), [Lambda authorizer output](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-lambda-authorizer-output.html)

### A throttled authorizer is a 500 your clients retry, not a 401 or 403

When API Gateway can't get an answer from an authorizer (its Lambda function errors, is throttled, or times out), the caller gets a **500**: `AUTHORIZER_FAILURE` or `AUTHORIZER_CONFIGURATION_ERROR`. Only a real answer is a 4xx: a deny is a 403, an unauthenticated caller a 401. The AWS SDKs class a 500 as transient and retry it, up to 3 attempts in standard mode, with a 50 ms base delay rather than the 1,000 ms they give a throttle, because nothing in the 500 says "throttled".

**At scale:** an authorizer whose function is throttled looks like a server fault, and its clients retry quickly, which sends more invocations to the function that's already out of concurrency. Watch the authorizer function's `Throttles` metric, not only the API's 5xx count; give it reserved concurrency, and keep its result cache on. Wind Tunnel reports it as `authorizer failed`, with the authorizer's own failure as the cause.
**Source:** [Gateway response types](https://docs.aws.amazon.com/apigateway/latest/developerguide/supported-gateway-response-types.html), [AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html)

### A Neptune instance runs 2 queries per vCPU, and its line is the same on every size

Each Neptune instance has **2 query threads per vCPU**, so a large instance runs 4 queries at once and a 4xlarge 32. Queries past the threads wait in a first-in, first-out line of **8,192**, whatever the instance's size, and past that they're refused with `ThrottlingException`. Neptune doesn't spread queries across a cluster either: the reader endpoint picks a replica per connection, by DNS, so a client that keeps its connection open sends every query to one replica.

**At scale:** the line is measured in queries, but what matters is time. A full line holds 8,192 × the query time ÷ the threads: about 20 seconds of 10 ms queries on a large instance, but 205 seconds of 100 ms ones. Neptune's query timeout, 120 seconds by default, counts from when a query joins the line, so with slow queries, callers see `TimeLimitExceededException` long before any `ThrottlingException`: queries time out as they reach the front. Size the instance with AWS's formula, vCPUs = query time in seconds × queries a second ÷ 2.
**Source:** [Query queuing in Amazon Neptune](https://docs.aws.amazon.com/neptune/latest/userguide/access-graph-queuing.html), [Choosing instance types for Amazon Neptune](https://docs.aws.amazon.com/neptune/latest/userguide/instance-types.html), [Connecting to Amazon Neptune endpoints](https://docs.aws.amazon.com/neptune/latest/userguide/feature-overview-endpoints.html)

### Adding up each function's peak concurrency overstates the account's

Lambda reports `ConcurrentExecutions` for each function, and `UnreservedConcurrentExecutions` across the Region, each **once a minute**, and AWS says to read them with **MAX**. Each function's maximum is its own busiest moment in the minute, and those moments rarely coincide, so the functions' maxima add up to more than the account ever held at once. Two functions that each peaked at 600 in the same minute may never have held more than 900 slots together. A function with reserved concurrency doesn't take from the unreserved pool at all, so it doesn't belong in the sum either. And Lambda decides what's left for on-demand calls from `ClaimedAccountConcurrency`, which counts reserved and provisioned concurrency whether it's used or not, not from `ConcurrentExecutions`.

**At scale:** to see how close the account came to its quota, graph `ClaimedAccountConcurrency` against `SERVICE_QUOTA(ConcurrentExecutions)`, not a sum of per-function graphs. To see which functions held the account's slots when it was full, you need their counts at the same moment, which minute maxima don't give you. Wind Tunnel's account gauge quotes the members' counts at the end of a second that ended at the account's peak, which add up to it, and leaves the line out when no second did.
**Source:** [Monitoring concurrency](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-concurrency.html)

### An authorizer cache's hit ratio depends on your callers, not on its TTL alone

A Lambda authorizer's cache is keyed by its identity sources, usually the caller's token. So it saves work only when the same caller comes back within the TTL (**300 seconds** by default, up to 3,600, and 0 turns it off). Each key misses once and then hits until its entry expires. With N active callers sharing λ requests a second, the hit ratio is about λ·TTL/N ÷ (1 + λ·TTL/N). For example, 10 requests a second from 333 callers, with a 300 s TTL, hits about 90% of the time. The same traffic spread over 30,000 callers hits only about 9%. A cache also starts cold: after a deploy, or at the start of a burst of new users, every request misses until each key is filled.

**At scale:** read the hit ratio you get from your own traffic before counting on the cache to protect what's behind the authorizer. A longer TTL raises the ratio, but a cached decision outlives a revoked token by up to the TTL.

### A cached authorizer policy answers for every method, not just the one that asked

A REST API's Lambda authorizer returns an IAM policy, and with caching on, API Gateway reuses that policy for the same token on **any method the authorizer guards**, not only the method whose request produced it. So an authorizer that returns a policy allowing only `GET /orders` gets the token denied on `POST /orders` until the entry expires, even when the authorizer would have allowed it. AWS's advice is to return a policy that covers every method across the API, or to turn caching off for method-specific decisions.

**At scale:** decide whether your authorizer's answer depends on the method before you turn caching on. A policy that lists every method the caller may use keeps the cache safe. A method-specific one under a cache denies (or allows) by whichever request happened to fill it.

**Source:** [Configure an API Gateway Lambda authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html)

### CloudFront makes one origin call for many misses on the same object

When an object isn't in an edge's cache, or has expired, CloudFront sends one request to the origin. Requests for the same cache key that reach that edge before the answer does don't each go to the origin. CloudFront holds them and answers them all from that one response, which AWS calls **request collapsing**, and its logs count them as hits. Only requests that share a cache key collapse, so caching on a header, a cookie, or a query string that varies by caller turns them into separate origin calls. An object that isn't requested often may also be evicted before its TTL ends, to make room.

**At scale:** a popular object that expires during a spike costs your origin one request per edge, not one per viewer. Keep the cache key narrow, or the protection goes away. A cache in your own code, such as cache-aside in front of a database, doesn't collapse requests unless you write it to: every concurrent miss for a key reaches the database.
**Source:** [Request collapsing](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/RequestAndResponseBehaviorCustomOrigin.html#request-custom-traffic-spikes), [Expiration](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Expiration.html)

### An EventBridge API destination refreshes its OAuth token only when an event arrives

An API destination whose connection uses OAuth trades its client ID and secret for an access token, and refreshes it when the endpoint answers 401 or 407, or when the token is within 60 seconds of expiring. There's no background refresh: a refresh happens only while EventBridge is delivering an event. If no event arrives in that window, the next one waits while EventBridge fetches a new token, and AWS warns that this "may increase invocation latency or result in a failed invocation".

**At scale:** a quiet integration's first event after a lull is the slow one, and a delivery can fail just because the token expired. Give the rule a retry policy above 0, as AWS recommends, so a retry picks up the new token. Wind Tunnel doesn't model authorization on delivery yet (ENG-15).
**Source:** [Authorization methods for connections](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-target-connection-auth.html)
