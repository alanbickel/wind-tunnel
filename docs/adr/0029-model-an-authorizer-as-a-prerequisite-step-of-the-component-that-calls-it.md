# ADR-0029: Model an authorizer as a prerequisite step of the component that calls it

- **Status:** Accepted
- **Date:** 2026-12-15

## Context

In AWS, a component can call an authorizer before it does the work a request asks for, and stop if the authorizer says no. API Gateway is the first such component Wind Tunnel models ([#429](https://github.com/alanbickel/wind-tunnel/issues/429)), and nothing in this ADR is specific to it: a method calls its authorizer before its integration. API Gateway's authorizer is one of:

- a **Lambda authorizer**: API Gateway invokes a Lambda function, and caches the policy it returns. The cache's TTL is 300 s by default, up to 3,600 s, and 0 turns it off. The function is an ordinary Lambda, so it shares its account's concurrency with the handlers ([ADR-0027](0027-share-account-level-limits-across-an-account-group.md)), and it can call other services: the one Verified Permissions sets up for a REST API calls `IsAuthorizedWithToken`, and its cache's TTL is 120 s.
- a **Cognito or JWT authorizer**: API Gateway checks the token itself, against the issuer's public keys. It caches the keys "for up to two hours on a best-effort basis", so the user pool sees no request for most checks ([Cognito profile](../design/fidelity/cognito/cognito-profile.md), "Token checks").

Either kind can allow the request, deny it, or fail to answer: a Lambda authorizer can error, be throttled, or time out, and so can anything it calls; a token check fails if the keys can't be fetched.

What's in place:

- **A workflow is a call tree.** A `Step` names a component and an action, and its `calls` are child steps, made one at a time after the component's own work. A failed call fails the step at once, so the calls after it never run ([simulation.ts](../../src/domain/engine/simulation.ts) `continueVisit`, `childSettled`). The failure passes up to the caller unchanged, as a transient one ([ADR-0025](0025-give-each-failure-an-error-kind-and-retry-by-it.md) decision 1.3), and a run counts failed requests by that cause, `"<component>: <reason>"` ([cause-counts.ts](../../src/domain/metrics/cause-counts.ts)). A call either succeeds or fails: nothing can answer "no" without failing.
- **A cache can guard a call** ([ADR-0028](0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md)). Any component whose type declares `caches` can own one, a step names its cache's owner with `cache: { ownerId }`, and a hit answers the call at once, without reaching its component. No AWS type declares `caches` yet.
- **Types opt in to what the engine does for them,** and the engine never branches on a type's name (the Open/Closed rule in CONTRIBUTING). Cognito's type has the actions `sign-in` and `refresh`, and nothing that checks a token.

This ADR decides how a component calls an authorizer, how an authorizer's answer stops or continues the component's work, how a token check runs, what caches the answer, and what's left out.

## Decision

This ADR uses three terms, and only these:

- **the authorizer:** the component that authorizes a request, such as a Lambda function or a Cognito user pool;
- **the authorizer step:** the step in the workflow that calls the authorizer;
- **the calling component:** the component whose step makes the authorizer step, such as an API.

### 1. A component can call an authorizer before anything else it does

1. **A calling component's first call can be an authorizer step,** marked by `role: "authorizer"` on that step. The calling component makes its other calls only if the authorizer allows the request (decision 2). Since a step already makes its calls in order and stops at a failure, this needs no change to how a step runs, only to what stops it.
2. **The role names no kind of authorizer.** There's no `authorizer: "lambda" | "cognito" | "jwt"`, and nothing in the role is specific to API Gateway, so any calling component can use one.
3. **A type opts in to being an authorizer** by declaring `authorizer` on its definition, as a type opts in to `caches`:

   ```ts
   interface AuthorizerDeclaration {
     /** The action an authorizer step names on this type. */
     readonly action: string;
     /** True if the calling component checks the request itself, without sending it to the authorizer. */
     readonly checkedByCaller: boolean;
   }
   ```

   - **A Lambda function** declares `{ action: "invoke", checkedByCaller: false }`. The calling component invokes it: a real call that takes its account's concurrency, that its edge's timeout and retries apply to, that a cache can guard, and that can make calls of its own, such as to Verified Permissions.
   - **A Cognito user pool** declares `{ action: "check-token", checkedByCaller: true }`. The calling component checks the token against the pool's public keys itself (decision 3).

   A new kind of authorizer (an OIDC provider for a JWT authorizer, say) is a new type with its own declaration. `checkedByCaller` says how the engine runs the authorizer step, not what kind of authorizer it is.
4. **`check-token` isn't one of Cognito's actions.** The pool never serves it, so its `actions` stay `sign-in` and `refresh`. The run checks accept a type's authorizer action on an authorizer step only (decision 5).
5. **The role is a field of the step itself,** like `cache`. So `withCalls`, `removeStep`, and `setStepSetting` name it when they rebuild a step, and `changeStep` drops it on purpose, as it drops `cache` (CONTRIBUTING's Gotchas). Saved projects need no migration: the field is optional.

### 2. An authorizer allows, denies, or fails

1. **An authorizer step ends in one of three outcomes,** which the engine carries as a structure, not a boolean, so later work can add to it:
   - **allowed:** the authorizer answered yes. The calling component makes its next call.
   - **denied:** the authorizer answered no. It did its work, so the authorizer counts its own work as completed, not failed, and its edge doesn't retry it.
   - **failed:** the authorizer couldn't answer: it, or something it called, errored, was throttled, or timed out, after its edge's retries.
2. **On a deny, the calling component stops.** It makes none of its other calls, and fails the request with `{ componentId: <the calling component>, reason: "denied" }`. The engine gives `denied` its error kind itself, as it gives `timeout` its kind: non-retryable, since API Gateway answers a deny with a 401 or 403, which an SDK doesn't retry. That makes it the one engine failure that isn't transient, which amends [ADR-0025](0025-give-each-failure-an-error-kind-and-retry-by-it.md) decision 1.3 ([its addendum of 2026-12-15](0025-give-each-failure-an-error-kind-and-retry-by-it.md#addendum-2026-12-15)).
3. **On a failure, the calling component stops too,** and fails the request with `{ componentId: <the calling component>, reason: "authorizer-failed", cause: <the authorizer step's failure> }`. `Failure` gets an optional `cause`, so a run counts each failed request once, under a cause that names both, such as `"orders-api: authorizer-failed (auth-fn: throttled)"`. Nesting the cause is a deliberate exception to ADR-0025 decisions 1.3 and 1.4, under which a failure from further down passes up with its cause unchanged: here the calling component's failure is the cause that failures by cause count ([ADR-0017](0017-count-failed-async-deliveries-by-cause.md)), and the authorizer's is kept inside it. ADR-0025's addendum of 2026-12-15 records it. It passes up as transient, as any failure from further down does (ADR-0025 decision 1.3); that AWS answers a failed authorizer with a 5xx is an Assumption until the API Gateway profile checks it.
4. **The two are kept apart on purpose.** A deny is usually the request's or the user's doing; a failure is the architecture's, including an authorizer such as Cognito or Verified Permissions being unreachable or overloaded. So a deny is never counted as `authorizer-failed`, nor the other way round. Both reasons are the engine's, like `"timeout"`: no type rejects with them, or lists them (ADR-0016).
5. **What produces a deny is left out** (decision 6). A type's work can end in a deny, as an effect it returns to the engine ([ADR-0006](0006-components-return-effects-to-the-engine.md)), but no AWS type returns one yet: a Lambda or Cognito authorizer always allows. A test type that always denies shows that the calling component stops.

### 3. A token check is the calling component's own work

1. **For an authorizer whose type is `checkedByCaller`, the engine sends no request to the authorizer.** The authorizer step ends at once, allowed: no arrival at the user pool, no edge, no event. It allows because nothing produces a deny yet (decision 2.5), not because a check can't deny.
2. **The check itself adds no latency of its own;** checking a signature against cached keys is part of the calling component's `overhead` (APIGW-4, already an Assumption). In AWS, a request whose keys aren't cached waits while API Gateway fetches them from the issuer. The model leaves that fetch out, so it never slows a request.
3. **So the model never fails a token check.** In AWS, one can fail when the keys can't be fetched, for instance because the issuer is unreachable. The fetch, its latency, and its failures are a fidelity entry. An invoked authorizer, such as a Lambda that calls Verified Permissions, fails as any call does (decision 2.3).

### 4. The calling component chooses the cache that guards its authorizer step

1. **An authorizer step is an ordinary guarded call.** Which cache guards it, if any, is the calling component's step's choice: any component whose type declares `caches` can own it (ADR-0028 decision 1.2).
2. **For example, API Gateway owns the cache that guards its own authorizer step,** because in AWS the authorizer's result cache is part of API Gateway. There, the calling component and the cache's owner are the same component; for another calling component they needn't be. So API Gateway's type declares `caches`: a TTL of 0 to 3,600 s, with a default of 300 s; the engine adds `hitRatio`, which defaults to 0 (ADR-0028 decision 3), so no template's result changes until it sets one. An API's authorizer step names that API as its cache's owner: `cache: { ownerId: <the API's id> }`. Verified Permissions' 120 s is a `ttlSeconds` on that step, set by the template that uses it ([#430](https://github.com/alanbickel/wind-tunnel/issues/430)), not API Gateway's default.
3. **A custom authorizer's own cache is part of its own workflow.** An authorizer Lambda that keeps results in DynamoDB, say, reads and writes it in steps of its own, under the authorizer step, as ordinary calls.
4. **A cache stores the authorizer's answer, allowed or denied,** and a hit answers with it, so a cached deny denies again. A deny is a call that succeeded with "no" for an answer, so it's stored, and a failed authorizer step stores nothing (ADR-0028 decision 2.3). Under ADR-0028 decisions 1.1 and 2.3, an entry holds no answer and a hit always answers as a success, so this amends them: an entry holds the call's answer, and a hit answers with it ([ADR-0028's addendum of 2026-12-15](0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md#addendum-2026-12-15)). A hit skips the authorizer and everything under it, such as `IsAuthorizedWithToken`.
5. **An authorizer step whose type is `checkedByCaller` can't have a cache.** It sends no request, so there's nothing to skip.

### 5. Run checks

An authorizer step is a run issue, found before the run starts, if any one of these is true:

1. it's a root or an async root, not a call;
2. it isn't its calling component's first call;
3. its authorizer's type doesn't declare `authorizer`, or the step doesn't name that declaration's action;
4. it has a cache, and its authorizer's type is `checkedByCaller`.

A step that names a type's authorizer action without the authorizer role is a run issue too, under the existing check of a step's action. Each issue says what's wrong and points to the step, as the cache checks do.

### 6. What this ADR leaves out

- **What makes an authorizer deny:** a deny share, a caller's attributes, or a deny from further down (Verified Permissions answering DENY to an authorizer Lambda) becoming the authorizer's answer. The engine handles a deny (decision 2); nothing real produces one.
- **How reports collect, set apart, or explain denies.** A deny is counted under its cause like any failure, so a run's totals still add up.
- **A custom authorizer that retries after a deny.** An edge retries only failures, and a deny is an answer, so the model can't show an authorizer Lambda that calls Verified Permissions again after a DENY, a bug real authorizers have.
- **The authorizer's context,** the map a Lambda authorizer can return for the integration. Steering a request by its caller's attributes is a general feature for its own issue. A cache hit stands for the authorizer's cached answer, not just its success, so that feature can't make a hit and a miss behave differently.
- **Entries shared by two methods behind one authorizer** (ADR-0028 decision 1.4). Each guarded call has its own, so two methods have two caches where AWS has one.
- **Fetching a token check's keys** (decision 3), and **IAM authorizers**.

## Consequences

- **The calling component's order of work needs little engine change.** Steps already make their calls in order and stop at a failure. The engine gains four things: ending a `checkedByCaller` authorizer step at once, stopping on a deny as well as a failure, wrapping an authorizer step's failure with its cause, and storing a call's answer in a cache entry.
- **An authorizer is visible in the workflow,** and so is everything under it: the authorizer Lambda's call to Verified Permissions is an ordinary step under the authorizer step. Modeling the authorizer as the API's configuration couldn't show that, and modeling it as an edge couldn't put it before the integration.
- **A user has to place the authorizer step first.** Nothing in the API's type says it needs one, so the run checks catch a misplaced authorizer step, not a missing one.
- **A Cognito authorizer step reaches nothing.** It shows the dependency on the pool in the workflow, but adds no load and no latency, which is what AWS does for a check whose keys are cached, and never fails, which AWS doesn't promise.
- **Deny exists before anything produces it.** The engine and the cache handle it, and a test type exercises both, so the feature that produces denies adds a producer and its reporting, not an engine change.
- **`Failure` gets a nested cause.** Reports that read a failure's cause have to name both levels, and the reconciliation tests check that each failed request is still counted once.
- **A cache entry holds an answer, not just a success,** which amends ADR-0028. Nothing denies yet, so no run's result changes.
- **Two accepted ADRs are amended:** ADR-0025, for `denied`'s kind and the nested cause (decisions 2.2 and 2.3), and ADR-0028, for the cached answer (decision 4.4). Each has an addendum of 2026-12-15.
- **API Gateway declaring `caches` lets an API guard any of its calls,** not only its authorizer step. That looks like a REST API's stage cache, but isn't one (that cache keys on the request and is a paid, sized cluster). A fidelity entry says so.
- **A new field on `Step`.** It joins `async`, `settings`, and `cache` in the fields the step-rebuilding commands must name.
- **Follow-up work:** the model and its run checks, the engine and its tests, and the report and docs, filed as sub-issues of [#429](https://github.com/alanbickel/wind-tunnel/issues/429). Placing an authorizer on the canvas is the UI's own issue.
