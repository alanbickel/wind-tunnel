# The Application Layer and Persistence

An introduction to the use cases, the ports they work through, and the adapters that store projects, for maintainers new to the code. Read the [architecture overview](architecture-overview.md) and [the domain model](domain-model.md) first. The full design is in the [MVP design](../design/mvp-design.md) (§5 and §6).

> **Status:** the ports, the MVP use cases, the IndexedDB repository, the bundled template catalog, the in-process and Web Worker simulation runners, and the `Clock` and `IdGenerator` adapters exist. The browser's screens list, create, open, and run projects ([the user interface guide](user-interface.md)); the [headless runner](headless-runner.md) runs them from the terminal.

## The big idea: use cases talk to ports, adapters fill them in

A **use case** is one thing a user can do: create a project from a template, save it, run it. It lives in `src/application/use-cases/` and knows nothing about IndexedDB, Web Workers, or the system clock. Anything it needs from the outside world, it asks for through a **port**: an interface in `src/application/ports/`. An **adapter** in `src/adapters/` implements the port. Tests plug in in-memory fakes instead.

How the pieces connect (the [legend](architecture-overview.md#the-system-at-a-glance) explains the colors):

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 320}}}%%
flowchart LR
    cli["<b>runSimulateCommand</b><br/>[adapters/cli]"]:::external
    ui["<b>React UI</b><br/>[ui]"]:::external
    subgraph app["application/"]
        uc["<b>Use cases</b><br/>[Component: use-cases/]<br/>CreateProjectFromTemplate, SaveProject,<br/>OpenProject, RunSimulation, ..."]:::component
        ports["<b>Ports</b><br/>[Component: ports/, interfaces]<br/>ProjectRepository, TemplateCatalog,<br/>SimulationRunner, Clock, IdGenerator,<br/>StoragePersistence"]:::component
        fakes["<b>Fakes</b><br/>[Component: testing/]<br/>InMemoryProjectRepository, FixedClock,<br/>SequentialIds, ..."]:::component
        ra["<b>Run analysis</b><br/>[Component: run-analysis/]<br/>workflowSeconds, workflowTotals,<br/>componentTotals, findRun"]:::component
    end
    subgraph ad["adapters/"]
        repo["<b>IndexedDbProjectRepository</b><br/>[Component: persistence/]"]:::component
        cat["<b>BundledTemplateCatalog</b><br/>[Component: templates/]"]:::component
        run["<b>InProcessSimulationRunner,<br/>WebWorkerSimulationRunner</b><br/>[Component: simulation/]"]:::component
        sp["<b>BrowserStoragePersistence</b><br/>[Component: persistence/]"]:::component
        sys["<b>SystemClock, RandomUuidIds</b><br/>[Component: system/]"]:::component
    end
    db[("<b>Project store</b><br/>[Container: IndexedDB]")]:::system
    dom["<b>domain/</b><br/>simulateWithMetrics, Project"]:::external
    cli & ui -->|"execute()"| uc
    cli & ui -->|"read a run through"| ra
    uc -->|"calls"| ports
    fakes -.->|"implements, in tests"| ports
    ad -.->|"each implements a port"| ports
    repo -->|"reads and writes documents"| db
    run -->|"runs"| dom
    style app fill:none,stroke:#666,stroke-dasharray:5 5
    style ad fill:none,stroke:#666,stroke-dasharray:5 5
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef external fill:#999,stroke:#6b6b6b,color:#fff
    classDef planned fill:#fff,stroke:#1168bd,color:#1168bd,stroke-dasharray:5 5
