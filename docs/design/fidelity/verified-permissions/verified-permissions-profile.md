# Profile: Verified Permissions

What Amazon Verified Permissions exposes and enforces, researched before the type's code ([a service's profile](../profile-spec.md)). Where the model differs from AWS is in its [fidelity entries](verified-permissions-fidelity.md).

- **Checked:** 2026-11-29
- **The model, in one line:** a component is one policy store. Each authorization request takes from its API's rate, `IsAuthorized` or `IsAuthorizedWithToken`, 200 a second each; a request over it is refused as `ThrottlingException`, and the rest are served after a latency drawn for the action, whether the decision is Allow or Deny.
- **Model choices:**
  - **The quotas are per component, as AWS's are.** AWS gives each authorization quota "per Region per policy store", so two policy stores have 200 a second each. Unlike Cognito's, which is the account's, they aren't shared across an account group.
  - **Two actions, two rates.** `IsAuthorized` and `IsAuthorizedWithToken` have separate quotas, so the type has a limit for each, and a workload that calls both gets 200 a second of each. Neither takes from the other.
  - **A Deny is a served request.** Verified Permissions answers HTTP 200 with a decision of `ALLOW` or `DENY`, and a Deny costs the same as an Allow. The type models load, not decisions: every request under the rate is served (AVP-4).
  - **A token check isn't a call to Cognito.** `IsAuthorizedWithToken` checks the token's signature against the user pool's published keys and its expiry, not with a request to the pool. So the Cognito component sees nothing of it, as with an API Gateway JWT authorizer.
  - **No batches.** `BatchIsAuthorized` and `BatchIsAuthorizedWithToken` have quotas of their own, 30 a second for up to 30 decisions each; the type leaves them out (AVP-3).
  - **A burst of one second's requests.** AWS gives the quotas per second and doesn't say how requests are counted within the second, so each rate is a token bucket that holds one second of requests, with no burst setting (AVP-1).
  - **Assumed latencies, the same for every request.** AWS doesn't publish how long a decision takes, or whether it grows with the policies in the store or the entities in the request. So there are no request settings on the step (ADR-0024), and the defaults are assumptions (AVP-2).
- **Shape:** a rate-limited request/response service, on the shared base (`rate-limited-service.ts`), as S3 and Cognito are: two limits, two actions that each take one token from their own, each with its own latency setting, and one rejection reason. It needs nothing the base lacks.

## Actions

