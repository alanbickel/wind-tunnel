# Wind Tunnel Architecture Overview

How the code is organized: the layers, the dependency rule, where new code goes, and how tooling enforces it. Decisions behind it are recorded in the [ADRs](../adr/adr-overview.md).

## The system at a glance

These are [C4](https://c4model.com/) diagrams. The context diagram (level 1) shows who uses Wind Tunnel; the container diagram (level 2) shows the programs and data stores it's made of. There's no server and no AWS account: everything runs on the user's machine. Each [guide](#the-guides-in-this-folder) adds a component diagram (level 3) for its part of the code, and a class diagram (level 4) where a factory wires a class's collaborators.

Each box names its kind in brackets. A dashed boundary groups what's inside a system, container, or folder.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 320}}}%%
flowchart LR
    p["<b>Person</b>"]:::person
    s["<b>System or container</b><br/>the diagram's subject"]:::system
    c["<b>Component</b><br/>inside the boundary"]:::component
    x["<b>Outside the boundary</b><br/>shown for context"]:::external
    f["<b>Planned</b><br/>not built yet"]:::planned
    p ~~~ s ~~~ c ~~~ x ~~~ f
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef external fill:#999,stroke:#6b6b6b,color:#fff
    classDef planned fill:#fff,stroke:#1168bd,color:#1168bd,stroke-dasharray:5 5
```

### Context

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 320}}}%%
flowchart TB
    user["<b>User</b><br/>[Person]<br/>Designs a cloud architecture<br/>and stress-tests it"]:::person
    dev["<b>Maintainer</b><br/>[Person]<br/>Changes the engine, the<br/>component types, or templates"]:::person
    wt["<b>Wind Tunnel</b><br/>[Software System]<br/>Plays a workload against an<br/>architecture and shows how it behaves"]:::system
    user -->|"Builds projects, runs<br/>workloads, reads charts"| wt
    dev -->|"Runs templates from<br/>the terminal"| wt
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef external fill:#999,stroke:#6b6b6b,color:#fff
    classDef planned fill:#fff,stroke:#1168bd,color:#1168bd,stroke-dasharray:5 5
```

### Containers

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 320}}}%%
flowchart TB
    user["<b>User</b><br/>[Person]"]:::person
    dev["<b>Maintainer</b><br/>[Person]"]:::person
    subgraph wt["Wind Tunnel [Software System]"]
        app["<b>Browser app</b><br/>[Container: React, TypeScript]<br/>Creates and opens projects,<br/>runs workloads, shows charts"]:::system
        worker["<b>Simulation Worker</b><br/>[Container: Web Worker]<br/>Runs the engine off<br/>the UI thread"]:::system
        db[("<b>Project store</b><br/>[Container: IndexedDB]<br/>Saved projects as<br/>versioned documents")]:::system
        cli["<b>Headless runner</b><br/>[Container: Node, npm run simulate]<br/>Runs a template and<br/>prints a text report"]:::system
    end
    user -->|"Uses<br/>[browser]"| app
    app -->|"Reads and writes projects<br/>[idb]"| db
    app -->|"Starts runs, receives snapshots<br/>[postMessage]"| worker
    dev -->|"Runs<br/>[terminal]"| cli
    style wt fill:none,stroke:#666,stroke-dasharray:5 5
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef external fill:#999,stroke:#6b6b6b,color:#fff
    classDef planned fill:#fff,stroke:#1168bd,color:#1168bd,stroke-dasharray:5 5
```

The browser app, the Worker, and the headless runner run the same `domain/` and `application/` code, organized as in [Layers and the dependency rule](#layers-and-the-dependency-rule).

## Core concepts

A **project** describes an architecture of **components** joined by **edges**, the **workflows** a request takes through it, and the **workloads** that send requests. A **run** plays a workload against the architecture and produces metrics. Every term is defined in the [glossary](../glossary.md).

```mermaid
flowchart LR
    W[Workload] -->|"generates requests for"| WF[Workflows]
    WF -->|"traverse"| A[Architecture]
    A -->|"made of"| C[Components]
    A -->|"made of"| E[Edges]
    W & A --> R[Run]
    R -->|"produces"| M[Metrics]
