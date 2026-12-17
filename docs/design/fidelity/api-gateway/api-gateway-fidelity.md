# Fidelity: API Gateway

Where Wind Tunnel's model of API Gateway differs from AWS. How to read an entry, and the differences that matter most, are on the [fidelity index](../../fidelity.md). Its settings and defaults are in its [profile](api-gateway-profile.md).

#### APIGW-1: Stage, method, and usage-plan throttles aren't modeled

- **Status:** Open
- **Kind:** Setting
- **Depends on:** Nothing; out of scope for [#362](https://github.com/alanbickel/wind-tunnel/issues/362), which made the account's limit shared.
- **Checked:** 2026-12-10
- **Wind Tunnel:** the account's APIs share its request rate and burst (default 10,000 requests/s, burst 5,000). The account is the component's account group, or the implicit account if it's in none (ENG-9). No API, stage, method, or client can have a lower limit of its own.
- **AWS:** the default limit applies per account, per Region, across all HTTP, REST, and WebSocket APIs. It's 2,500 requests/s with a burst of 1,250 in some newer Regions. Stage, method, and usage-plan limits can be lower.
- **Evidence:** Documented: [API Gateway quotas](https://docs.aws.amazon.com/apigateway/latest/developerguide/limits.html), [throttling](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html).
- **Skew:** Optimistic for a project that sets a lower limit on a stage, method, or usage plan: the model throttles only at the account's limit, so a capped API or client gets more than it would in AWS.
- **To close:** an optional throttle per API (a stage's or method's), and per client (a usage plan), each its own bucket in front of the account's.

#### APIGW-2: Throttling is exact

- **Status:** Accepted: AWS's throttling is a best-effort target, so an exact bucket is the fair reading of the documented limit.
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-10-14
- **Wind Tunnel:** the token bucket is exact.
- **AWS:** "Both throttles and quotas are applied on a best-effort basis and should be thought of as targets rather than guaranteed request ceilings."
- **Evidence:** Documented: [throttling](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html).
- **Skew:** Minor. AWS may let some extra requests through.
- **To close:** probably not worth it.

#### APIGW-3: API Gateway → Lambda edges can retry

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing for the templates' edges; client retries are ENG-7 (M10 item 4).
- **Checked:** 2026-10-14
- **Wind Tunnel:** any edge can have a retry policy, including API Gateway → Lambda.
- **AWS:** we believe API Gateway doesn't retry a failed or throttled Lambda integration; it returns the error to the client, which may retry.
- **Evidence:** Assumption.
- **Skew:** Pessimistic if a template sets retries on these edges.
- **To close:** templates should use `maxAttempts: 1` on API Gateway's outgoing edges. Model client retries with ENG-7.

#### APIGW-4: Overhead time

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-10-14
- **Wind Tunnel:** about 10 ms median, 25 ms p99, per request.
- **AWS:** not published. The difference between CloudWatch's `Latency` and `IntegrationLatency` shows the actual overhead.
- **Evidence:** Assumption.
- **Skew:** Minor.

#### APIGW-5: Every authorizer allows or fails; nothing denies

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet. Nothing produces a deny ([ADR-0029](../../../adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md) decision 6).
- **Checked:** 2026-12-16
- **Wind Tunnel:** an authorizer step ends allowed, or failed when the authorizer or anything under it fails. A failed one stops the calling component, which fails the request as `authorizer-failed`, with the authorizer's failure as its cause, transient. The engine handles a deny, which fails the request at the calling component as `denied`, non-retryable, and a cache stores it, but no AWS type returns one: only a test type does.
- **AWS:** a Lambda authorizer returns a policy whose `Effect` is `Allow` or `Deny`; on a deny, "API Gateway returns a `403 Forbidden` HTTP response and the method request fails". An authorizer that fails, or that API Gateway can't reach, is answered with a 500 (`AUTHORIZER_FAILURE`, `AUTHORIZER_CONFIGURATION_ERROR`), which the SDKs retry as transient; the docs don't say which of the two a throttled or timed-out authorizer function gets.
- **Evidence:** Documented: [Lambda authorizer output](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-lambda-authorizer-output.html), [configure a Lambda authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html), [gateway response types](https://docs.aws.amazon.com/apigateway/latest/developerguide/supported-gateway-response-types.html), [AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html).
- **Skew:** Optimistic: every request an authorizer answers is allowed, so no request is refused for its caller's own reasons.
- **To close:** a deny share or a caller's attributes, as ADR-0029 decision 6 leaves out.

#### APIGW-6: Two methods behind one authorizer have two caches

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-12-15
- **Wind Tunnel:** each guarded call has its own cache ([ADR-0028](../../../adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md) decision 1.4), so two workflows whose API calls the same authorizer cache their answers apart.
- **AWS:** the authorizer's result cache belongs to the authorizer, keyed by its identity source, and its policy must be "applicable to all methods across an API", so one entry answers every method that uses that authorizer.
- **Evidence:** Documented: [configure a Lambda authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html).
- **Skew:** Pessimistic: a caller who calls two methods within the TTL is authorized twice where AWS would hit the cache.
- **To close:** caches shared by several guarded calls.

#### APIGW-7: The authorizer's context isn't modeled

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; steering a request by its caller's attributes is a feature of its own.
- **Checked:** 2026-12-15
- **Wind Tunnel:** an authorizer's answer is allow or fail; it carries nothing to the integration.
- **AWS:** a Lambda authorizer can return a `context` map, which API Gateway passes to the integration, for instance to save the backend fetching credentials again.
- **Evidence:** Documented: [Lambda authorizer output](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-lambda-authorizer-output.html).
- **Skew:** Minor for load: a backend that uses the context does less work, which a template can model by giving the handler fewer calls.
- **To close:** with the feature that steers a request by its caller's attributes.

#### APIGW-8: A token check's key fetch isn't modeled

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-12-15
- **Wind Tunnel:** an authorizer step whose authorizer's type is `checkedByCaller` (Cognito) ends at once, allowed: no arrival at the pool, no edge, no added latency, and it never fails ([ADR-0029](../../../adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md) decision 3). Checking the signature is part of the API's overhead (APIGW-4).
- **AWS:** API Gateway checks the token against the issuer's public keys, which it caches "for up to two hours on a best-effort basis"; a request whose keys aren't cached waits for the fetch, and fails if the issuer can't be reached.
- **Evidence:** Documented: the [Cognito profile](../cognito/cognito-profile.md)'s "Token checks".
- **Skew:** Optimistic: no request waits for, or fails on, a key fetch.
- **To close:** a key fetch per key-cache expiry, with its latency and failures.

#### APIGW-9: An edge never retries a deny

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-12-15
- **Wind Tunnel:** an edge retries failures only; a deny is an answer, so it's never retried.
- **AWS:** a custom authorizer is code, and can call its policy service again after a DENY, a bug real authorizers have.
- **Evidence:** Assumption.
- **Skew:** Optimistic for an authorizer with that bug: the model can't show the extra calls.
- **To close:** probably not worth it; a deny producer that knows its retries would.

#### APIGW-10: A nested authorizer's failure is counted by its innermost cause

- **Status:** Accepted: a cause names what refused the request, and one level keeps each failure counted once under a key a reader can follow.
- **Kind:** Behavior
- **Depends on:** Nothing.
- **Checked:** 2026-12-15
- **Wind Tunnel:** when an authorizer step fails because the authorizer's own authorizer failed, the request's cause is the innermost failure, `"api: authorizer-failed (inner-auth: throttled)"`; the authorizer in between isn't named.
- **AWS:** each API Gateway in the chain answers its own caller; the client sees only the outermost answer.
- **Evidence:** Assumption.
- **Skew:** Minor: the report names the component that refused, not every component the failure passed through.
- **To close:** not planned.

#### APIGW-11: IAM authorizers and generic OIDC/JWT authorizers aren't modeled

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-12-15
- **Wind Tunnel:** an authorizer is a Lambda function (invoked) or a Cognito user pool (checked by the API).
- **AWS:** an API can also be authorized with IAM (SigV4 and IAM policies), or with a JWT authorizer that validates tokens from any OpenID Connect issuer, "without a function".
- **Evidence:** Documented: [control access to a REST API](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-control-access-to-api.html), [JWT authorizers for HTTP APIs](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html).
- **Skew:** Minor: a JWT authorizer behaves as the Cognito one does (APIGW-8), so a Cognito authorizer step stands in for it.
- **To close:** a type for an OIDC issuer that declares `checkedByCaller`.

#### APIGW-12: An API's cache on any other call isn't a stage cache

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-12-15
- **Wind Tunnel:** API Gateway declares `caches` for its authorizer's result cache, so an API can own the cache of any call it guards, such as its integration: a TTL cache with a hit ratio, free, and of no size.
- **AWS:** a REST API's stage cache keys on request parameters, is a dedicated cache instance whose capacity you choose, and "is charged by the hour based on the cache size that you select".
- **Evidence:** Documented: [cache settings for REST APIs](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-caching.html).
- **Skew:** Optimistic for a project that uses it as a stage cache: it never runs out of capacity and costs nothing.
- **To close:** a stage cache of its own, with its size.