| Wind Tunnel action | Verified Permissions requests | Rate it counts against | Evidence |
|---|---|---|---|
| `is-authorized` | `IsAuthorized`: the caller names the principal and passes its entities | `IsAuthorized`, 200 per second per policy store | Documented ([quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html)) |
| `is-authorized-with-token` | `IsAuthorizedWithToken`: the principal comes from a Cognito or OIDC ID or access token, which the service validates | `IsAuthorizedWithToken`, 200 per second per policy store | Documented ([quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html), [`IsAuthorizedWithToken`](https://docs.aws.amazon.com/verifiedpermissions/latest/apireference/API_IsAuthorizedWithToken.html)) |
| None | `BatchIsAuthorized`, `BatchIsAuthorizedWithToken`: up to 30 decisions sharing a principal or a resource | Their own, 30 per second each per policy store | Documented ([quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html), [`BatchIsAuthorized`](https://docs.aws.amazon.com/verifiedpermissions/latest/apireference/API_BatchIsAuthorized.html)); not modeled (AVP-3) |
| None | Policy management: policy stores, policies, templates, schemas, identity sources | Their own, mostly 10 per second per policy store; 1 per account for creating or deleting a policy store | Documented ([quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html)); not modeled (AVP-5) |

Steps take only `invoke`, `read`, `write`, `enqueue`, `sign-in`, and `refresh` today (`StepAction`, and the project document's schema), so the type adds `is-authorized` and `is-authorized-with-token` to both. That's a change to the domain model, not to the engine.

## Settings

Settings AWS exposes that could change how a policy store behaves under load.

| Setting | AWS default | Range | Modeled |
|---|---|---|---|
| `IsAuthorized` requests per second | 200 | Raisable in Service Quotas | Yes, as `isAuthorizedPerSec` |
| `IsAuthorizedWithToken` requests per second | 200 | Raisable in Service Quotas | Yes, as `isAuthorizedWithTokenPerSec` |
| Batch requests per second (`BatchIsAuthorized`, `BatchIsAuthorizedWithToken`) | 30 each | Raisable in Service Quotas | No (AVP-3) |
| Policies, templates, and schema in the store | None | Up to the size quotas below | No: a decision takes the same time whatever the store holds (AVP-2) |
| Identity source (a Cognito user pool or an OIDC provider) | None | At most 1 per policy store | No: the type takes `is-authorized-with-token` whether one is set or not (AVP-6) |
| Policy validation mode (`STRICT` or `OFF`) | Set when the store is created | `STRICT`, `OFF` | No: it checks policies when they're written, not decisions (AVP-5) |

Evidence: Documented: [quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html), [`IsAuthorizedWithToken`](https://docs.aws.amazon.com/verifiedpermissions/latest/apireference/API_IsAuthorizedWithToken.html).

## Default values and their evidence

What the type starts with, and how sure each default is.

| Component | Setting | Default | Evidence |
|---|---|---|---|
| Verified Permissions | `isAuthorizedPerSec` | 200/s | Documented default per policy store ([quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html)) |
| Verified Permissions | `isAuthorizedWithTokenPerSec` | 200/s | Documented default per policy store ([quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html)) |
| Verified Permissions | `isAuthorizedLatency` | median 10 ms, p99 40 ms | Assumption: one regional API call (AVP-2) |
| Verified Permissions | `isAuthorizedWithTokenLatency` | median 12 ms, p99 50 ms | Assumption: it also checks the token's signature and claims (AVP-2) |

## Quotas

| Quota | Default | Raisable | Scope | Modeled |
|---|---|---|---|---|
| `IsAuthorized` requests | 200 per second | Yes | Per policy store, in a Region | Yes, as `isAuthorizedPerSec` |
| `IsAuthorizedWithToken` requests | 200 per second | Yes | Per policy store, in a Region | Yes, as `isAuthorizedWithTokenPerSec` |
| `BatchIsAuthorized` and `BatchIsAuthorizedWithToken` requests | 30 per second each; up to 30 decisions a request | Yes (the rate) | Per policy store, in a Region | No (AVP-3) |
| Policy management requests (`CreatePolicy`, `UpdatePolicy`, `PutSchema`, and others) | 10 per second each; 1 for identity sources | Yes | Per policy store | No (AVP-5) |
| `CreatePolicyStore`, `DeletePolicyStore` | 1 per second | No | Per account and Region | No (AVP-5) |
| Authorization request size | 1 MB | No | Per request | No (AVP-2) |
| Entities in a batch request | 100 principals and 100 resources | Not stated | Per request | No (AVP-3) |
| Policy size; all policies for one resource; for one principal and resource | 10,000 bytes; 1 MB; 200,000 bytes | Yes; yes; no | Per policy store | No: refused when a policy is written (AVP-5) |
| Policy stores | 30,000 | Yes | Per account and Region | No |

Evidence: Documented: [quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html), [`BatchIsAuthorized`](https://docs.aws.amazon.com/verifiedpermissions/latest/apireference/API_BatchIsAuthorized.html).

## Behavior under load

- **Over a quota:** refused with `ThrottlingException`, HTTP 400, naming the quota's code. The AWS SDKs class `ThrottlingException` as a throttling error and retry it, by default after a jittered wait of up to 1,000 ms and then up to 2,000 ms, three attempts in all. An edge with the AWS SDK standard preset retries it so (ENG-2). Documented: [`IsAuthorized` errors](https://docs.aws.amazon.com/verifiedpermissions/latest/apireference/API_IsAuthorized.html#API_IsAuthorized_Errors), [quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html), [AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html).
- **A Deny:** an HTTP 200 with `"decision": "DENY"`, the default when no policy permits the request (AVP-4). Documented: [`IsAuthorizedWithToken`](https://docs.aws.amazon.com/verifiedpermissions/latest/apireference/API_IsAuthorizedWithToken.html).
- **Scaling:** none of its own. Each quota is fixed per policy store until you raise it. Documented: [quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html).
- **Bursts:** AWS gives the quotas per second and says nothing about a burst over them (AVP-1). Assumption.
- **Latency:** AWS doesn't publish it, or what it depends on (AVP-2). Assumption.
- **Token checks:** `IsAuthorizedWithToken` checks that the token's signature comes from the user pool's published keys, that it isn't expired, and that its client and `token_use` claims match. It doesn't check whether the token was revoked or the user deleted. Documented: [authorization with Verified Permissions](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-authorization-with-avp.html).
- **Who calls it on an API's path:** a policy store set up with API Gateway adds a Lambda authorizer to a REST API, which calls `IsAuthorizedWithToken` for each request the authorizer cache doesn't answer. The cache's TTL in that setup is 120 seconds, so a cached decision saves both the Lambda invocation and the Verified Permissions call. Documented: [API-linked policy stores](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/policy-stores_api-userpool.html).

## Rejection reasons

Each reason the type rejects with, and its [error kind](../../../glossary.md#error-kind), which decides whether an edge may retry it (ADR-0025).

| Reason | Error kind | Evidence |
|---|---|---|
| `throttled` | throttling | Documented: a `ThrottlingException`, which the SDKs class as throttling ([AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html)) |