```

A project is checked in two groups ([ADR-0019](../adr/0019-edit-projects-with-commands-and-save-each-change.md)). The **architecture checks** (components, their settings and names, edges, unique IDs) must pass for a project to be saved or opened. The **run checks** (each workflow's steps, each workload's mix and profile) find **run issues**, which save and open with the project and stop only a run of the workloads they affect: `RunSimulation` refuses such a workload, and the top bar says why.

Some limits belong to an AWS account, not to a component: every Lambda function in an account takes from one concurrency pool. An **account group** lists the components that share an account, and a component in no group is in the **implicit account**, with AWS's default quotas. A type declares which of its limits are the account's (`accountLimits`), and the engine builds the state its members share. [ADR-0027](../adr/0027-share-account-level-limits-across-an-account-group.md) decides this; the [engine guide](simulation-engine.md#how-accounts-share-limits) says how a run does it, and [Account limits](component-definitions.md#account-limits) how a type declares them.

For how these fit together in code, including workflows as call trees and the validation rules, see [The domain model](domain-model.md).

## The guides in this folder

Each guide is a short, visual introduction to one part of the system, with a worked example generated by a test. [Getting started](../getting-started.md) gives the order to read them in.

| Guide | Covers |
|---|---|
| [The domain model](domain-model.md) | Entities, workflows as call trees over the architecture, loading documents (`loadProject`), architecture checks and run checks (`findArchitectureIssues`, `findRunIssues`) |
| [How the simulation engine works](simulation-engine.md) | Discrete-event loop, `EventQueue`, `RateLimit`, `ConcurrencyLimit`, `Queue`, `ServiceTime`, distributions, `simulate`, `ArrivalProcess`, `backoffMs` |
| [Component definitions](component-definitions.md) | `ComponentDefinition`, the registry, `ComponentBehavior` effects, `checkComponentContract`, the type-specific checks (`validateComponents`, `findStepIssues`), the AWS types |
| [How metrics work](metrics.md) | Engine ticks, `MetricsCollector`, `MetricsSnapshot`, `simulateWithMetrics`, limits, gauges and counters, `LatencyHistogram` |
| [The application layer and persistence](application-layer.md) | Use cases, ports, `ProjectRecord` vs. the project document, `loadProject` and migrations, `IndexedDbProjectRepository`, `BundledTemplateCatalog`, the in-process and Web Worker runners, the repository and runner contracts |
| [The user interface](user-interface.md) | The composition root, `UseCasesProvider` and `useUseCases`, the screens, selection and the inspector, `useSimulationRun` and the Worker runner, a run traced from click to chart, UI test helpers |
| [The workflow editor](workflow-editor.md) | A workflow three ways (the stored call tree, the outline in the dock's Workflows tab, the path on the diagram), and its path line, which no screen shows yet, how a step is addressed, the workflows list, selecting a workflow or a step |
| [The workload editor](workload-editor.md) | A workload three ways (the stored document, the Details a user reads, the line the engine follows), mix shares that add to 100.0%, how an issue finds its row, selecting a workload |
| [The headless runner](headless-runner.md) | `npm run simulate`, `runSimulateCommand`, the text report and how to read it, loading TypeScript through Vite |
| [Findings and detectors](finding-detectors.md) | `Finding`, `Statement` and the phrasebook that words it, `Detector`, `findRun`, the verdict and headroom, the catalog of fixes, adding a detector |

## Layers and the dependency rule

The code follows Clean Architecture ([ADR-0002](../adr/0002-use-clean-architecture-layering.md)). **Imports may only point inward.** Tooling enforces this in CI.

```mermaid
flowchart TB
    subgraph outer["Outer layers (change often)"]
        UI["ui/<br/>React components & hooks"]
        AD["adapters/<br/>Worker bridge, storage,<br/>serialization, IaC import/export,<br/>headless CLI"]
    end
    subgraph app["application/"]
        UC["Use cases<br/>RunSimulation, CompareRuns, ..."]
        P["Ports (interfaces)<br/>Clock, IdGenerator, ProjectRepository,<br/>TemplateCatalog, SimulationRunner,<br/>StoragePersistence"]
        RA["Run analysis<br/>totals, per-second counts,<br/>findings and the verdict"]
        FD["Field descriptors and drafts<br/>each setting's label, unit, range,<br/>help, and default's evidence;<br/>a typed value's checks and messages"]
        EC["Edit commands<br/>record in, next record out:<br/>set a setting, rename, reset"]
    end
    subgraph dom["domain/ (most stable)"]
        D["Entities & simulation engine<br/>Architecture, Component, Workflow,<br/>Workload, behavior primitives,<br/>component definitions, RandomSource,<br/>metrics collector"]
    end

    UI --> UC
    UI --> RA
    UI --> EC
    UI --> FD
    EC --> D
    AD --> RA
    RA --> D
    AD -.->|implements| P
    UC --> P
    UC --> FD
    UC --> D
    AD --> D
    MAIN["main.tsx<br/>composition root"] --> UI
    MAIN --> AD