```

Because the use cases see only ports, the same use case runs against fakes in a unit test, against IndexedDB in an integration test, and inside the CLI, unchanged.

## The ports

| Port | What it does | Adapter today | Fake for tests |
|---|---|---|---|
| `ProjectRepository` | `list`, `get`, `save`, `delete` the user's projects | `IndexedDbProjectRepository` | `InMemoryProjectRepository` |
| `TemplateCatalog` | `list` the starter templates, `get` one as a record | `BundledTemplateCatalog` | `InMemoryTemplateCatalog` |
| `SimulationRunner` | Run a workload, stream per-second snapshots through `onSnapshot`, stop when a `StopSignal` fires | `WebWorkerSimulationRunner` in the browser, `InProcessSimulationRunner` in the CLI and tests | `RecordingSimulationRunner` |
| `Clock` | The current time as an ISO string (`2026-10-15T12:00:00.000Z`) | `SystemClock` | `FixedClock` |
| `IdGenerator` | New unique IDs | `RandomUuidIds` (`crypto.randomUUID()`) | `SequentialIds` (`project-1`, `project-2`, ...) |
| `StoragePersistence` | Ask the browser not to evict saved projects | `BrowserStoragePersistence` | none needed yet |

Two rules shape them:

- **`Clock` returns a string, not a `Date`.** ESLint bans `new Date` in `application/`, tests included, so nothing there can read the real clock. ISO strings in this one format also sort correctly as text, which the IndexedDB `updatedAt` index relies on.
- **The runner takes plain data.** A `SimulationRequest` is a `Project` and a workload ID, so the browser version can post it to a Web Worker. The adapter owns the component registry.
- **A run stops on a signal.** `run` takes an optional `StopSignal` ([`stop-signal.ts`](../../src/application/ports/stop-signal.ts)): the part of the DOM's `AbortSignal` a runner needs, declared in `application/` because that folder is checked without the DOM's types. In the browser, pass `new AbortController().signal`; in tests, `ManualStopSignal`. A stopped run resolves `stopped` rather than rejecting, and no snapshot follows the stop. The Worker runner stops by terminating its Worker. The in-process runner holds the thread, so only a signal that fired before the run, or from inside `onSnapshot`, can stop it. Every runner must pass `checkSimulationRunnerContract`.

## Use cases

Each use case is a class: ports go into the constructor as one object, and the work happens in `execute`. A result that can go more than one way is a union keyed by `status`, so the caller has to handle each case.

| Use case | Ports | Returns |
|---|---|---|
| `ListProjects` | projects | Summaries, most recently updated first |
| `ListTemplates` | templates | Template summaries (ID, version, name) |
| `CreateProjectFromTemplate` | templates, projects, clock, ids | `created` with the new record, or `template-missing` |
| `CreateBlankProject` | projects, clock, ids | `created` with the new record, or `name-taken` |
| `OpenProject` | projects | `found`, `missing`, or `invalid` with a `reason` for the user |
| `SaveProject` | projects, clock, registry | `saved` with the new `updatedAt`, or `invalid` with the issues |
| `DeleteProject` | projects | nothing; deleting a missing project does nothing |
| `RunSimulation` | runner, registry | `finished` with the run, `stopped`, `workload-missing`, or `cant-run` with the workload's run check |
| `CheckWorkloads` | registry | Each workload's run check: whether it can run, its issues worded by name, and a summary for the top bar. Synchronous: it reads no port |
| `CheckWorkflows` | registry | Each workflow's run check: its problem count for the workflows list, and each step's issues worded for the outline. Synchronous |
| `DescribeSelection` | registry, field descriptors | What the inspector's Details shows for a selected component, edge, visual group, workflow, step, or workload, from the project and its layout, or undefined if they have no such item. Synchronous: it reads no port |
| `ListComponentTypes` | registry, field descriptors | The types the dock's Library offers, grouped by category in the order of `COMPONENT_CATEGORIES` (a category with no types left out, a type with no descriptors in a last group with no heading), each group's types by display name, each with its line on what it's for. Synchronous |
| `NewComponent` | registry, ids | The input for `addComponent`: a new id and the type's `defaultConfig`, or undefined for an unknown type. Synchronous |
| `NewEdge` | registry, ids | The input for `connectComponents`: a new id and the caller type's `edgeDefaults`, or undefined if the caller isn't in the project or its type is unknown. Synchronous |
| `ChangeStep` | registry | What a step's pickers start with: its component, action, and label, its caller's name (none for the root), the components to offer (the same choices as `NewCall`, and the step's own too if its edge has gone), how many steps are under the step, which a change drops, and whether it sets request settings, which a change drops too. Undefined for a step the workflow doesn't have; the caller of an async root is its queue. Changes nothing: `changeStep` changes the step once a component and an action are chosen. Synchronous |
| `SetStepSetting` | registry | The next record after one of a step's request settings is set: it runs the command `setStepSetting` with the registry, which the UI can't reach, so the command can read the type's defaults and check the value against its schema. Synchronous |
| `NewCall` | registry, ids | What a new call under a step starts with: its id, and the components it can go to, which are the ones the caller has an edge to, in edge order (a call never adds an edge; none to offer is an empty list), each with the actions its type accepts. Undefined for a step that can't take a call. Also starts the draft for an `enqueue` step's async work, with the queue as the caller. Changes nothing: `addCall` adds the call once its component and action are chosen. Synchronous |
| `NewWorkflow` | registry, ids | What a new workflow starts with: its id and its root step's, the first free name, and every component with the actions its type accepts. Changes nothing: `addWorkflow` adds the workflow once its first step is complete. Synchronous |
| `NewWorkload` | ids | The input for `addWorkload`: a new id. The command names the workload and gives it the editor's defaults. Synchronous |
| `NewGroup` | ids | The input for `makeGroup`: a new id. The command names the group with the first free "Group N". Synchronous |
| `NewAccountGroup` | ids | The input for `makeAccountGroup`: a new id. The command names the account with the first free "Account N". Synchronous |
| `NewAccountOfDefault` | ids | The input for `makeAccountOfDefault`: a new id. The command names the account with the first free "Account N". Synchronous |
| `SetAccountQuota` | registry | The next record after one of an account's quotas is set: it runs the command `setAccountQuota` with the registry, which the UI can't reach, so the command can read the type's quota defaults and check the value against its schema. Synchronous |

Most are a single call on a port. The ones with logic:

- **`CreateProjectFromTemplate`** copies the template's record with a new ID from `IdGenerator` and both timestamps from `Clock`. It keeps `source` (template ID and version), so the project remembers where it came from. It keeps the template's name too, unless another project uses it: then the copy takes the first free number, "Serverless API with RDS (2)".
- **`CreateBlankProject`** saves a project with only a name: no components, edges, workflows, or workloads, an empty layout, and no `source`. Project names are unique, compared without the spaces around them and ignoring case. The screen checks the name first with [`checkProjectName`](../../src/application/details/project-name.ts), against the projects `ListProjects` returns, and words what's wrong; the use case refuses a taken name as `name-taken`, as a backstop. The repository doesn't enforce it, so two tabs creating at once could still clash, and projects stored before the rule keep their names.
- **`SaveProject`** refuses a project whose architecture fails its checks (`findArchitectureIssues`). The repository would store it, but couldn't open it again. Run issues, in the workflows and workloads, save ([the two groups](domain-model.md#validation-who-checks-what)).
- **`DescribeSelection`** words a component's settings from its type's field descriptors ([`application/details/`](../../src/application/details/)): each value with its unit, the help, and the type's default with its evidence, such as "Default 16: an assumption (RDS-2)." It also works out what calls the component, or along the edge, from the workflows' steps, and words what Remove's confirmation asks: "Remove orders-db and its edge from fn-orders? 2 workflow steps call it, and won't run until you change them." An edge's defaults are its caller type's `edgeDefaults`, with the evidence its `TypeFields` give in `edgeEvidence` ("Default 29,000: documented (ENG-5)." from API Gateway). A component's details list what "Connect to…" offers: every other component it has no edge to yet. For a workflow it builds the numbered outline, each step with its run issues, and the workloads that use it with their shares (`workflowDetails`); for a step, its line of that outline, how a request reaches it (`stepDetails`), and its request settings, worded from the `requestFields` of its type's descriptors (`requestSettingDetails`), each at the step's value or the default, marked "Uses the default"; see [the workflow editor guide](workflow-editor.md). For a workload it builds the `WorkloadDetails`: its values, its mix with shares that add to exactly 100.0% (`mixShares`) and what "Add to mix" can offer (`addable`, or `addUnusableText` when nothing is), and its profile with a note on each point past the run's end (`profileNotes`), each issue on its row ([the workload editor guide](workload-editor.md)).
- **`NewComponent`** leaves the name to the `addComponent` command, which picks it from the record it's applied to: the type and the lowest number no component of the type uses ("lambda-2" beside "lambda-1" and "lambda-3"). So the name is free in the project as it is when the add lands, not when the input was made.
- **`RunSimulation`** picks the workload (the first one by default) and applies a seed override to a copy. Nothing is saved. It refuses a workload with run issues, its own or its workflows', as `cant-run`, so the runner is only handed one whose run checks pass.
- **`CheckWorkloads`** and `RunSimulation` share [`workloadRunChecks`](../../src/application/run-checks/workload-run-checks.ts): a workload's run issues are its own and those of the workflows in its mix, so a broken workflow stops only the workloads that run it. A phrasebook ([`run-issue-phrases.ts`](../../src/application/run-checks/run-issue-phrases.ts)) words each issue by name, and says an issue that several workflows share once: "Write rush can't run yet: Write item and Write again call a component that isn't in the architecture any more."
- **`CheckWorkflows`** and `DescribeSelection` share [`workflowRunChecks`](../../src/application/run-checks/workflow-run-checks.ts), which puts each of a workflow's issues on the step its path leads to and words it with the step as the subject ("This step calls…"), from the same phrasebook ([how an issue finds its step](workflow-editor.md#how-an-issue-finds-its-step)).

## Run analysis: what a run's numbers add up to

The browser and the CLI show the same counts from a run, so they compute them in one place: [`src/application/run-analysis/`](../../src/application/run-analysis/) ([ADR-0013](../adr/0013-derive-run-results-in-application-run-analysis.md)). Its functions take a `RunSoFar` (the project, the workload's ID, and the snapshots received so far) and return plain data:

- `workflowSeconds`: each second's requests started, succeeded, and failed, with the running total in progress.
- `workflowTotals`, `allWorkflows`, and `componentTotals`: the totals so far, each with its remainder (`inProgress`, `unfinished`), so the columns add up at any moment of a run.
- `requestsInProgress` and `unfinishedWork`: the only definitions of those remainders; the CLI report calls them too.

[`run-analysis-reconciles.suite.ts`](../../src/adapters/templates/run-analysis-reconciles.suite.ts) checks these sums against the collector's own totals for every template. The findings and the verdict live in `run-analysis/findings/`, with [their own guide](finding-detectors.md).

## Edits and their history

The edit commands live in [`src/application/edits/`](../../src/application/edits/) ([ADR-0019](../adr/0019-edit-projects-with-commands-and-save-each-change.md)): each is a plain function that takes the `ProjectRecord` and returns the next one, doing the whole change, so a remove takes the component's edges and layout position with it. The [UI guide](user-interface.md#editing-and-saving) lists them.

The **visual group commands**, in [`group-edits.ts`](../../src/application/edits/group-edits.ts), edit `layout.groups` ([ADR-0026](../adr/0026-keep-visual-groups-in-the-layout.md)), so like `moveComponent` they never make a run out of date: `makeGroup`, `renameGroup`, `addToGroup`, `removeFromGroup`, `removeGroup`, and `moveGroup`. Each keeps two rules, which nothing else checks: a component is in at most one group, so adding it to one takes it out of the other, and a group is never empty, so the command that takes out its last component removes it too, in the same undo step. `removeComponent` keeps them as well, through `withoutGroupMember`. A new group is named with the first free "Group N"; a rename takes the name as given, so the screen checks it first with [`checkGroupName`](../../src/application/details/group-name.ts) (unique among groups, ignoring case and the spaces around it). [`group-step-names.ts`](../../src/application/edits/group-step-names.ts) words each as an undo step from the record before it and the command's input, so an add that moves a component between groups names both ("Move fn-orders from orders service to auth").

The **account group commands**, in [`account-group-edits.ts`](../../src/application/edits/account-group-edits.ts), are their counterparts for `architecture.accountGroups` ([ADR-0027](../adr/0027-share-account-level-limits-across-an-account-group.md)): `makeAccountGroup` (named with the first free "Account N"), `renameAccountGroup`, `addToAccountGroup`, `removeFromAccountGroup`, `removeAccountGroup`, and `makeAccountOfDefault` (one step that makes an account of every component in the default account), with `setAccountQuota` in [`account-quota-edits.ts`](../../src/application/edits/account-quota-edits.ts). They keep the same two rules, and a third: a group holds quotas only for types it has a component of, so the command that takes out its last component of a type drops that type's quotas. `removeComponent` keeps all three, through `withoutAccountMember`. Unlike the visual group commands, each changes the `Project`, so it makes a run out of date, and the architecture checks cover the result, so `SaveProject` refuses what breaks a rule. `setAccountQuota` stores only what differs from the type's default, as `setStepSetting` does, and refuses a value the type's quota schema refuses. On screen, an account's Quotas section calls `setAccountQuota`, and the default account's **Make it an account** (or a box's **Change…** there) calls `makeAccountOfDefault`.

[`edit-history.ts`](../../src/application/edits/edit-history.ts) is the **edit history** that Undo and Redo move through: a plain value, never stored, whose steps each hold a command's description and the records before and after it. `recordEdit` adds a step and drops what could be redone; `undoEdit` and `redoEdit` return the history after the move with the records it leaves and goes to, or undefined with nothing to do. [`selectionAfterUndo`](../../src/application/details/selection-after-undo.ts) says what the screen's selection does after one: it selects what came back, unless a selected workflow or step is still there, or clears what went.

## Records and documents

The application works with **`ProjectRecord`s**: a domain `Project` plus the facts the engine doesn't use (`createdAt`, `updatedAt`, `source`, `layout`). What's stored and exported is a **project document**: versioned JSON with a `schemaVersion`, checked by a Zod schema. Only the persistence adapter knows about documents ([ADR-0008](../adr/0008-ports-exchange-project-records.md)).

```mermaid
flowchart LR
    R["ProjectRecord<br/>(application)"] -->|toProjectDocument| D["Document v3<br/>schemaVersion, durationSec, ..."]
    D -->|put| DB[("IndexedDB<br/>wind-tunnel / projects")]
    DB -->|get| U["Unchecked JSON<br/>(any schema version)"]
    U --> L
    subgraph L["loadProject"]
        direction TB
        M["migrateDocument<br/>older version → current"] --> S["v2 Zod schema"]
        S --> TR["toProjectRecord"]
        TR --> V["findArchitectureIssues<br/>(IDs, edges, component configs)"]
    end
    L -->|ok| R
    L -->|issues| INV["ProjectLookup: invalid"]
