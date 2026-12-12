# Glossary

The terms used throughout the code and docs, a line or two each, with the type that holds them. For how they work together, follow the links to the guides.

## What a project describes

See [The domain model](architecture/domain-model.md). The types are in [`project.ts`](../src/domain/model/project.ts).

| Term | Meaning | In code |
|---|---|---|
| **Project** | Everything a user models: one architecture, its workflows, and its workloads. | `Project` |
| **Architecture** | The graph of components and edges: who can call whom. | `Architecture` |
| **Component** | One cloud service instance in the model, such as a Lambda function or a DynamoDB table. Its `type` picks the definition that simulates it, and its `config` sets its capacity. It's shown by its `name`, which is unique among its type's components; its `id` is internal and never shown. | `Component` |
| **Edge** | A connection that calls travel along, from caller to callee. It sets a call's one-way latency, its timeout, and its retry policy. | `Edge`; a new one's settings are its caller type's `edgeDefaults` |
| **AWS SDK standard** | An edge's retry preset: it retries as an AWS SDK client does in standard mode, with a base delay by error kind, resolved against the edge's target's type when a run starts. Its other choice is a **custom** policy, with one base delay ([ADR-0025](adr/0025-give-each-failure-an-error-kind-and-retry-by-it.md)). | `RetryPreset`, `EdgeRetry`, `resolveRetry`, `sdkRetryDefaults` |
| **Group** | A labeled boundary on the canvas round some components, which it lists; the boundary is drawn to fit them. A *visual group* ("auth", "orders service") is a picture only, kept in the record's layout, and changes nothing in a run. An *account group* is in the architecture, and will change a run once the engine reads it ([ADR-0026](adr/0026-keep-visual-groups-in-the-layout.md)). | `Group`, `Layout.groups`; the commands in `group-edits.ts` |
| **Account group** | An AWS account and Region, called an *account* on screen: a group that lists components, the scope of the account-level limits they share, by type (Lambda's concurrency, API Gateway's request rate). A component is in at most one. It holds each type's **quotas**, storing only those that differ from the type's defaults, and only for types that declare account limits and that it has a component of ([ADR-0027](adr/0027-share-account-level-limits-across-an-account-group.md)). | `AccountGroup`, `Architecture.accountGroups`, `ComponentDefinition.accountLimits`; the commands in `account-group-edits.ts` and `account-quota-edits.ts`. In a run, Lambda's limits are shared; on screen, an account's inspector edits its quotas, a box shows the ones it shares, and the default account's inspector makes an account of it (`makeAccountOfDefault`) ([#365](https://github.com/alanbickel/wind-tunnel/issues/365), [#368](https://github.com/alanbickel/wind-tunnel/issues/368)) |
| **Implicit account** | The account of every component in no account group, called *the default account* on screen. Nothing stores it, and its quotas are always the types' defaults: to change one, put the components in an account group ([ADR-0027](adr/0027-share-account-level-limits-across-an-account-group.md) decision 1). | Components absent from every `AccountGroup.componentIds` |
| **Workflow** | What one request does, as a tree of steps laid over the architecture. Example: "Create order". | `Workflow` |
| **Step** | One node of a workflow: a call to a component with an action (`invoke`, `read`, `write`, `enqueue`, `sign-in`, `refresh`, `is-authorized`, `is-authorized-with-token`). Its nested `calls` are made while it holds its resources. Its `async` step runs later, when a queue hands the message on. Its `id`, unique in the project, is how it's selected and edited; it's never shown ([ADR-0020](adr/0020-give-workflow-steps-stable-ids.md)). | `Step` |
| **Request settings** | What a step tells the component it calls about this request, for its action: a DynamoDB read's item size, say. A type declares them per action, each with a default; a step stores only the ones it sets, and the component gets the full set, defaults filled in, with every arrival from the step. A change of the step's component or action drops them ([ADR-0024](adr/0024-carry-request-settings-on-the-step.md), [guide](architecture/component-definitions.md#request-settings)). | `Step.settings`, `ComponentDefinition.requestSettings`, `ArriveInput.settings` |
| **Async slot** | The place under an `enqueue` step for the work done when a consumer takes the message. It holds one step or none, and an empty slot is stored as no `async`. Remove on the async root empties it; changing the `enqueue` to anything else drops it with what's under it ([ADR-0021](adr/0021-edit-async-work-through-the-same-commands.md), [guide](architecture/workflow-editor.md#async-work)). | `Step.async`, `OutlineStep.asyncSlot`, `addAsyncWork` |
| **Workload** | Which workflows run, in what mix, at what rate over time, for how long, and from which seed. Example: 80% browse and 20% checkout, ramping from 100 to 5,000 requests per second. | `Workload` |
| **Mix, share** | A workload's *mix* is the workflows it runs, each with a weight. A workflow's *share* is its weight divided by the total, shown to a tenth of a percent and shared out so the shares add to exactly 100.0%. | `Workload.mix`, `weight`, `mixShares` ([guide](architecture/workload-editor.md#a-workload-three-ways)) |
| **Profile, profile point** | A workload's *profile* is its target request rate over time: a list of *points*, each a time and a rate, with the rate a straight line between them, level before the first and after the last. | `Workload.profile` |
| **Template** | A bundled starter project that teaches one lesson. | [`src/adapters/templates/`](../src/adapters/templates/) |

## What happens in a run

See [How the simulation engine works](architecture/simulation-engine.md). The runtime records are in [`runtime-records.ts`](../src/domain/engine/runtime-records.ts).

| Term | Meaning | In code |
|---|---|---|
| **Run** | One execution of a workload against a project. The same project, workload, and seed always give the same results. | `simulate`, `RunSimulation` |
| **Request** | One user's run of a workflow, from arrival to an answer or an error. Arrivals follow the workload's rate. In component code, `request` names the token a component holds; the engine passes a visit. | `UserRequest` |
| **Call** | A caller asking a step's component to do its work, along an edge. It makes one or more attempts, as the edge's retry policy allows. The user's call to the root step has no edge. | `Call` |
| **Attempt** | One try at a call. It is answered, rejected, or times out. A failed attempt is retried after a backoff if attempts remain. | `Attempt` |
| **Visit** | An attempt's stay at its target component, from arrival to finish. Components hold it while the work waits or runs. | `Visit` |
| **Effect** | What a component tells the engine after the engine calls it: `started`, `queued`, `rejected`, or `dispatched`. Components never schedule anything themselves ([ADR-0006](adr/0006-components-return-effects-to-the-engine.md)). | `Effect` |
| **Event** | Two kinds, named apart. `ScheduledWork` is what the engine puts on its own queue; a `SimulationEvent` is what it reports to observers such as the metrics collector. A type ending in `Event` is always one the observer sees. | `ScheduledWork`, `SimulationEvent` |
| **Tick** | A moment, every `tickMs` (one simulated second by default), when the engine reports every component's state. Ticks don't go through the event queue. | `MetricsTickEvent`, `TickSampler` |

How the runtime nouns nest: a request makes a call to its workflow's root step, each call makes attempts, each attempt becomes a visit at its target, and the visit's step makes the nested calls.

```mermaid
flowchart LR
    R["Request<br/>one run of a workflow"] -->|"call to the root step"| C["Call<br/>caller → step's component"]
    C -->|"1 to maxAttempts"| A[Attempt]
    A -->|"arrives as"| V["Visit<br/>at the target"]
    V -->|"behavior returns"| E["Effects<br/>started, queued,<br/>rejected, dispatched"]
    V -->|"step's nested calls"| C
```

## How a component type plugs in

See [Component definitions](architecture/component-definitions.md).

| Term | Meaning | In code |
|---|---|---|
| **Definition** | Describes one component type, such as `lambda`: its config schema, the actions it accepts, and how to build its behavior. Adding a type means writing a definition and registering it; the engine doesn't change. | `ComponentDefinition` |
| **Registry** | The component types the engine can simulate, looked up by `type`. | `ComponentRegistry`, `createAwsComponentRegistry` |
| **Behavior** | One component's state during one run, built by its definition. The engine calls it as visits arrive and finish, and it returns effects. Built from the behavior primitives `RateLimit`, `ConcurrencyLimit`, `Queue`, and `ServiceTime`. | `ComponentBehavior` |

## Results and storage

See [How metrics work](architecture/metrics.md) and [The application layer and persistence](architecture/application-layer.md).

| Term | Meaning | In code |
|---|---|---|
| **Snapshot** | Metrics for one window of simulated time, closed at each tick: per component (counts, latencies, limits, gauges, counters) and per workflow (outcomes, latency). A run's totals use the same shape. | `MetricsSnapshot` |
| **Limit** | A cap a component enforces, which it declares so the metrics can report its use: a *concurrency* limit holds slots (RDS `connections`), and a *rate* limit is a token bucket (API Gateway `requestRate`). It's *exhausted* when every slot is held, or the bucket refuses a request for holding less than it costs ([ADR-0014](adr/0014-components-report-their-limits.md)). | `LimitGauge`, `LimitUse` |
| **Rejection reason** | Why a component rejected a request, e.g. `too-many-connections`; with the component's ID, it's a failure's *cause*. Each type lists every reason it may reject with, each with its *error kind*; a reason means something only within its type ([ADR-0016](adr/0016-component-types-list-every-rejection-reason.md)). `timeout` is the engine's, never a component's. | `rejectionReasons`, `RejectedEffect.reason`, `TIMEOUT_REASON` |
| **Error kind** | Whether a failure is worth retrying, named as the AWS SDKs name them: *throttling* and *transient* are retried as the edge's policy allows; *non-retryable* never is. A type gives each rejection reason a kind; a timeout, and a failure from further down as it passes through a component, are transient. The kind travels beside a failure's cause, not in it ([ADR-0025](adr/0025-give-each-failure-an-error-kind-and-retry-by-it.md)). | `ErrorKind`, `RETRYABLE`, `AttemptFailure` |
| **Refuses, makes work wait, holds** | What a limit does once it's exhausted, as its component declares. One that *refuses* rejects the next request with a reason (RDS `connections`: `too-many-connections`); every token bucket refuses. One that *makes work wait* queues it inside the component (RDS `queryWorkers`, SQS `consumerConcurrency`). Waiting work *holds* another of the component's limits if it keeps a slot of it while it waits: a query waiting for an RDS worker keeps its connection ([ADR-0015](adr/0015-findings-come-from-registered-detectors.md)). | `WhenFull`, `LimitUse.whenFull` |
| **Backlog** | Messages waiting in a queue for a consumer: work waiting for a limit that holds nothing while it waits (SQS `consumerConcurrency`). A message is *accepted* when the queue takes it, then *waiting* in the backlog, *being delivered* by a consumer, or *delivered*. A backlog still waiting when a finished run ends is a warning. | `ComponentMetrics.queueDepth`, `asyncSucceeded` |
| **Failed delivery** | A queue's delivery whose `async` work failed, such as fn-writer's call refused by orders-db. The message goes back to the backlog and is tried again, so no request fails. Counted per attempt, with its cause, as a failed request is ([ADR-0017](adr/0017-count-failed-async-deliveries-by-cause.md)), and noted at the component that refused it by the *failed-deliveries* finding. | `ComponentMetrics.asyncFailed`, `asyncFailures` |
| **Drawdown, flow** | A rate limit's use is its *drawdown*: tokens missing from a full bucket. Its *flow* is tokens taken per second against the refill rate; above the rate, the bucket drains. | `RateLimitUse.peak`, `takenPerSec` |
| **In progress / unfinished** | The remainders that make totals add up. A request is *in progress* when it started and hasn't been answered; work at a component is *unfinished* when it arrived and is still running or waiting. | `requestsInProgress`, `unfinishedWork` |
| **Run analysis** | What a run's snapshots add up to, computed once for both the browser and the CLI: totals, per-second counts, and findings. | [`application/run-analysis/`](../src/application/run-analysis/) |
| **Finding** | One thing a run did that the developer should know about: what, where, when, why, and what would fix it, in sentences whose numbers reconcile with the totals. A *failure* when requests failed, a *warning* when work finished later than the project's own timeout allows, a backlog outlasted the run, or a delivery failed in a finished run's last second, otherwise a *note* ([guide](architecture/finding-detectors.md)). | `Finding`, `Severity` |
| **Verdict** | What a run comes to, always given before the findings: *failing*, *degraded*, or *healthy* ("so far" until the run ends), its request counts, and, unless failing, the refusing limits that ran out and refused though no request failed (*no headroom*), then the limit closest to refusing work among the rest. | `Verdict`, `NoHeadroomEntry`, `RefusingLimits`, `Headroom` |
| **Detector** | A rule that reads a run and returns findings, such as *failed-requests*. Registered in a list, never branching on a component's type ([ADR-0015](adr/0015-findings-come-from-registered-detectors.md)). | `Detector`, `createDetectors`, `findRun` |
| **Statement, phrasebook** | What a finding or the verdict says, as a typed value: a kind and the numbers, components, and times its sentence quotes. A *phrasebook* words a statement in its *long* form, a whole sentence, or its *short* form, a clause that reads after "but"; each detector registers the phrases for its statements ([guide](architecture/finding-detectors.md#how-a-finding-is-worded)). | `Statement`, `Phrase`, `Phrasebook`, `createPhrasebook` |
| **Cause note** | A note that says why another finding happened, such as the full RDS query workers behind refused connections. It names what it explains (a component, and optionally one of its limits), and `findRun` shows it beneath every finding that matches ([guide](architecture/finding-detectors.md#how-a-cause-note-is-linked)). | `Finding.explains`, `Finding.causedBy`, `linkCauses` |
| **Out of date** | A run on screen whose copy of the project differs from the project now in what made its results: the architecture, the workflows, or the workload that ran. It still reads as it ran; changing the project back makes it *current* again ([ADR-0018](adr/0018-tie-a-run-to-the-model-it-ran.md)). | `RanModel`, `runIsCurrent`, `ProjectRun.outOfDate` |
| **Selection** | What the user has picked on a project screen, one thing or none: a component, an edge, a group, a workflow, a step, or a workload, so far. The project screen holds it; the diagram marks it and the inspector describes it. It isn't saved ([UX design §5](design/user-experience.md#5-selection-and-focus)). | `Selection`, `useSelection` |
| **Outline** | A workflow's steps, numbered, as the dock's Workflows tab shows them: `1  API Gateway · invoke`, `1.1  fn-orders · invoke`, `1.1.1  orders-db · read`. Each step is named by its component and action, never by its ID, and an `enqueue`'s async work is under it, numbered after its calls ([guide](architecture/workflow-editor.md)). | `WorkflowDetails.outline`, `OutlineStep`, `WorkflowOutline` |
| **Workflow path** | The components and edges a workflow uses: each component a step calls, and the edge each call follows, async work included. The diagram highlights it while the workflow, or one of its steps, is selected ([guide](architecture/workflow-editor.md#the-path-on-the-diagram)). | `selectionOnArchitecture`, `SelectionOnArchitecture.path`, `DiagramMarks` |
| **Field descriptor** | What a component type's setting means to a user: its label, unit, range, help in AWS terms, and how sure its default is (*Documented*, *Observed*, or an *Assumption*, as its profile's defaults table rates it). Registered per type, as the findings catalog is. | `ConfigFieldDescriptor`, `createFieldCatalog` |
| **Command** | One change a user makes to a project, as a plain function: it takes the record and returns the next one, doing the whole change, and is saved at once. Each is one undo step ([ADR-0019](adr/0019-edit-projects-with-commands-and-save-each-change.md)). | `setComponentSetting`, `renameComponent`, `resetComponentSetting` |
| **Architecture issue, run issue** | The two groups of a project's problems ([ADR-0019](adr/0019-edit-projects-with-commands-and-save-each-change.md)). An *architecture issue*, such as an edge to a missing component or two Lambdas with one name, stops a save and an open. A *run issue*, in a workflow's steps or a workload's mix or profile, such as a step that calls a removed component, saves and opens, and stops only a run of the workloads it affects: a workload's own, and those of the workflows in its mix. A workload with none *can run* ([guide](architecture/domain-model.md#validation-who-checks-what)). | `findArchitectureIssues`, `findRunIssues`, `RunIssue`, `WorkloadRunCheck` |
| **Draft** | What's typed into a field, held in the field until it passes the field's checks; only then does it become a command. A failing draft shows its message and never reaches the project; Escape puts back the saved value ([UX design §6](design/user-experience.md#6-editing-and-saving)). | `useDraft`, `DraftCheck` |
| **Record** | A domain project plus what the engine doesn't use: timestamps, `source`, and `layout`. Use cases and ports work with records ([ADR-0008](adr/0008-ports-exchange-project-records.md)). | `ProjectRecord` |
| **Document** | A project as stored or exported: versioned JSON with a `schemaVersion`, and times in seconds. Only the persistence adapter reads or writes documents; `loadProject` turns one into a record. | [`project-document-v5.ts`](../src/adapters/persistence/project-document-v5.ts) |
