# The Domain Model

A short introduction to the entities that describe a project, and the rules that keep them consistent. For maintainers new to the code. The full design is in [MVP design §3](../design/mvp-design.md#3-domain-model); this page explains the shape and the reasoning.

Code: [`src/domain/model/`](../../src/domain/model/).

## The entities

A **project** holds three things: an **architecture** (what exists), **workflows** (what one request does), and **workloads** (how many requests arrive, and when).

```mermaid
flowchart LR
    subgraph P[Project]
        direction LR
        subgraph A[Architecture]
            C[Components]
            E[Edges]
            AG[Account groups<br/>+ quotas by type]
        end
        WF[Workflows<br/>call trees of Steps]
        WL[Workloads<br/>mix + rate profile]
    end
    WF -->|steps target| C
    WF -.->|each call follows| E
    WL -->|mix weights| WF
    AG -->|list| C
```

The entities are plain readonly data with no methods, defined in [`project.ts`](../../src/domain/model/project.ts). Behavior lives elsewhere: in the behavior primitives, component definitions, and the engine. Layout positions and timestamps are not part of the domain; they stay in the stored project document ([ADR-0004](../adr/0004-persist-projects-in-indexeddb.md)).

An **account group** is an AWS account and Region: it lists components, and holds the quotas of the account-level limits they share, by type, storing only those that differ from the type's defaults. A component is in at most one; components in none are in the **implicit account**, which nothing stores and which has the defaults ([ADR-0027](../adr/0027-share-account-level-limits-across-an-account-group.md)). Account groups are in the architecture because they change a run; visual groups, which are only a picture, are in the record's layout ([ADR-0026](../adr/0026-keep-visual-groups-in-the-layout.md)). The engine builds one state per account and per type that declares account limits, before it builds the members, and hands each member its account's state in `build`'s context.

## Workflows are call trees laid over the architecture

The key idea: the architecture is a map of **who can call whom**, and a workflow is **one route through that map**. Each step targets a component, and its nested `calls` are made while that step is still running and holding its resources.

Template B's "Create order", with the workflow's calls drawn over the architecture's edges:

```mermaid
flowchart LR
    api[api] ==>|invoke| fnapi[fn-api]
    fnapi -.-> read[(orders-read)]
    fnapi ==>|enqueue| q[[orders-queue]]
    q ==>|"async: invoke (later)"| w[fn-writer]
    w ==>|write| db[(orders-db)]
```

Thick arrows are this workflow's calls; the dotted one is an edge this workflow doesn't use ("Get order" does). Every thick arrow must sit on an edge, because the edge supplies the call's latency, timeout, and retry policy. The `async` step is different from a nested call: the user's request completes once the message is enqueued, and the queue calls `fn-writer` later.

Each step has an `id`, unique among all the project's steps. It's how the screen selects a step and how an edit names one, since a step's path in the tree shifts when a sibling moves or is removed. It's identity, not content: the engine and metrics never read it, and it's never shown; a step is named by its component and action ([ADR-0020](../adr/0020-give-workflow-steps-stable-ids.md)). A step may also carry **request settings** (`settings`): what it tells the component it calls about this request, for its action, such as a read's item size. It stores only the values it sets, and a step that sets none has no `settings`; the component's type declares what each action takes, and the defaults the rest follow ([ADR-0024](../adr/0024-carry-request-settings-on-the-step.md), [Component definitions](component-definitions.md#request-settings)).

A step that is a call (a child step, not a root or async work) may carry a **cache** (`Step.cache`): the cache that guards it, which makes it a *guarded call*. A hit answers the call at once and skips its component and everything under it; the caller's own work and its other calls happen either way. `cache.ownerId` names the component that owns it, usually the caller, whose type must declare `caches`. Its `ttlSeconds` and `hitRatio` are stored only where they differ from the defaults ([ADR-0028](../adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md), [Component definitions](component-definitions.md#caches)). A guard belongs to the call it guards: removing the owner drops it from every step it guards (`removeComponent`), and changing the step's component or action drops it with the step's settings and calls (`changeStep`). It's one of the fields a command that rebuilds a step must name ([CONTRIBUTING's Gotchas](../../CONTRIBUTING.md#gotchas)).

[`step-tree.ts`](../../src/domain/model/step-tree.ts) walks a project's steps (`stepsOf`, each with its path) or one workflow's (`stepsOfWorkflow`), and rebuilds a tree (`mapSteps`); use them rather than writing the recursion again.

## Validation: who checks what

A project's checks come in two groups ([ADR-0019](../adr/0019-edit-projects-with-commands-and-save-each-change.md), decision 2):

- **Architecture checks** cover the components, their settings and names, the edges, and the account groups with their quotas. A project that fails one can't be saved or opened, so nothing invalid in the architecture is ever stored.
- **Run checks** cover the workflows' steps and the workloads' mixes and profiles. A project that fails one saves and opens; only a run of the workloads it affects is refused. An edit can make one: removing a component that a step calls, for example. Their problems are **run issues**.

Projects are stored as JSON documents ([ADR-0004](../adr/0004-persist-projects-in-indexeddb.md)). [`loadProject`](../../src/adapters/persistence/load-project.ts) turns one into a `ProjectRecord` (the domain `Project` plus timestamps, `source`, and `layout`; [ADR-0008](../adr/0008-ports-exchange-project-records.md)), checking the shape first, then the architecture:

| Stage | Where | Checks |
|---|---|---|
| 1. Shape | [`projectDocumentV4Schema`](../../src/adapters/persistence/project-document-v4.ts) in `adapters/` | The schema version is one this build reads (2 to 4, migrating each to the next: version 1, whose steps had no IDs, was dropped; [ADR-0020](../adr/0020-give-workflow-steps-stable-ids.md)); fields exist and have the right types; numbers are in range (e.g. timeouts are positive); no unknown keys. An edge's settings use [`edgeSettingsSchema`](../../src/domain/model/edge-settings.ts) from `domain/model/` |
| 2. Architecture | [`validateArchitecture`](../../src/domain/model/validate-architecture.ts) in `domain/` | Unique IDs, step IDs included, and edges, and each edge's settings in range, and account groups' members ([`validateAccountGroups`](../../src/domain/model/validate-account-groups.ts)), listed below |
| 3. Component types | [`validateComponents`](../../src/domain/components/validate-components.ts) in `domain/` | Known types, valid configs, names unique among a type's components; account groups' quotas ([`validateAccountQuotas`](../../src/domain/components/validate-account-quotas.ts)) |

```mermaid
flowchart LR
    J["JSON<br/>(IndexedDB, template, import)"] --> V{schemaVersion<br/>known?}
    V -->|no| X[Refused]
    V -->|yes| S[1. Schema]
    S -->|issues| I[Issues with paths]
    S --> M["toProjectRecord()<br/>layout, timestamps, source<br/>stay outside the Project"]
    M --> A["2, 3. findArchitectureIssues"]
    A -->|issues| I
    A --> OK[Record ready to use]
    OK -.->|"before a run"| R["findRunIssues"]
```

Stages 2 and 3 together are [`findArchitectureIssues`](../../src/domain/components/find-architecture-issues.ts), which `SaveProject` runs too. The run checks are [`findRunIssues`](../../src/domain/components/find-run-issues.ts), which assumes the architecture passed. It gives each workflow's issues and each workload's own; [`workloadRunChecks`](../../src/application/run-checks/workload-run-checks.ts) in `application/` puts them together per workload, and `RunSimulation` refuses a workload that has any.

The document's structure mirrors the domain's, so an issue's path, like `["architecture", "edges", 2, "to"]`, points at the same place whichever stage found it. The one difference is units: the document gives workload times in seconds (`durationSec`, `atSec`), which are easier to write by hand, and the domain keeps every time in milliseconds (`durationMs`, `atMs`). The [document mapper](../../src/adapters/persistence/project-document-mapper.ts) converts them in both directions (`toProjectRecord`, `toProjectDocument`), and `loadProject` renames those fields in issue paths (`toDocumentIssue`), so the user always sees a path into the document. Run issues keep their paths into the domain `Project`, which is what the screen edits. Objects in the schema are **strict**: an unknown key such as `latencyMS` is an error rather than being silently dropped, which catches typos in hand-written templates.

Architecture rules (`validateArchitecture`):

- IDs are unique within components, edges, account groups, workflows, and workloads, and step IDs across all the workflows' steps. Workflows, workloads, and steps aren't the architecture, but every reference to one is by ID, so the run checks and the editor need them unique.
- Edges connect two different, existing components, and there's at most one edge per direction between a pair.
- Each edge's latency, timeout, and retry policy pass [`edgeSettingsSchema`](../../src/domain/model/edge-settings.ts), the schema the document's edges build on. The document schema has checked them by the time a project opens, but an edited edge reaches `SaveProject` without it, so the save checks them here.
- Each account group lists at least one component, every component it lists exists, and no component is in two account groups ([ADR-0027](../adr/0027-share-account-level-limits-across-an-account-group.md)). Its quotas, checked against the registry, are only for types that declare account limits and that the group has a component of, and fit the type's quota schema. `loadProject` also refuses a visual group with an account group's ID, which only a hand-edited document could have.

Run rules (`findStepIssues` for steps, `findWorkloadIssues` for workloads):

- Every step targets an existing component, and every call (including `async` ones) follows an edge in the right direction.
- The target's type accepts the step's action, and only an `enqueue` step on a queue-like (`deliversAsync`) component has `async` work.
- The step's request settings fit what its type takes for its action (`invalid-request-settings`, one per problem, with a path into the step's `settings`). They aren't checked for a step whose component is gone or whose action isn't accepted, which already has its issue.
- A step's cache guards a call (`cache-on-uncalled-step` otherwise), its owner exists and its type declares caches (`cache-owner-without-caches`), and its settings fit the owner's type (`invalid-cache-settings`, one per problem, with a path into the step's `cache`).
- An authorizer step ([ADR-0029](../adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md)) is a call (`authorizer-not-a-call`), its caller's first (`authorizer-not-first`), names its type's authorizer action (`not-an-authorizer` otherwise, in place of `action-not-accepted`), and has no cache if its type is `checkedByCaller` (`cache-on-checked-authorizer`). A type's authorizer action is accepted only on an authorizer step.
- A workload's mix is non-empty, names existing workflows once each, and has positive weights.
- A workload's profile is non-empty, its times strictly increase, and its rates aren't negative.

Both groups return **every** problem with a path to it, rather than throwing on the first, so the UI can show them all. An architecture issue is a message; a run issue is a value ([`run-issue.ts`](../../src/domain/model/run-issue.ts)) with the IDs it's about, so `application/run-checks/` can word it with names rather than IDs. From [`validate-project.txt`](../../src/domain/traces/validate-project.txt):

```text
check         path                          message or kind
architecture  architecture.edges.2.to       Edge "fn->cache" refers to unknown component "cache".
run           workflows.0.root.calls.0      missing-edge
run           workloads.0.mix.0.workflowId  unknown-workflow
run           workloads.0.profile.1.atMs    profile-time-not-increasing
```

Rules that depend on a component's type (for example, "only queues accept `enqueue`", "this Lambda's config is valid", or "a read takes these request settings") ask the registry, so neither group changes when a new component type is added; see [Component definitions](component-definitions.md#type-specific-validation).