```

Things to know:

- **Units differ.** The document gives workload times in seconds (`durationSec`, `atSec`), which people find easier to write. The domain keeps every time in milliseconds (`durationMs`, `atMs`). The mapper converts both ways, and `toDocumentIssue` renames those fields in validation paths, so users see document paths.
- **Every read is checked again.** The repository reads through `loadProject`, the same function that loads templates and (later) imports. A project saved by an older build is migrated first; one that no longer passes a stricter rule comes back `invalid` with the reason.
- **An unreadable project is still listed.** `list` reads only the summary fields (`id`, `name`, `description`, `updatedAt`), so the user can see the project and open it to learn why it fails.
- **Two version numbers, two jobs.** The database version (`PROJECT_DATABASE_VERSION` in `project-database.ts`) covers stores and indexes; raise it to add a store. A document's `schemaVersion` covers the document's shape; raise `CURRENT_SCHEMA_VERSION` and add a migration in `document-migrations.ts` to change it ([ADR-0004](../adr/0004-persist-projects-in-indexeddb.md)). The current version is 3, and the first migration is `dropLambdaConcurrency` (2 → 3), which removes a Lambda's `concurrency` now that it's an account quota. Version 1 was dropped rather than migrated ([ADR-0020](../adr/0020-give-workflow-steps-stable-ids.md)), so a v1 project is listed but can't be opened.
- **Templates are records too.** `BundledTemplateCatalog` loads each bundled JSON through `loadProject` at startup and throws if one is broken, so a bad template fails before a user picks it.

## Worked example: one project, end to end

[`src/adapters/traces/application-layer.test.ts`](../../src/adapters/traces/application-layer.test.ts) wires the use cases to the real adapters (IndexedDB through `fake-indexeddb`), wraps each port so it records every call, and saves the timeline to [`application-layer.txt`](../../src/adapters/traces/application-layer.txt). `port` lines are calls a use case made; `result` is what it returned.

Creating a project from a template takes the template, the saved projects (to keep its name free), a new ID, and the time from the ports, then a new ID for each of the template's steps, so nothing depends on a template's step IDs ([ADR-0020](../adr/0020-give-workflow-steps-stable-ids.md)), and saves. IndexedDB holds the document, not the record: note `schemaVersion` and the workload's duration in seconds.

```text
CreateProjectFromTemplate.execute("template-a")
  port     templates.get("template-a") → record template-a "Serverless API with RDS" (updatedAt 2026-10-14T00:00:00Z)
  port     projects.list() → []
  port     ids.newId() → project-1
  port     clock.now() → 2026-10-15T12:00:00.000Z
  port     ids.newId() → project-2
  port     ids.newId() → project-3
  port     ids.newId() → project-4
  port     ids.newId() → project-5
  port     ids.newId() → project-6
  port     ids.newId() → project-7
  port     projects.save(record project-1 "Serverless API with RDS" (updatedAt 2026-10-15T12:00:00.000Z))
  result   created, record project-1 "Serverless API with RDS" (updatedAt 2026-10-15T12:00:00.000Z)
  IndexedDB "projects" store, key "project-1":
    schemaVersion 4
    createdAt 2026-10-15T12:00:00.000Z, updatedAt 2026-10-15T12:00:00.000Z
    source {"templateId":"template-a","templateVersion":1}
    workflows[0].root.id project-4   (a new ID: the template's step IDs aren't copied)
    workloads[0].durationSec 60   (the record has durationMs 60000)

