# ADR-0028: Answer a cached call from a TTL cache calibrated to the hit ratio you set

- **Status:** Accepted; amended 2026-12-15
- **Date:** 2026-12-14

## Context

Some AWS components answer part of their traffic from a cache, and skip the work a miss would do:

- **API Gateway's Lambda authorizer** caches each caller's authorization result. A hit skips the authorizer's Lambda invocation and whatever that Lambda calls, such as Verified Permissions' `IsAuthorizedWithToken`. The integration still runs. The TTL is 300 s by default, up to 3,600 s, and 0 turns the cache off. The authorizer that Verified Permissions sets up uses 120 s ([#429](https://github.com/alanbickel/wind-tunnel/issues/429)).
- **CloudFront** (later in AUTH) answers from its edge cache, and skips the call to the origin.
- **ElastiCache** (later in AUTH) is used cache-aside: the application reads the cache, and only on a miss calls the database and writes the result back. ElastiCache itself never calls the database.

The AUTH milestone decided that these share one engine primitive, and that the hit share is either a ratio you set or worked out from the workload. This ADR decides which, what a hit skips, and how a run reports hits and misses.

What's in place:

- **A workflow is a call tree.** A `Step` names a component and an action, and its `calls` are child steps, made one at a time after the component's own work ([simulation.ts](../../src/domain/engine/simulation.ts) `continueVisit`). Nothing today lets a call be skipped and still succeed: a rejection skips work, but fails.
- **Requests are anonymous.** A workload is a rate over time and a mix of workflows, and arrivals are Poisson. A request has no caller, user, or key.
- **Components return effects and never schedule events or read a clock** ([ADR-0006](0006-components-return-effects-to-the-engine.md)). Each component draws from its own seeded random stream, so the same seed gives the same run.
- **Metrics observe the engine's events** ([ADR-0007](0007-metrics-observe-the-engine.md)), and a run's totals must reconcile: a component's arrivals are its completed, failed, rejected, and unfinished requests.
- **What AWS defines and what it doesn't.** A cache's TTL is a setting with a documented default for the authorizer (300 s) and for CloudFront. ElastiCache has none: the application sets one per key. A hit ratio is never a setting in AWS. It's an outcome of the traffic: how many distinct keys there are, and how often each comes back within the TTL. It has no default anyone could cite.

The forces pull two ways. A hit ratio worked out from the TTL and the traffic explains why the share is what it is: a cold cache misses at the start, a longer TTL or fewer callers hit more, and a spike in traffic raises the share. That's the kind of explanation Wind Tunnel exists to give. But a user knows their hit ratio from CloudWatch, not how many distinct callers or keys they have, so the setting they can fill in is the ratio.

## Decision

### 1. A cache guards one call

1. **A call can be cached.** A step that is a call (a child step) may name a cache that guards it. A hit answers the call as a success at once, and skips its component's work and everything under it. A miss makes the call as usual. The caller's own work, and its other calls, happen either way.

   > **Changed by the [addendum of 2026-12-15](#addendum-2026-12-15).**

2. **A cache belongs to a component, and the component's type opts in.** A definition may declare that its components hold caches, with the defaults for a guarded call's cache settings (decision 3). The guarding cache is named by its owner's component id. The owner is usually the caller: API Gateway guards its call to the authorizer, and CloudFront guards its call to the origin. It can be another component: for cache-aside, ElastiCache guards the application's call to the database, and the application's call to ElastiCache is an ordinary call that loads its nodes on every lookup.
3. **A cache owner must be a component whose type declares caches.** A step that names any other component as its cache is a run issue, as a request setting that doesn't fit is ([ADR-0024](0024-carry-request-settings-on-the-step.md)). Removing the owner, or changing the guarded step's component, drops the guard, as changing a step's component drops its settings.
4. **Each guarded call has its own entries.** Two calls guarded by the same owner don't share keys, so one ElastiCache cluster can hold several kinds of item with different TTLs. Sharing entries between calls (two API methods behind one authorizer) is left to the issue that needs it.
5. **An engine-made call can use the same guard.** If [#429](https://github.com/alanbickel/wind-tunnel/issues/429) models the authorizer as part of API Gateway's configuration rather than as a step, the call the engine makes to it is guarded the same way. That ADR decides how the authorizer is modeled. This one only decides what a guard does.

### 2. Hits come from a TTL cache calibrated to the ratio you set

1. **A guarded call's cache has two settings:** `ttlSeconds`, and `hitRatio`, the share of lookups you expect to hit in steady state, from 0 to below 1.
2. **The engine works out a key count from them, before the run.** It takes the call's planned rate, λ, as the workload's mean rate times its workflow's share of the mix. The key count is N = λ × TTL × (1 − hitRatio) / hitRatio, rounded, and at least 1. In steady state, with each lookup's key chosen uniformly from N, each key misses once and then hits for a TTL, so the hit share is λ·TTL/N / (1 + λ·TTL/N), which is the ratio set. For example, λ = 10/s, TTL 300 s, and ratio 0.9 give N = 10 × 300 × 0.1 / 0.9 ≈ 333 keys. At λ = 0.5/s the same settings give N = 16.7, rounded to 17.
3. **Then it runs a real TTL cache.** Each lookup picks a key from the cache's own seeded stream (`cache:<step id>`). It's a hit if the key holds an entry that hasn't expired. An entry is stored when a missed call succeeds, and expires its TTL after that. "Succeeds" means the call as its caller sees it: the guarded component's work and everything under it, after any retries. If the authorizer's Lambda runs but its Verified Permissions call fails and the Lambda fails with it, the call failed and nothing is stored. A call that fails stores nothing, so the next lookup for the key misses too. Concurrent misses for one key each make the call: nothing coalesces them. The cache starts empty.

   > **Changed by the [addendum of 2026-12-15](#addendum-2026-12-15).**

4. **So the ratio you set is a calibration, not a coin flip.** A run's hit share differs from it where the traffic does:
   - A cold cache misses at the start, and a run shorter than the TTL never reaches the ratio set.
   - A burst raises the share, and a quiet period lowers it.
   - Requests that fail before reaching the call lower its rate, and so its share.
   - A slow call lowers the share. An entry is stored only when the call finishes, and nothing coalesces concurrent misses, so lookups for a key that arrive while its call is in flight miss too. Per cycle, a key then misses 1 + (λ/N) × duration times instead of once, where duration is how long the call takes, retries included. It's negligible for a fast authorizer, and matters for a slow origin or database call.
   - A ratio the rate and TTL can't reach (one key, and still below it) is capped there.

   The run reports the share it got next to the one set (decision 4), with the reason where they differ.
5. **A cache does no lookups when either setting is 0, and every call is made.** The two zeros mean different things, and the run reports them differently:
   - **A TTL of 0 disables the cache,** as it does in AWS. That's a setting AWS has, so the result is what AWS would do, and the run reports the cache as disabled.
   - **A hit ratio of 0 means the application's hit share isn't set yet.** The cache is on in AWS, but the model doesn't know how often it hits, so it shows the worst case. The run reports that no hit ratio is set, so every call was made, and points to the setting.

### 3. TTLs default to AWS's; hit ratios default to 0

1. **`ttlSeconds` defaults to the owner type's AWS default,** where AWS defines one: 300 s for API Gateway's Lambda authorizer, and CloudFront's default TTL. ElastiCache's default is the implementing issue's choice, marked as an Assumption, since its TTL is the application's.
2. **`hitRatio` defaults to 0, for every type.** A hit ratio has no AWS default, and a guessed one would put a made-up number into every run. So a new cache makes every call until you set a ratio, and a run with the defaults shows the worst case. The settings panel says the TTL has no effect until a ratio is set. The run says every call was made because no ratio is set, not because the cache is disabled (decision 2.5), so the result isn't mistaken for what AWS would do.
3. **The settings are stored only where they differ from the defaults,** on the guarded step, as request settings are (ADR-0024).

### 4. A run reports each cache's lookups, and hits plus misses add up to them

1. **The engine emits a lookup event** for each lookup, with the guarded step, its owner, and whether it hit. A cache with either setting at 0 emits none.
2. **Each guarded call's cache reports, per tick and for the run:** lookups, hits, and misses, with hits + misses = lookups. It also reports its settings, the key count it worked out, the hit share it got, and its state: caching, disabled (TTL 0), or no hit ratio set (decision 2.5).
3. **For a cache that is looking up, misses are the calls made.** A cache that's off (decision 2.5) has no lookups and no misses, and every call is made. A lookup happens once per call, before its first attempt, so the guarded component's arrivals from that call are its misses plus their retries. The reconciliation tests check both sums, per tick and over the run.
4. **A hit isn't an arrival at the guarded component.** It never reaches it, so it isn't counted in its arrivals, and the component's own totals still reconcile. It's counted under the cache's owner.

### 5. What this ADR leaves out

- Keys that aren't uniform. Real traffic is skewed toward a few hot keys, which raises the hit share for the same key count. Calibrating to a ratio absorbs that in steady state, but not in how fast a cold cache warms.
- A ratio set per workload, or a share that the run calibrates as it goes.
- Eviction by memory. An entry leaves only when its TTL expires. ElastiCache's eviction, and CloudFront's, wait for those types.
- What a hit costs. A hit is answered at once. A type for which a hit takes time models it in its own work.

## Consequences

- **One primitive serves all three planned caches,** because it guards a call rather than skipping a component. The authorizer keeps its integration call, and cache-aside fits even though ElastiCache never calls the database.
- **The ratio you can read from CloudWatch is the one you set,** and the TTL still matters: a cold start, a short run, and changes in load all move the share, and the run says why. This is more than a coin flip would show, at the cost of a run's share not matching the one set exactly. The report has to explain the difference, or it will look like a bug.
- **The calibration depends on the planned rate,** so changing the workload's profile or mix changes a cache's key count. That's honest (the same users calling more often do hit more), but it's another way an edit to the workload changes results that look unrelated to it.
- **Uniform keys, calibration at the mean planned rate, no coalescing of concurrent misses, and an empty cache at the start** are simplifications. The implementing PR records them as fidelity entries on the [engine page](../design/fidelity/engine-and-edges.md), with whether each is Documented, Observed, or an Assumption.
- **A new field on `Step`.** The guard belongs to the step itself, so it's one of the fields `withCalls`, `removeStep`, and `setStepSetting` must name when they rebuild a step (CONTRIBUTING's Gotchas). Saved projects need no migration: the field is optional.
- **A hit ratio of 0 by default** means the auth-path template ([#430](https://github.com/alanbickel/wind-tunnel/issues/430)) sets its own ratio to show the cache as the fix. A project without one shows every call made, which is the worst case, never an optimistic one, and says the ratio isn't set rather than that the cache is disabled.
- **Follow-up work:** the primitive in the engine, its metrics, and its tests come next, used first by the authorizer cache ([#429](https://github.com/alanbickel/wind-tunnel/issues/429)). The UI shows a cache's settings and its results where the run's results design puts them.

## Addendum, 2026-12-15

**Context.** [ADR-0029](0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md) lets an authorizer answer a call with a deny: the call succeeds, with "no" for an answer. In AWS, API Gateway caches the policy a Lambda authorizer returns, deny or allow, so a cached deny denies again. Under decisions 1.1 and 2.3, an entry is only an expiry time, and a hit always answers as a success, so a hit can't repeat a deny.

**Decision.**

- **An entry holds the call's answer.** When a missed call succeeds, the entry stores its answer as well as its expiry: for an authorizer step, allowed or denied ([ADR-0029](0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md) decision 2.1). A call that fails still stores nothing.
- **A hit answers with the stored answer,** at once, and skips the component's work and everything under it, as before. For a call whose only answer is success, which is every call but an authorizer step, that's the same as decision 1.1.

**Consequences.**

- A cached deny denies again until its entry expires, as in AWS.
- Nothing produces a deny yet, so no run's result changes. The engine work is [#447](https://github.com/alanbickel/wind-tunnel/issues/447)'s.
