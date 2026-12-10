# ADR-0027: Share account-level limits across an account group, with reserved concurrency carved out of them

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

Every component has its own limits today. A project's two Lambda functions get 1,000 concurrency each, its two APIs 10,000 requests a second each, and its two Cognito user pools 120 sign-ins a second each. In AWS these limits belong to the account and Region, and every component of the type in it takes from one pool. So the model is Optimistic for any project with more than one component of these types (fidelity LMB-1, since closed, [APIGW-1](../design/fidelity/api-gateway/api-gateway-fidelity.md#apigw-1-stage-method-and-usage-plan-throttles-arent-modeled), [COG-1](../design/fidelity/cognito/cognito-fidelity.md#cog-1-the-sign-in-quota-is-per-user-pool-not-shared-by-the-account)). Template B's two functions are an example.

The limits in question:

| Type | Limit, as the model has it | AWS's scope |
|---|---|---|
| Lambda | `concurrency` (1,000), and `requestRate`, 10 × concurrency ([LMB-10](../design/fidelity/lambda/lambda-fidelity.md#lmb-10-lambdas-request-rate-holds-one-second-of-invocations-and-is-checked-after-concurrency)) | Per account and Region. A function's reserved concurrency sets aside part of it for that function alone and caps it there, and the request rate applies at both levels. At least 100 always stay unreserved. |
| API Gateway | `ratePerSec` (10,000) and `burst` (5,000) | Per account and Region, across all of its APIs. |
| Cognito | `userAuthenticationPerSec` (120) | Per account and Region, across all of its user pools. |
| Verified Permissions | its authorization quotas | Per policy store, so per component already. |

[ADR-0026](0026-keep-visual-groups-in-the-layout.md) decided where an account and Region group lives and how it's drawn. It lists its components and lives under the domain `Project`'s architecture, where the engine reads it, and editing it makes a run out of date. A component is in at most one. That ADR left open what an account group does in a run. This one decides it.

What's in place:

- **A component's behavior owns its limits.** A definition builds a fresh `ComponentBehavior` for each component in each run, and the engine never reaches inside it. The behavior returns effects ([ADR-0006](0006-components-return-effects-to-the-engine.md)) and reports its limits as live views (`LimitGauge`), which the engine reads after every call into it ([ADR-0014](0014-components-report-their-limits.md)). A pool that several components take from needs one owner, which no component is.
- **Reasons belong to the component that rejects.** A limit is one possible source of a reason, and the findings explain a rejection by the limit that declares its reason ([ADR-0015](0015-findings-come-from-registered-detectors.md), [ADR-0016](0016-component-types-list-every-rejection-reason.md)).
- **A step's request settings** are stored only where they differ from the type's defaults, and are parsed once per run ([ADR-0024](0024-carry-request-settings-on-the-step.md)). Quotas can follow the same pattern.
- **M8 may break projects saved before a change** (Roadmap, decided 2026-11-18). The document is at schema version 2, and migrations run on load ([ADR-0004](0004-persist-projects-in-indexeddb.md)).

## Decision

### 1. Every component is in one account: its group's, or the implicit one

1. **A component in an account group takes the account-level limits of its type from that group.** Components of one type in one group share each of those limits. Components in different groups don't.
2. **Components in no account group share one implicit account.** It has AWS's default quotas, and they can't be changed: to change a quota, put the components in an account group. So a blank project and its first few components behave as one AWS account would, by default.
3. **The implicit account's fixed quotas are a deliberate gap.** Its quotas have no home in the model, and a user who wants to raise one has to make a group first. The first implementing PR records this as a fidelity entry on the [engine page](../design/fidelity/engine-and-edges.md), so the gap has a known way in. Its "To close" is editable quotas for the implicit account.
4. **Templates A and B will put all their components in one named account group once the UI can show account groups** ([#368](https://github.com/alanbickel/wind-tunnel/issues/368)), so the quotas they run with are visible and editable. Until then they stay ungrouped. The implicit account has the same defaults, so no result changes.

### 2. A type declares which of its limits are the account's

1. **A definition may declare account limits:** an optional `accountLimits` on `ComponentDefinition`, with two parts:
   - **A quota schema:** a strict Zod object whose every field has a default, as a step's request settings do (ADR-0024). Lambda's is `{ concurrency: 1000 }`. API Gateway's is `{ ratePerSec: 10000, burst: 5000 }`, and Cognito's is `{ userAuthenticationPerSec: 120 }`.
   - **A builder for the shared state:** it takes the parsed quotas and the configs of the account's components of that type, and returns the state they share, plus the limit views that report it.
2. **A limit is per component unless its type declares it the account's.** A type with no `accountLimits` is unaffected by account groups. Verified Permissions declares none, because its quotas are per policy store. DynamoDB, RDS, SQS, S3, and Neptune declare none either, because none of their modeled limits is per account.
3. **Each of these limits leaves the component's config.** Lambda loses `concurrency`, API Gateway loses `ratePerSec` and `burst`, and Cognito loses `userAuthenticationPerSec`. A setting can't hold two meanings at different times, so none of them stays as a per-component value. Lambda gains an optional `reservedConcurrency` instead (decision 5).

### 3. The engine builds the shared state once per account and type, and hands it to each member

1. **For each account, and each type with members in it that declares account limits,** the engine builds that type's shared state once, when it builds the run. It does this before it builds the members, in the project's order: account groups first, then the implicit account, with types in the order their first member appears. The engine doesn't look inside the state. It passes it to each member's `build` through `BuildContext`, as it passes the run's randomness today.
2. **The members' behaviors take from the shared state, and still only return effects.** A Lambda function's behavior acquires a slot from the account's pool and releases it when it finishes, as it does from its own semaphore today. Nothing schedules events, and nothing reads a clock (ADR-0006). The engine calls behaviors one at a time in event order, so a shared pool needs no locking, and the same seed gives the same run.
3. **The contract checks sharing.** `checkComponentContract` builds a type's shared state for a test account with two members. It checks that each limit's reason is used only while that limit is full, wherever the limit lives (ADR-0016). It also checks that what one member takes, the other can't.

### 4. Quotas are set on the account group, stored only where they differ

1. **An account group holds quotas by type:** `quotas: { [type]: { ...fields that differ from the type's defaults } }`. It stores only what it sets, as a step's settings do. The quotas apply to the group's components of that type.
2. **Quotas are part of the architecture, which must always be valid** ([ADR-0019](0019-edit-projects-with-commands-and-save-each-change.md) decision 2). A quota that fails its type's schema, or quotas for a type that declares no account limits, can't be saved. The command that removes a group's last component of a type also drops that type's quotas, as changing a step's component drops its settings. A group therefore holds quotas only for types it has members of.
3. **The implicit account has no quotas stored.** It always uses the defaults (decision 1.2).

### 5. Reserved concurrency carves part of the account's concurrency out for one function

1. **A Lambda function may set `reservedConcurrency`,** a whole number of 0 or more. A function without it is unreserved. As in AWS, 0 throttles every invocation of the function, which takes over what `concurrency: 0` does today.
2. **Each level holds its own concurrency and its own request rate.** A reserved function has `reservedConcurrency` slots and a request rate of 10 × that, for itself alone. The account's unreserved functions share what's left: the account's `concurrency` minus the sum of the reservations, with a request rate of 10 × that. So the rate follows concurrency to whichever level holds it, as LMB-1's "To close" says. A reserved function's invocations don't also take from the account's rate. AWS doesn't say whether they do, so this split is an Assumption. The PR that adds reserved concurrency ([#370](https://github.com/alanbickel/wind-tunnel/issues/370)) records it in LMB-10, with the skews in the Consequences, because the fidelity catalog describes the model as it is.
3. **At least 100 stay unreserved, as AWS requires.** If the reservations in an account add up to more than its `concurrency` minus 100, that's a **run issue** on the account. It's saved and shown, and it stops a run, but it doesn't stop a save, so you can edit the quota and the reservations in either order. In AWS, setting the reservation that breaks the rule is refused. An account whose `concurrency` is below 100 can have no reservations. The run issues gain a third group, by account, beside workflows and workloads.

### 6. A shared limit is reported by its account, and a refusal is counted by the component that refused

1. **A shared limit is reported once, by its account, not by each member.** Each snapshot gains `accounts`, keyed by account id, with the account's limits, each tagged with its type. The implicit account has a fixed id that no group can have. The engine reads an account's limits after every call into any of its members, so peaks stay exact (ADR-0014). A member doesn't report a limit it takes from the account. A reserved function reports its own `concurrency` and `requestRate`.
2. **A refusal is counted at the component that refused, with its own reason, as today.** The component's `rejected` count and its reasons don't change shape, so the run's totals still add up. A reason doesn't say which limit refused: Lambda's concurrency and request rate both refuse with `throttled`, at the account and at a reserved function. So each limit counts the refusals it made (`refused`), concurrency limits included, which today don't count them. A refusal is counted by exactly one limit, because no limit is spent on a request another refuses (LMB-10). The reconciliation tests check this per reason, in each account: the `refused` of every limit that declares the reason, the account's and its members' own, adds up to the members' refusals with that reason. It's equal where limits are the reason's only source, and at most that where the type gives the reason for something else too.
3. **A finding at an account limit names the account and the members that took from it.** It names the group by its name, or "the default account" for the implicit one. It names each member with its share in the window, from the members' own metrics: requests started, and for Lambda, peak in progress. The limit is still one source of the reason, and the reason is still the component's (ADR-0016). The findings' limit reference becomes "a limit of a component, or of an account and type", and the detectors read either.
4. **A gauge for a shared limit** shows the account's use against the account's limit. Where the UI draws it (on the group, on its members, or both) is the UI design's to decide ([#367](https://github.com/alanbickel/wind-tunnel/issues/367)).

### 7. Saved projects lose the moved settings

A schema migration drops `concurrency` from Lambda configs, and `ratePerSec`, `burst`, and `userAuthenticationPerSec` from API Gateway and Cognito configs. Each implementing PR adds the migration for the fields it moves. A saved project opens in the implicit account at AWS's defaults, with nothing left behind in its configs that no longer means anything. A value someone had changed, such as a function's `concurrency: 50`, is lost. It has no exact equivalent: a reservation of 50 would also hold 50 back from the rest of the account.

### 8. Later groups

VPC and Availability Zone groups ("Later in M8") are further kinds under the architecture, each with its own list, as ADR-0026 decision 4 has it. Nothing here assumes the account is the only kind that changes a run. `accountLimits` is about account-level quotas only. A later kind that changes behavior in another way (a VPC's cold-start cost, a zone's outage) decides its own mechanism.

## Consequences

- **The model is accurate by default.** Template B's two functions share 1,000, as they would in AWS. Their concurrency peaks today are 101 and 15 (`npm run simulate -- --template template-b`), 116 together, and their busiest seconds are 2,077 and 334 invocations, at most 2,411 together against a shared 10,000 a second. So its results shouldn't change. Part 3 confirms it before and after, for both the concurrency and the rate peaks.
- **The engine stays generic.** It builds an opaque shared state for each type that declares one, and passes it on. It knows no type by name (Open/Closed). A new type with an account-level quota declares `accountLimits`, and nothing else changes.
- **ADR-0006's rule holds, with a wider owner.** A behavior's state is no longer all its own: a member can find the pool empty because of another member's work. That is the point, but a behavior's unit tests now need a shared state, and the contract needs the two-member check (decision 3.3).
- **The metrics, the findings, and the run panel gain a second limit owner.** `limitPeaks`, `LimitRef`, the detectors, and both displays handle a limit of an account as well as of a component. That is the bulk of part 3's work.
- **Finding text changes.** "fn-api's concurrency" becomes "the default account's Lambda concurrency". Docs that quote finding text change with it.
- **Setting a quota takes a group.** A user who wants 3,000 concurrency in a blank project makes an account group first. The UI design (#367) can make that one step, but the extra step is real, and it's the gap recorded in decision 1.3.
- **The over-reservation check is a run issue, not an architecture check.** You can lower the quota below the reservations and save. The project then won't run until you fix one or the other. That's less strict than AWS, where the API refuses the reservation, but it doesn't force you to edit in a particular order.
- **The partitioned request rate is an assumption, and it skews both ways.** If AWS counts every function's requests against the account's whole rate (10 × `concurrency`) as well, the model is Optimistic for reserved functions: a busy account could throttle one by rate, and the model wouldn't show it. It's also Pessimistic for unreserved functions: they share only 10 × the unreserved concurrency, so the model throttles them by rate sooner than AWS would while the reserved functions are quiet. #370 records this in LMB-10.
- **Saved projects lose changed values** of the moved settings (decision 7). This is allowed in M8, and there are no outside users.
- **The work splits as #362 has it,** except for part 3, which this ADR makes large: the shared state, the metrics' account owner, and the findings, as well as reserved concurrency and its run issue. Part 3 is split in two. The first part is Lambda's shared account concurrency, with the engine, metrics, and findings it needs. The second is reserved concurrency and its run issue.

## Addendum 2026-12-04

Fidelity entry LMB-1, which the Context links, has been retitled "Reserved concurrency isn't modeled", now that the account's concurrency is shared and only reserved concurrency is left. The link's anchor was updated to follow it. The Context's first paragraph describes the model before this ADR's work, as it did when written.

## Addendum 2026-12-07

[#370](https://github.com/alanbickel/wind-tunnel/issues/370) added reserved concurrency, which closed LMB-1, so its entry is deleted, and the Context names it without a link. Decision 5 is built as written. The partitioned request rate is recorded as an Assumption in LMB-10, with the skews in the Consequences. An account's limit gauge reports the unreserved level: its `concurrency` is the account's less the reservations.

## Addendum 2026-12-10

[#407](https://github.com/alanbickel/wind-tunnel/issues/407) made API Gateway's request rate and burst the account's, so fidelity entry APIGW-1, which the Context links, has been retitled "Stage, method, and usage-plan throttles aren't modeled": the gap that's left. The link's anchor was updated to follow it. The shared rate-limited-service helper now declares account limits, which Cognito's quota (COG-1) will use too.