SaveProject.execute(the record, renamed "Rush hour")
  port     clock.now() → 2026-10-15T12:05:00.000Z
  port     projects.save(record project-1 "Rush hour" (updatedAt 2026-10-15T12:05:00.000Z))
  result   saved
```

Running it streams a snapshot per simulated second before the run resolves. The totals add up: every request started either finished or was still in flight when the run ended.

```text
RunSimulation.execute({ project (cut to 3 s), seed: 7, onSnapshot })
  port     runner.run({ request: { project: project-1, workloadId: "lunch-rush" } })
  onSnapshot  0–1000 ms
  onSnapshot  1000–2000 ms
  onSnapshot  2000–3000 ms
  port     runner.run → finished, 3 snapshots
  result   finished, workload "lunch-rush" with seed 7
  totals: started 619 = succeeded 613 + failed 0 + unfinished 6
```

Then the test rewrites the stored document as a newer build might (`schemaVersion: 5`). The project is still listed, but opening it explains why it can't be read:

```text
ListProjects.execute()
  port     projects.list() → [project-1 "Rush hour"]
  still listed: list() reads only the summary fields

OpenProject.execute("project-1")
  port     projects.get("project-1") → invalid
  result   invalid: "This project was saved in a form this version of Wind Tunnel can't open."
  issue    schemaVersion: Unsupported schema version 5; this version of Wind Tunnel reads versions 2 to 4.
