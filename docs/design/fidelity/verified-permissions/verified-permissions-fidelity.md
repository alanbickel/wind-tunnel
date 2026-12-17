# Fidelity: Verified Permissions

Where Wind Tunnel's model of Amazon Verified Permissions differs from AWS. How to read an entry, and the differences that matter most, are on the [fidelity index](../../fidelity.md). Its settings and defaults are in its [profile](verified-permissions-profile.md).

#### AVP-1: Each rate's burst is one second of requests

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-11-29
- **Wind Tunnel:** each rate is a token bucket holding one second's requests (200), refilled at the rate, and it starts full. There's no burst setting.
- **AWS:** gives each quota as requests per second per policy store, and doesn't say how requests are counted within the second, or whether a quiet store can take a burst over it.
- **Evidence:** Assumption.
- **Skew:** Mixed. A bucket smaller than Verified Permissions' lets fewer requests through a sudden spike; a larger one, more.
- **To close:** evidence of how Verified Permissions counts a second's requests.

#### AVP-2: A decision takes an assumed time, whatever the policies and entities

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Evidence of Verified Permissions' service time, which AWS doesn't publish; no Roadmap item yet.
- **Checked:** 2026-11-29
- **Wind Tunnel:** each `is-authorized` and `is-authorized-with-token` takes a time drawn from its action's latency setting. There's no request setting on the step for the entities or context passed, and no setting on the component for the policies it holds.
- **AWS:** doesn't publish a latency, or say whether it grows with the number of policies in the store, the entities and context in the request (up to 1 MB), or how deep the entities' parents go (up to 100 transitive parents each). `IsAuthorizedWithToken` also checks the token's signature and claims.
- **Evidence:** Assumption: the defaults, a token check adding a little time, and the time not depending on what the request carries.
- **Skew:** Mixed: unknown either way.
- **To close:** published or measured latencies, and what they grow with. If a request's size matters, a request setting on the step (ADR-0024); if the store's size does, a setting on the component.

#### AVP-3: Batch requests aren't modeled

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing in the engine: a batch is a third and fourth action on the same base, with a request setting for its size. No Roadmap item yet.
- **Checked:** 2026-11-29
- **Wind Tunnel:** the type takes only single requests. A step that needs several decisions makes one request for each.
- **AWS:** `BatchIsAuthorized` and `BatchIsAuthorizedWithToken` make up to 30 decisions in one request, all for one principal or all for one resource. Each has its own quota, 30 requests a second per policy store, so batches can reach up to 900 decisions a second each, beside the 200 single requests.
- **Evidence:** Documented: [quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html), [`BatchIsAuthorized`](https://docs.aws.amazon.com/verifiedpermissions/latest/apireference/API_BatchIsAuthorized.html).
- **Skew:** Pessimistic for a design that checks many resources for one user at once, such as filtering a list: it could batch, and gets 200 decisions a second in the model. Accurate for an authorizer, which makes one decision for each API request.
- **To close:** batch actions with their own limits, and a request setting for the decisions in a batch, which its latency may depend on.

#### AVP-4: Every request gets the same answer: served

- **Status:** Accepted: a Deny is an HTTP 200 that costs the same rate and time as an Allow, so which one comes back doesn't change the load on the policy store. What a caller does with a Deny (an authorizer refusing the API request, say) is the caller's, and belongs to its workflow.
- **Kind:** Behavior
- **Depends on:** Nothing.
- **Checked:** 2026-11-29
- **Wind Tunnel:** a request under the rate is served; the type has no Allow or Deny.
- **AWS:** answers each request with a decision, `ALLOW` or `DENY`, and the policies that decided it. Deny is the default when no policy permits the request.
- **Evidence:** Documented: [`IsAuthorizedWithToken`](https://docs.aws.amazon.com/verifiedpermissions/latest/apireference/API_IsAuthorizedWithToken.html), [`BatchIsAuthorized`](https://docs.aws.amazon.com/verifiedpermissions/latest/apireference/API_BatchIsAuthorized.html).
- **Skew:** Minor for the policy store. For the design, a denied request that would stop at the authorizer goes on to the integration in the model, so the services behind it see more load than they would.
- **To close:** if denied requests matter to a template, a share of requests denied, on the step, that the caller acts on.

#### AVP-5: Policy management isn't modeled

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** Nothing; no Roadmap item yet.
- **Checked:** 2026-11-29
- **Wind Tunnel:** the type takes only authorization requests. Its policies, templates, schema, and validation mode aren't modeled.
- **AWS:** writing a policy store's contents has quotas of its own, much lower than authorization's: 10 requests a second per policy store for `CreatePolicy`, `UpdatePolicy`, `DeletePolicy`, `PutSchema`, and the template and read calls, and 1 for identity sources; creating or deleting a policy store, 1 a second per account and Region. A policy over the size quotas (10,000 bytes, and 200,000 bytes for one principal and resource) is refused when it's written.
- **Evidence:** Documented: [quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html).
- **Skew:** Optimistic for a design that writes policies on the request path, such as one that creates a policy for each new user or shared document: it meets 10 a second long before authorization's 200.
- **To close:** a `create-policy` action with its own limit, if a template needs one.

#### AVP-6: A token request doesn't need an identity source

- **Status:** Accepted: a missing identity source is a setup mistake, refused on every request whatever the load, so it says nothing about how the design behaves under load.
- **Kind:** Setting
- **Depends on:** Nothing.
- **Checked:** 2026-11-29
- **Wind Tunnel:** the component takes `is-authorized-with-token` with no identity source set, and has no setting for one.
- **AWS:** `IsAuthorizedWithToken` needs the policy store to have an identity source, a Cognito user pool or an OIDC provider, at most one per store, and checks the token against it.
- **Evidence:** Documented: [quotas](https://docs.aws.amazon.com/verifiedpermissions/latest/userguide/quotas.html), [authorization with Verified Permissions](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-authorization-with-avp.html).
- **Skew:** Minor.
- **To close:** nothing planned.

#### AVP-7: Template C's authorizer doesn't retry a throttled call

- **Status:** Open
- **Kind:** Behavior
- **Depends on:** findings that trace Lambda concurrency held by retries back to the throttled call they wait on; no Roadmap item yet.
- **Checked:** 2026-12-17
- **Wind Tunnel:** Template C's edge from its authorizer function to the policy store makes one attempt, so a throttled `IsAuthorizedWithToken` fails the request at once ([MVP design §7](../../mvp-design.md#template-c-serverless-api-with-an-authorizer)).
- **AWS:** the Lambda authorizer that Verified Permissions sets up for an API calls it through an AWS SDK, which retries a throttling error: three attempts by default, backing off between them.
- **Evidence:** Assumption that the authorizer uses the SDK's default retries; the SDK's retry behavior is Documented: [AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html).
- **Skew:** Optimistic. In a prototype with the SDK's retries and the cache off, the authorizer's invocations held their Lambda slots while they backed off, the account's 1,000 ran out during the lunch rush, and the order handler was throttled too: a limit on authorization became an outage of every function in the account. The findings named Lambda concurrency first, without tying it to Verified Permissions or to the retries, so the template leaves the retries out to keep its lesson clear.
- **To close:** give the edge the `aws-sdk-standard` preset once the findings explain that chain.
