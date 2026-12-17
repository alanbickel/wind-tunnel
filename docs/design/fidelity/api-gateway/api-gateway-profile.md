# Profile: API Gateway

What API Gateway exposes and enforces, and what the type starts with ([a service's profile](../profile-spec.md)). This profile hasn't been researched yet: it holds only the type's defaults, its authorizers, and its rejection reasons. Where the model differs from AWS is in its [fidelity entries](api-gateway-fidelity.md).

## Default values and their evidence

| Component | Setting | Default | Evidence |
|---|---|---|---|
| API Gateway | `ratePerSec`, `burst` | 10,000/s, 5,000 | Documented account defaults ([quotas](https://docs.aws.amazon.com/apigateway/latest/developerguide/limits.html)); the account's, shared by its APIs, not per API; stage, method, and usage-plan throttles aren't modeled (APIGW-1) |
| API Gateway | `overhead` | median 10 ms, p99 25 ms | Assumption (APIGW-4) |

The authorizer result cache's TTL is under [Authorizers](#authorizers).

## Authorizers

A method can have an authorizer, which API Gateway runs before the integration. In the model, the API's first call in a step is an authorizer step, and the API makes its other calls only if the authorizer allows the request ([ADR-0029](../../../adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md)). Claims checked 2026-12-16.

| What AWS does | Modeled | Evidence |
|---|---|---|
| A **Lambda authorizer** is a Lambda function API Gateway invokes with the caller's token or request, and which returns a policy | Yes: a Lambda component as the authorizer step, invoked like any call, so it takes its account's concurrency and its edge's timeout and retries apply. What makes it deny isn't modeled (APIGW-5), nor the context it returns (APIGW-7) | Documented: [configure a Lambda authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html), [Lambda authorizer output](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-lambda-authorizer-output.html) |
| A **Cognito authorizer** (`COGNITO_USER_POOLS`) lets a call through only with a valid token from the user pool; API Gateway checks it without a function | Yes: a Cognito component as the authorizer step, checked by the API, so the pool gets no request. Fetching the pool's keys isn't modeled (APIGW-8) | Documented: [Cognito user pools as an authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-integrate-with-cognito.html) |
| IAM authorizers, and JWT authorizers for any OIDC issuer | No (APIGW-11) | Documented: see APIGW-11 |
| A Lambda authorizer's **result cache** holds its policy for a TTL: 300 s by default, up to 3,600 s, and 0 turns it off. It belongs to the authorizer, so one entry answers every method that uses it | Yes, as the API's cache of the authorizer step, with `ttlSeconds` defaulting to 300 (0 to 3,600) and a hit ratio, which is the model's, not AWS's ([ADR-0028](../../../adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md)). Each guarded call has its own cache (APIGW-6). A cache on a call that isn't an authorizer step isn't a stage cache (APIGW-12) | Documented: [`CreateAuthorizer`](https://docs.aws.amazon.com/apigateway/latest/api/API_CreateAuthorizer.html) (`authorizerResultTtlInSeconds`), [configure a Lambda authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html) |
| A **deny** is a 403 (`ACCESS_DENIED`), and a caller the authorizer can't authenticate a 401 (`UNAUTHORIZED`) | Handled by the engine as `denied` at the API, non-retryable, and cached; nothing produces one yet (APIGW-5, APIGW-9) | Documented: [gateway response types](https://docs.aws.amazon.com/apigateway/latest/developerguide/supported-gateway-response-types.html), [configure a Lambda authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html) |
| An authorizer that **fails**, or that API Gateway can't reach, is a 500 (`AUTHORIZER_FAILURE`, `AUTHORIZER_CONFIGURATION_ERROR`), which the SDKs class as transient | Yes: the API fails the request as `authorizer-failed`, transient, with the authorizer's failure (a throttle, a timeout, or one from under it) as its cause (APIGW-10). AWS's docs don't say which of the two responses a throttled or timed-out authorizer function gets; both are 500s | Documented: [gateway response types](https://docs.aws.amazon.com/apigateway/latest/developerguide/supported-gateway-response-types.html), [AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html) |

## Rejection reasons

Each reason the type rejects with, and its [error kind](../../../glossary.md#error-kind), which decides whether an edge may retry it (ADR-0025).

| Reason | Error kind | Evidence |
|---|---|---|
| `throttled` | throttling | Documented: a 429 Too Many Requests, which the SDKs class as throttling ([AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html)) |