```

If the flow changes, that test fails and the diff shows the new timeline. If the change is intended, run `npx vitest run src/adapters/traces --update`, then update the excerpts on this page.

## How it's tested

| Test | Checks |
|---|---|
| `src/application/use-cases/*.test.ts` | Each use case against the fakes in `src/application/testing/` |
| `checkProjectRepositoryContract` | That a repository round-trips `sampleRecord`, lists newest first, replaces on save, and so on. Both the fake and the IndexedDB adapter must return `[]` |
| [`use-cases-with-indexeddb.test.ts`](../../src/adapters/persistence/use-cases-with-indexeddb.test.ts) | Every use case wired to IndexedDB, the bundled templates, and the in-process runner, for each template |
| `project-document-mapper.test.ts`, `load-project.test.ts`, `document-migrations.test.ts` | Records and documents convert both ways unchanged; bad documents give issues with document paths |

For an IndexedDB test, `import "fake-indexeddb/auto"`, give each test a fresh database with `vi.stubGlobal("indexedDB", new IDBFactory())` in `beforeEach`, and close it in `afterEach`.

## Wiring it together

Something has to build the adapters and hand them to the use cases. There are two composition roots:

- **The browser:** [`src/main.tsx`](../../src/main.tsx) opens the database, builds every adapter and the eight use cases, and renders `App` inside the provider tree. Every React context provider is set up there, so `App` takes no props. The use cases go to `UseCasesProvider` as one `UseCases` object ([`src/ui/app/use-cases.ts`](../../src/ui/app/use-cases.ts)), and a component reads them with `useUseCases()`. `UseCases` types each use case as `Pick<Class, "execute">`, so UI tests pass plain fakes (`fakeUseCases` in `src/ui/app/testing/`). If the database won't open, `main.tsx` shows `StartupFailure` instead. Runs go to `WebWorkerSimulationRunner`, which starts a fresh Worker from [`simulation-worker-entry.ts`](../../src/adapters/simulation/simulation-worker-entry.ts) for each run; the messages between them are in [`simulation-worker-protocol.ts`](../../src/adapters/simulation/simulation-worker-protocol.ts).
- **The CLI:** `runSimulateCommand` in [`simulate-command.ts`](../../src/adapters/cli/simulate-command.ts) wires the catalog and the in-process runner to `RunSimulation`.

## Adding to it

- **A new user action:** a class in `src/application/use-cases/` that takes ports, not adapters. Test it against the fakes; if it touches storage, add it to `use-cases-with-indexeddb.test.ts` too.
- **A new port:** an interface in `src/application/ports/`, an adapter in `src/adapters/`, and a fake in `src/application/testing/`.
- **A new field the engine doesn't use:** `ProjectRecord`, the document schema, and the mapper, and set it in `sampleRecord` so the contract checks it round-trips.
