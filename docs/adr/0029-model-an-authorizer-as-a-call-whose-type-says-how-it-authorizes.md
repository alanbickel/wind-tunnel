# ADR-0029: Model an authorizer as its parent's first call, whose target's type says how it authorizes

- **Status:** Accepted
- **Date:** 2026-12-15

## Context

In AWS, an API Gateway method can have an authorizer that runs before its integration ([#429](https://github.com/alanbickel/wind-tunnel/issues/429)). It's one of:

- a **Lambda authorizer**, which invokes a Lambda function and caches the result: TTL 300 s by default, up to 3,600 s, and 0 turns the cache off. The function is an ordinary Lambda, so it shares its account's concurrency with the handlers ([ADR-0027](0027-share-account-level-limits-across-an-account-group.md)). The one Verified Permissions sets up for a REST API calls `IsAuthorizedWithToken`, with a TTL of 120 s.
- a **Cognito or JWT authorizer**, which checks the token against the issuer's published keys, which API Gateway caches, so the user pool sees no request ([Cognito profile](../design/fidelity/cognito/cognito-profile.md), "Token checks").

What's in place:

- **A workflow is a call tree.** A `Step` names a component and an action, and its `calls` run one at a time after the component's own work. A failed call fails the visit at once, so the calls after it never run ([simulation.ts](../../src/domain/engine/simulation.ts) `continueVisit`, `childSettled`). The failure passes up to the caller unchanged, as a transient one ([ADR-0025](0025-give-each-failure-an-error-kind-and-retry-by-it.md) decision 1.3), and a run counts failed requests by that cause, `"<component>: <reason>"` ([cause-counts.ts](../../src/domain/metrics/cause-counts.ts)).
- **A cache can guard a call** ([ADR-0028](0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md)). A type opts in by declaring `caches`, a step names its guard's owner with `cache: { ownerId }`, and a hit answers the call as a success at once, without reaching its component. It's the only way today that a call settles without being made. No AWS type declares `caches` yet.
- **Types opt in to what the engine does for them,** and the engine never branches on a type's name (the Open/Closed rule in CONTRIBUTING). Cognito's type has the actions `sign-in` and `refresh`, and nothing that checks a token.

The agreed direction, which this ADR weighs and records: an authorizer is a call in the workflow tree, the step says only that the call authorizes, and the target's type says what authorizing means. This ADR decides how that's modeled, how a Cognito authorizer runs when it calls nothing, what a failed authorization returns, and what's left out.

## Decision

### 1. An authorizer is a call with the authorizer role

1. **A step that is a call may have `role: "authorizer"`.** It says that this call decides whether its parent's other calls run. The API's step calls the authorizer first and the integration after it. Because a step runs its calls in order and a failed call fails the visit, the integration runs only once the authorizer succeeds, with no change to how a visit runs.
2. **The role names no kind of authorizer.** There's no `authorizer: "lambda" | "cognito" | "jwt"`. Nothing in the role is specific to API Gateway either, so any type whose requests are authorized first (AppSync, later) makes the same call.
3. **A type opts in to being an authorizer** by declaring `authorizer` on its definition, as a type opts in to `caches`:

   ```ts
   interface AuthorizerDeclaration {
     /** The action an authorizer step names on this type. */
     readonly action: string;
     /** True if the caller checks the token itself, so the call never reaches the component. */
     readonly checkedByCaller: boolean;
   }
   ```

   - **Lambda** declares `{ action: "invoke", checkedByCaller: false }`. It authorizes by being invoked: a real call that takes its account's concurrency, that its edge's timeout and retries apply to, and that a cache can guard.
   - **Cognito user pool** declares `{ action: "check-token", checkedByCaller: true }`. It authorizes by its tokens being checked against its published keys, which the caller does (decision 2).

   A new kind of authorizer (an OIDC provider for a JWT authorizer, say) is a new type with its own declaration, not a new value anywhere. `checkedByCaller` says how the engine runs the call, not what kind of authorizer it is.
4. **`check-token` isn't one of Cognito's actions.** The pool never serves it, so its `actions` stay `sign-in` and `refresh`. The run check of a step's target accepts a type's authorizer action on an authorizer step only.
5. **The role is a field of the step itself,** like `cache`. So `withCalls`, `removeStep`, and `setStepSetting` name it when they rebuild a step, and `changeStep` drops it on purpose, as it drops `cache` (CONTRIBUTING's Gotchas). Saved projects need no migration: the field is optional.

### 2. A call the caller checks settles at once, and reaches nothing

1. **The engine answers an authorizer call whose target's type is `checkedByCaller` as a success at once,** the way a cache hit is answered: no arrival at the target, no edge, no event. The pool's metrics don't count it, as the pool sees no request in AWS.
2. **It adds no latency beyond the caller's own work.** API Gateway checks the signature against keys it has cached, which costs it next to nothing, so the check is part of its `overhead` (APIGW-4, already an Assumption). A fidelity entry records it.
3. **It never fails.** A token check fails only for a bad token, which is a deny (decision 5), and the keys are cached for up to two hours, so the pool being slow or throttled doesn't reach it.

### 3. A failed authorization fails the visit with its own reason, and keeps its cause

1. **When an authorizer call fails** (its target errors, throttles, or times out, after its edge's retries), the parent's visit fails with `{ componentId: <the parent>, reason: "authorizer-failed" }`, and the calls after it don't run. The reason is the engine's, like `"timeout"`, so no type may reject with it (ADR-0016), and no type lists it.
2. **The failure keeps its cause.** `Failure` gets an optional `cause: Failure`, the authorizer call's own failure. A run counts each failed request once, under a cause that names both, such as `"orders-api: authorizer-failed (auth-fn: throttled)"`, so failures by cause still add up to failed requests, and still say what went wrong underneath.
3. **It passes up as transient,** as any failure from further down does (ADR-0025 decision 1.3). That AWS answers an authorizer that fails or times out with a 5xx, not a 401 or 403, is an Assumption until the API Gateway profile checks it.
4. **No 401/403 split.** Denies aren't modeled (decision 5), so every failed authorization is the authorizer's failure, not the caller's.

### 4. The authorizer's cache is an ordinary guarded call

1. **API Gateway declares `caches`,** with a TTL of 0 to 3,600 s and a default of 300 s. The engine adds `hitRatio`, which defaults to 0 (ADR-0028 decision 3), so no template's result changes until it sets one.
2. **The step that calls the authorizer Lambda names the API as its cache's owner:** `cache: { ownerId: <the API's id> }`. A hit skips the Lambda and everything under it, such as `IsAuthorizedWithToken`, and the integration runs either way. A failed authorization stores nothing (ADR-0028 decision 2.3). The primitive doesn't change.
3. **Verified Permissions' 120 s** is a `ttlSeconds` on the guarded step, set by the template that uses it ([#430](https://github.com/alanbickel/wind-tunnel/issues/430)), not API Gateway's default.
4. **An authorizer call that's checked by the caller can't have a cache.** It calls nothing, so there's nothing to skip. A cache on one is a run issue.

### 5. Run checks

A step with the authorizer role is a run issue unless:

1. it's a call (a step in its parent's `calls`, not a root or an async root);
2. it's its parent's first call, so it runs before the work it authorizes;
3. its target's type declares `authorizer`, and the step names that declaration's action;
4. it has no cache, if its target's type is `checkedByCaller`.

A step that names a type's authorizer action without the authorizer role is a run issue too, under the existing check of a step's target. Each issue says what's wrong and points to the step, as the cache checks do.

### 6. What this ADR leaves out

- **Denies,** and so caching a deny, and the 401/403 split. Every authorization that runs succeeds unless its call fails.
- **The authorizer's context,** the map a Lambda authorizer can return for the integration. Steering a request by its caller's attributes is a general feature for its own issue. A cache hit stands for the authorizer call's cached result, not just its success, so that feature can't make a hit and a miss behave differently.
- **Entries shared by two methods behind one authorizer** (ADR-0028 decision 1.4). Each guarded call has its own, so two methods have two caches where AWS has one.
- **IAM authorizers,** and an authorizer's own latency for a token check.

## Consequences

- **The integration's ordering needs no engine change.** Calls already run in order and a failure stops the visit. The engine gains two small things: answering a `checkedByCaller` call at once, and wrapping an authorizer call's failure.
- **An authorizer is visible in the workflow tree,** and so is everything under it: the authorizer Lambda's call to Verified Permissions is an ordinary call of its step. Modeling the authorizer as the API's configuration couldn't say that; modeling it as an edge couldn't put it before the integration.
- **A user has to place the authorizer first.** Nothing in the API's type says it needs one, so the run checks catch only a misplaced one, not a missing one.
- **A Cognito authorizer is a step that reaches nothing.** It shows the dependency on the pool in the tree, but adds no load or latency, which is what AWS does. Its action exists only for authorizer steps, which the run checks keep honest.
- **`Failure` gets a nested cause.** Reports that read a failure's cause have to name both levels, and the reconciliation tests check that each failed request is still counted once.
- **API Gateway declaring `caches` lets an API guard any of its calls,** not just its authorizer's. That looks like a REST API's stage cache, but isn't one (that cache keys on the request and is a paid, sized cluster). A fidelity entry says so.
- **A new field on `Step`.** It joins `async`, `settings`, and `cache` in the fields the step-rebuilding commands must name.
- **Follow-up work:** the model and its run checks, the engine and its tests, and the report and docs, filed as sub-issues of [#429](https://github.com/alanbickel/wind-tunnel/issues/429). Placing an authorizer on the canvas is the UI's own issue.