```

## Where does my code go?

| If you're writing… | Put it in | Notes |
|---|---|---|
| A new field or consistency rule on projects, workflows, or workloads | `src/domain/model/` | Decide its group: an architecture rule goes in `validateArchitecture` and stops a save; a workflow or workload rule is a run issue (a new kind in `run-issue.ts`, found by `findStepIssues` or `findWorkloadIssues`, and worded in `application/run-checks/run-issue-phrases.ts`) and stops only a run. Update the document schema and mapper in `src/adapters/persistence/`; an edge's settings are checked by `edgeSettingsSchema` in `src/domain/model/edge-settings.ts`, which the document schema builds on. A change old documents can't satisfy needs a new `schemaVersion` and a migration in `document-migrations.ts`, which `loadProject` runs before the schema. See [The domain model](domain-model.md). |
| A new cloud service type (e.g. Kinesis) | `src/domain/components/aws/` | Register it in `createAwsComponentRegistry`; don't edit the engine. Must pass `checkComponentContract`. See [Component definitions](component-definitions.md). |
| A limit that all of a type's components in an account share (e.g. Lambda's concurrency) | `accountLimits` on that type's definition in `src/domain/components/aws/` | The engine builds the shared state and passes it to each member; don't edit the engine. See [Account limits](component-definitions.md#account-limits). |
| A cache a type's components own, which a hit answers a call from (e.g. API Gateway's authorizer cache) | `caches` on that type's definition in `src/domain/components/aws/` | Declare the TTL's bounds and AWS default; the engine adds the hit ratio and runs the cache, so don't edit the engine. See [Caches](component-definitions.md#caches). |
| A new metric for one service type (e.g. Lambda warm instances) | That type's definition in `src/domain/components/aws/` | Expose it as a gauge or counter on the behavior; the engine and collector pass it through. See [How metrics work](metrics.md). |
| A new capacity behavior (e.g. token bucket variant) | `src/domain/behaviors/` | Keep it small and composable. |
| A new user action (e.g. "duplicate architecture") | `src/application/use-cases/` | Depend on ports, not concrete adapters. |
| A number or finding derived from a run's snapshots that the UI or the CLI shows (e.g. totals, work in progress) | `src/application/run-analysis/` | Pure functions of a `RunSoFar`; the UI and the CLI only format the results. Add a check to `run-analysis-reconciles.suite.ts` when it adds up to something ([ADR-0013](../adr/0013-derive-run-results-in-application-run-analysis.md)). |
| What a component type's setting means to a user: its label, unit, range, help, and its default's evidence; and what the type is for | That type's file in `src/application/details/fields/` | One descriptor per key of the type's `defaultConfig`, a `purpose` line and a `category` for the dock's Library, listed in `createFieldCatalog`. Cite fidelity entries by ID in the help; the evidence must match its profile's [defaults table](../design/fidelity/profile-spec.md#default-values-and-their-evidence), and `field-evidence.test.ts` checks both. A number's `range` words its messages, and a choice's `options` label its values; the schema stays the authority, and `field-ranges.test.ts` and `field-choices.test.ts` check that they agree. |
| A new change a user can make to a project (e.g. "add a component") | `src/application/edits/` | A command: a plain function that takes the record and returns the next one, doing the whole change, so it's one undo step ([ADR-0019](../adr/0019-edit-projects-with-commands-and-save-each-change.md)). The UI hands it to `edit`, which saves it ([UI guide](user-interface.md#editing-and-saving)). |
| A new detector, or a fix for a component type's limit | `src/application/run-analysis/findings/detectors/`, or that type's file in `findings/catalog/` | List a detector in `createDetectors`, with its phrases beside it; never branch on a component's type. See [Findings and detectors](finding-detectors.md). |
| Something that needs time, storage, or a Worker | Define a port in `src/application/ports/`, implement it in `src/adapters/` | Never call `Date.now` in `domain`/`application`. Add an in-memory fake to `src/application/testing/` for use case tests. |
| A new field on `Project`, the model a run runs | `src/domain/model/project.ts`, plus the document schema and mapper in `src/adapters/persistence/` | Place it in the table in `runIsCurrent` (`src/application/run-analysis/run-freshness.ts`), which doesn't compile until you do: does changing it make a run on screen out of date ([ADR-0018](../adr/0018-tie-a-run-to-the-model-it-ran.md))? |
| A new field about a project that the engine doesn't use (like `layout`) | `ProjectRecord` in `src/application/ports/`, plus the document schema and mapper in `src/adapters/persistence/` | Add it to `sampleRecord` so the repository contract checks it round-trips ([ADR-0008](../adr/0008-ports-exchange-project-records.md)). |
| Something that needs randomness | Use the `RandomSource` passed in from `src/domain/random/` | Never call `Math.random`; runs must stay reproducible from a seed. |
| A new template, or a change to one | `src/adapters/templates/` | List a new template in `BUNDLED_TEMPLATES` (`bundled-template-catalog.ts`); raise a template's `version` when a change alters what users see in a run. Record each non-default setting and its reason in [MVP design §7](../design/mvp-design.md#template-files-and-their-settings). Keep the scenario suites in `scenarios/`, which the files in `runs/` call, asserting the template's lesson, and refresh the report snapshots (`npx vitest run src/adapters/cli --update`). |
| A new IndexedDB store or index (e.g. `runs`) | `project-database.ts` in `src/adapters/persistence/` | Raise `PROJECT_DATABASE_VERSION` and add an upgrade step for it; keep the old steps, so a database at any older version catches up. This is separate from a document's `schemaVersion` ([ADR-0004](../adr/0004-persist-projects-in-indexeddb.md)). |
| A CloudFormation/CDK/Terraform importer or exporter | `src/adapters/iac/` | Converts between file formats and domain objects. |
| A React component | `src/ui/` | Ordinary React patterns are fine here. Get use cases via context, not by importing adapters. |
| A change to what the project screen shows when (e.g. what selecting does to the inspector) | `src/ui/project/screen/` | A transition: a pure function from one view state to the next, plain TypeScript with no React, tested in Node as [UX design §5](../design/user-experience.md#5-selection-and-focus)'s map ([ADR-0023](../adr/0023-hold-the-project-screens-view-state-in-one-place.md), [UI guide](user-interface.md#selection-and-the-inspector)). |
| A diagram or chart feature | `src/ui/diagram/` or `src/ui/charts/` | Only these folders import React Flow and Recharts ([ADR-0010](../adr/0010-draw-diagrams-with-react-flow-behind-our-own-component.md), [ADR-0011](../adr/0011-draw-charts-with-recharts-behind-our-own-components.md)). Add what you need to their props, in our own types; consumers never see a library type. |
| Wiring adapters to ports | `src/main.tsx` | The only code that knows about every layer. |
| A test that needs adapters and the UI together (e.g. the run panel on a real template run) | `src/integration/` | Tests only. Like `main.tsx`, it sits outside the layers, so it may import from any of them. |

## How the rules are enforced

Tooling checks the layer rules, so a mistake fails `npm run check` (and CI) instead of waiting for code review. The [enforcement table](../contributing/coding-standards.md#enforcement) lists each rule, the tool that checks it, and what reviewers check instead.

### TypeScript projects

`npm run typecheck` runs `tsc -b`, which checks three projects listed in [`tsconfig.json`](../../tsconfig.json). All of them extend `tsconfig.base.json` (strict mode, `noUncheckedIndexedAccess`, `noImplicitOverride`). The build is incremental: `tsc -b` skips a project whose files haven't changed since its last check, which is recorded in `node_modules/.tmp/*.tsbuildinfo`.

| Project | Covers | Environment |
|---|---|---|
| `tsconfig.core.json` | `src/domain`, `src/application` | ECMAScript only |
| `tsconfig.app.json` | all of `src` | Browser (DOM) + Vite, JSX |
| `tsconfig.node.json` | `vite.config.ts`, `tests/` | Node |

`domain` and `application` are checked twice: once in the core project to keep browser APIs out, and once in the app project, where the rest of `src` imports them.

## Tooling

| Tool | Used for |
|---|---|
| [Vite](https://vite.dev/) | Dev server and production build |
| [Vitest](https://vitest.dev/) | Tests. Unit tests sit next to the code (`*.test.ts`); cross-cutting tests live in `tests/` |
| [ESLint](https://eslint.org/) (flat config) + [typescript-eslint](https://typescript-eslint.io/) | Linting, with the `strictTypeChecked` rules, React hooks rules, and the layer rules above |
| [Prettier](https://prettier.io/) | Code formatting. Markdown is excluded so docs stay hand-formatted. |
| GitHub Actions | CI runs `npm run check` on every push to `main` and on pull requests ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)) |

## How a simulation run works in the browser

The CLI runs a simulation in-process through `RunSimulation` ([the application layer guide](application-layer.md) traces one). The browser runs it in a Web Worker, one Worker per run, so the page stays responsive; [the user interface guide](user-interface.md#a-run-from-click-to-chart) follows a run from the Run button through the Worker to the charts.
