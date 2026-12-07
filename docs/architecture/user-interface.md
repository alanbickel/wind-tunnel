# The User Interface

An introduction to the browser UI in `src/ui/`, for maintainers new to the code: how it's wired, how components reach the use cases, how a run gets from the Run button to the charts, and how to test a component. Read the [architecture overview](architecture-overview.md) and [the application layer guide](application-layer.md) first. The code, its tests, and its CSS say what each control looks like and how it is named; this guide says how the parts fit and why.

## The big idea: components call use cases, nothing else

The UI never touches IndexedDB, the Worker, or the engine. A component asks for a **use case** (`openProject`, `runSimulation`, ...) and calls its `execute`; the use case works through its ports, and the adapters behind them were chosen in one place, `main.tsx`. ESLint enforces this: `ui/` can't import from `adapters/`, and imports only *types* from `domain/`.

How the pieces connect (the [legend](architecture-overview.md#the-system-at-a-glance) explains the colors):

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 320}}}%%
flowchart TB
    main["<b>main.tsx</b><br/>[composition root]<br/>Builds the adapters and use cases"]:::external
    subgraph ui["ui/"]
        app["<b>App</b><br/>[Component: App.tsx]<br/>The shell: which screen shows"]:::component
        shell["<b>TopBar, Breadcrumb</b><br/>[Component: shell/]<br/>Where you are, the settings menu"]:::component
        provider["<b>UseCasesProvider, useUseCases</b><br/>[Component: app/]<br/>Hands the use cases to any component"]:::component
        projects["<b>ProjectsScreen</b><br/>[Component: projects/]<br/>The project list, new blank or from a template"]:::component
        project["<b>ProjectScreen, ProjectBar</b><br/>[Component: project/]<br/>One project: its parts of the top bar, the run group, the canvas, the selection, and the inspector"]:::component
        run["<b>useProjectRun, RunExplanation, RunEvidence</b><br/>[Component: run/]<br/>The run's state and controls, its explanation: verdict, Why, and Try (RunExplanation), totals and chart content (RunEvidence)"]:::component
        storage["<b>useStoragePersistence</b><br/>[Component: storage/]<br/>Asks to keep the projects"]:::component
        theme["<b>useThemeChoice, tokens.css</b><br/>[Component: theme/]<br/>System, dark, or light; every color"]:::component
        diagram["<b>Diagram</b><br/>[Component: diagram/]<br/>Boxes and arrows, over React Flow, loaded lazily"]:::component
        charts["<b>TimeSeriesChart</b><br/>[Component: charts/]<br/>Lines over time, over Recharts, loaded lazily"]:::component
    end
    uc["<b>Use cases</b><br/>[application/use-cases]"]:::external
    runner["<b>WebWorkerSimulationRunner</b><br/>[adapters/simulation]"]:::external
    worker["<b>Simulation Worker</b><br/>[Container: Web Worker]"]:::system
    main -->|"renders App inside"| provider
    provider -.->|"useUseCases()"| projects & project & run & storage
    app --> shell & projects & project & storage
    shell --> theme
    project -->|"diagramOf(record, options)"| diagram
    project --> run
    run -->|"runCharts(snapshots)"| charts
    projects & project & run -->|"execute()"| uc
    uc -->|"SimulationRunner port"| runner
    runner -->|"postMessage"| worker
    style ui fill:none,stroke:#666,stroke-dasharray:5 5
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef external fill:#999,stroke:#6b6b6b,color:#fff
    classDef planned fill:#fff,stroke:#1168bd,color:#1168bd,stroke-dasharray:5 5
```

The folders under `src/ui/`:

| Folder | Holds |
|---|---|
| `App.tsx` and its siblings | The shell: which screen shows, the project list's top bar and storage hint, which project is open, and the page shown when IndexedDB won't open |
| `shell/` | The top bar: the app's name, the breadcrumb, an open project's controls, and the settings menu |
| `app/` | `UseCases`, `UseCasesProvider`, `useUseCases`, and the test helpers in `app/testing/` |
| `projects/` | The first screen: the user's projects, and "New project" (blank or from a template) |
| `project/` | One opened project. `OpenedProject` is its root: it holds the record and its edit history (`useProjectEdits`, `useUndoRedo`), the run, and the selection (`useSelection`, over the view state in `screen/`, [below](#selection-and-the-inspector)). Under it: the canvas (`ArchitectureView`), the inspector, the dock (`dock/`), the run group, and the fields that edit a component's or step's settings (`fields/`) |
| `run/` | `useProjectRun` (which holds `useSimulationRun` and `useRunFindings`), the run's controls, progress, explanation (`RunExplanation`, for the inspector) and evidence (`RunEvidence`, for the dock), and `runCharts`, which turns snapshots into chart content |
| `diagram/`, `charts/` | Our wrappers around React Flow and Recharts. Only these folders import those libraries ([ADR-0010](../adr/0010-draw-diagrams-with-react-flow-behind-our-own-component.md), [ADR-0011](../adr/0011-draw-charts-with-recharts-behind-our-own-components.md)) |
| `storage/` | Asks the browser for persistent storage after the first create, and warns if it says no |
| `theme/` | The design tokens (`tokens.css`), the page's base styles, and the saved theme choice ([ADR-0012](../adr/0012-style-the-ui-with-css-tokens-and-css-modules.md)) |
| `shared/` | The building blocks every screen uses: `useLoad`, `LoadableView`, `handleStatus`, `Button`, `Panel`, `Tabs`, `CardList`, `Explained`, and test helpers |

## How a component reaches a use case

[`src/main.tsx`](../../src/main.tsx) is the composition root. It opens the database, builds every adapter, builds the use cases over them, and renders:

```tsx
<UseCasesProvider useCases={createUseCases(database)}>
  <App />
</UseCasesProvider>
```

`UseCases` ([`app/use-cases.ts`](../../src/ui/app/use-cases.ts)) is one object holding every use case, plus the `StoragePersistence` port, the one port the UI calls directly (when to ask is a UI decision). A component reads it with `useUseCases()`:

```tsx
const { openProject } = useUseCases();
const load = useCallback(() => openProject.execute(id), [openProject, id]);
const { loadable } = useLoad(load);
```

Each use case is typed as `Pick<Class, "execute">`. A class with private fields accepts only its own instances, so this lets a test pass a plain object with an `execute` ([ADR-0009](../adr/0009-collaborators-come-from-factories.md)).

To give a component a new use case: add it to `UseCases`, build it in `main.tsx`'s `createUseCases` (or `createProjectReaders`, for a use case that reads a project over the registry), and add a default to `fakeUseCases` that rejects (or throws, for a synchronous one such as `describeSelection`). The exceptions are the pure ones, `nameComponents`, `checkWorkloads`, `checkWorkflows`, and `listComponentTypes`: their defaults are the real ones over the AWS types, because every test that shows a project uses them.

## Patterns you'll see

- **Loading.** `useLoad(load)` runs a promise when the component mounts and drops a result that arrives after it unmounts; `LoadableView` shows "Loading…", the error, or the value. It always renders one empty `role="status"` and changes only its text (a screen reader skips a region added with its text), so each `LoadableView` adds one region to its parent. Wrap `load` in `useCallback`, or it runs on every render.
- **Results with a `status`.** Use cases return unions keyed by `status` (`found`, `missing`, `invalid`). Render them with `handleStatus` and a `StatusHandlers` map, the UI's twin of the domain's `KindHandlers` ([coding standards rule 4](../contributing/coding-standards.md#4-look-up-dont-branch)): a new status stops the map compiling until it has a view.
- **Double clicks.** State lags a render behind, so a hook that must run something once (`useCreateFromTemplate`, `useCreateBlank`, `useSimulationRun`, `useStoragePersistence`) guards with a `useRef`, which changes at once.
- **Keyboard and screen readers.** A button that can't be used now is `aria-disabled` and ignores clicks rather than `disabled`, which would drop the focus: `<Button usable={false}>` does both. A new screen focuses its heading (`ScreenHeading`). Mount a live region (`role="status"`) from the start, empty, so screen readers announce what appears in it. The diagram and every chart have a text or table version, and anything the diagram can select, its text version can select too. Explain something on screen with `Explained`, an info button beside the title, not a hover tooltip, which the keyboard can't reach.
- **Styling.** Each component's styles sit next to it in a CSS Module, and every color and length in them comes from the tokens in `theme/tokens.css`, through `var()`. `theme/base.css` holds the defaults every screen shares, with element selectors only (pseudo-classes inside `:where()`, so a module's class always wins). [`tests/architecture/stylesheets.test.ts`](../../tests/architecture/stylesheets.test.ts) fails on a color literal anywhere in `ui/` (comments included, so cite an issue as "issue 121" there, since `#121` reads as a color), a length literal in a stylesheet (except a breakpoint in a media query), or `outline: none`. Each color token holds both themes with `light-dark()`, and the browser picks one by the `color-scheme` on `<html>`, so changing the theme re-renders nothing. `main.tsx` applies the saved choice before the first render. The focus ring is `:where(:focus)`, not `:focus-visible`, so it shows on focus that code moves after a click.
- **Layout.** A project screen is canvas first ([UX design §2](../design/user-experience.md#2-the-screen)). It draws its own frame (`ProjectFrame`), because the project's controls sit in the top bar; `App` draws a top bar only for the list. The frame's banner holds problems that affect the whole project (a failed save, the storage hint). Two layouts, split at `--breakpoint-wide`:
  - **Wide:** the frame stops at the window's height. The canvas fills the rest, with the dock under it and the inspector as a full-height column beside them.
  - **Narrow:** the bar stays at the top and takes the run group on a row of its own, so Run is never scrolled out of sight. The page scrolls: the canvas, then the inspector (`StackedInspector`, the same content, with Close in place of ×), then the dock.

  `OpenedProject` asks `useWideWindow` and gives the run group to the bar or to the dock, never both; the canvas and the dock keep their places in the tree either way, so crossing the breakpoint mounts nothing afresh. Use `useWideWindow` only for what CSS can't do. `@media` can't read a custom property, so a media query writes out a `--breakpoint-*` value, and the stylesheet test fails if it isn't one. Every element from the shell down to the dock's panels passes the height on with `flex: 1; min-height: 0`, so a wrapper added in between needs the same. Nothing floats over the canvas but the tool rail (zoom and fit): lists and editors are the dock's. The rail's width is reported to the diagram (`fitLeftInsetPx`) so a fit leaves it clear.
- **Wrapped libraries.** `Diagram` and `TimeSeriesChart` take our own types (`DiagramContent`, `TimeSeriesContent`). The rest of the UI builds those (`diagramOf`, `runCharts`) and never sees a React Flow or Recharts type, so either library can be swapped in one folder. Each library is also loaded lazily, in a chunk of its own: the wrapper draws its frame, label, and text version at once, and `React.lazy` brings in the part that uses the library (`DiagramCanvas`, `ChartPlot`) behind a `Suspense` stand-in of the same size, with a `LoadFailureBoundary` for a chunk that won't load. Import those two only through `lazy`: [`tests/architecture/eager-imports.test.ts`](../../tests/architecture/eager-imports.test.ts) fails if anything `main.tsx` loads at once imports either library. That includes the diagram's card and icon code, so `ArchitectureView` may import only `diagram-model.ts` from `diagram/`. In a test, the boxes and lines arrive a moment after the render: import the lazy module first with `preloadBeforeAll(() => import("…/DiagramCanvas"))` (`ui/shared/testing/`), then wait for them, or render `DiagramCanvas` or `ChartPlot` directly.
- **React Flow hides a node without a size.** It takes a box's measured size only from the node object it's given, so a new node object without `measured` is hidden, with its arrows, until a `ResizeObserver` measures it again, a frame later. `DiagramCanvas` gives each node its size back (`useMeasuredSizes`); keep it when you change how nodes are built. jsdom's stubbed `ResizeObserver` never measures, so a test that needs to see this uses `stubMeasuringResizeObserver`.

## Creating a project

"New project" makes one of two ways ([UX design, M6 version, §2.1](https://github.com/alanbickel/wind-tunnel/blob/6ef2e1e9ace6a3cb9a419bc9187fa3c2b8869d38/docs/design/user-experience.md#21-model-your-own-system) step 1): a copy of a template, or a blank project with a name. `App` asks for persistent storage after the first create.

- **Names are unique.** `useCreateBlank` checks the name against the project list with `checkProjectName` (in [`application/details/`](../../src/application/details/project-name.ts)) before it calls `createBlankProject`, so the message shows under the field; `CreateBlankProject` refuses a taken name too, and the screen shows the same message. A template copy whose name is taken is numbered by its use case: "Serverless API with RDS (2)".
- **The empty diagram.** With no components, `ArchitectureView` and the dock's Components tab say so in place of the diagram and its lists.

## Selection and the inspector

A project screen has one selection, or none: a component, an edge, a visual group, a workflow, a step, a [workload](workload-editor.md#selecting-a-workload), a workflow being made (`new-workflow`, a draft that isn't in the project), the run on screen (`run`, with no id: there's one, the latest, and a new run replaces it), or one of its findings ([UX design §5](../design/user-experience.md#5-selection-and-focus)). It lasts while the screen is open and isn't saved.

**Where it's held.** The selection, whether the inspector is open, and the dock's shown tab and folding are the screen's view state ([ADR-0023](../adr/0023-hold-the-project-screens-view-state-in-one-place.md)): `ScreenState`, in [`project/screen/screen-state.ts`](../../src/ui/project/screen/screen-state.ts), plain TypeScript with no React. It changes only through named transitions, each a pure function from one state to the next in `nextScreenState`; a change to what the screen does when is a change to a transition. Their tests, beside them in Node, are UX design §5's map, grouped by its rules, with an `it.todo` for each rule the screen doesn't follow yet. The state doesn't know whether there's a run, so §5's limit "no run: the run and a finding can't be selected" is the screen's: only a run's own controls select either. `useSelection` holds the state with `useReducer`, once, in `OpenedProject`, so the diagram, the inspector, and the dock read the same one. The focus isn't view state: the target asked to take it, and the element a close returns it to, stay in `useSelection`, around the state. `Selection` lives in [`application/details/`](../../src/application/details/selection.ts), because the use case that describes it takes it. To make something else selectable, add it to `Selection`; `DescribeSelection` and the maps that read a selection stop compiling until each handles it.

- **Selecting.** The canvas and the dock's Components tab both select, in terms of `Selection`: `Diagram` reports a `DiagramItem` through `onSelect`, and `ArchitectureView` turns it into a `Selection` ([ADR-0010's addendum](../adr/0010-draw-diagrams-with-react-flow-behind-our-own-component.md#addendum-2026-10-25)). The Components tab is the diagram's text version, read from the same `diagramOf` content, so the two can't disagree. A selected thing is marked with a bar (`--selection-bar-width`), never a ring: a ring means the DOM focus ([UX design §5](../design/user-experience.md#5-selection-and-focus)). A selected workflow marks its path and numbers each call on its arrow ([the workflow editor guide](workflow-editor.md#the-path-on-the-diagram)). Workflows and workloads are selected from their dock tabs ([workflow editor](workflow-editor.md#selecting-a-workflow-or-a-step), [workload editor](workload-editor.md#selecting-a-workload)).
- **What shows.** The inspector is one surface, with no tabs (UX design §2), and the selection alone decides what it shows (§5, rule 1): `InspectorContent` looks the selection's kind up in `CONTENTS`, with no fallback. With nothing selected it shows the project's overview and, after a run, the verdict. With the run or one of its findings selected it shows the run's explanation ([below](#a-run-from-click-to-chart)). Anything else shows Details, from the `describeSelection` use case, which returns the words and fields for the selection; a component's words come from its type's field descriptors in [`application/details/fields/`](../../src/application/details/fields/), so a new type needs no UI code. A component's **In this run** is its part of the run on screen: `componentInRun` reads it from the run's own copy, so its status and findings agree with the badge and the Components row.
- **The canvas's boxes and groups.** `diagramOf` turns the record, the layout, and the run into a `DiagramContent`; `diagram/` draws it. A box's status after a run (`componentStatuses`, in `application/run-analysis/`, so the CLI could print it) is **refused**, **waited**, or **ok**, and refused wins. Each status has a shape and a word as well as a color, and a run that's out of date ([ADR-0018](../adr/0018-tie-a-run-to-the-model-it-ran.md)) draws it hollow. A visual group is a boundary of our own node type that fits its boxes' positions and sizes, drawn under them ([ADR-0010's addendum on groups](../adr/0010-draw-diagrams-with-react-flow-behind-our-own-component.md)); `DiagramCanvas` tells a group's node from a box's by its node type, not its id, and tab order puts each group before its boxes (`inTabOrder`, because React Flow tabs in `nodes` order and the drawing order stays in `zIndex`).
- **Focus.** Tab in the canvas moves the focus without selecting. Selecting moves it to the Details heading (or, for a component, workflow, or workload just added, its name field). Escape in Details or the run's explanation, or Close, clears the selection and returns the focus to the element that had it when the selection was made, which `useSelection` remembers (or, if the dock hides it now, its tab or Unfold: `focusInDock`). A step selected from its outline line leaves the focus on the line, and a click on the empty canvas clears without moving it.
- **A finding.** Selecting a finding in the run's explanation rings its component (`key.componentId`) on the diagram and in the Components tab through `selectionOnArchitecture`, and moves nothing else. The finding is worded from the run's copy of the project, so its component may be gone from the project; the selection then rings nothing, and says so.

## Editing and saving

Each change a user makes is a **command**, validated and saved at once; there's no Save button ([ADR-0019](../adr/0019-edit-projects-with-commands-and-save-each-change.md), [UX design §6](../design/user-experience.md#6-editing-and-saving)). A command is a plain function in [`application/edits/`](../../src/application/edits/) that takes the project record and returns the next one; the files there list them (components, edges, layout, project, [workflows](workflow-editor.md#the-commands), [workloads](workload-editor.md#the-commands), [groups](application-layer.md#edits-and-their-history)). A command that changes nothing returns the record it was given, and `edit` saves nothing for it. The UI never builds a record by hand. It fills in a command's input and hands it to `edit` as an `Edit`: the command, and `describe`, which says what it does in the screen's words ("Remove orders-db"), so Undo and Redo can name it. `describe` gets the record the command made, for words that depend on it.

```mermaid
sequenceDiagram
    actor User
    participant F as NumberField (ui)
    participant E as useProjectEdits (ui)
    participant Q as save queue (ui)
    participant S as SaveProject (application)
    User->>F: types 0
    F->>F: draft "0" fails its range: "Query workers must be at least 1."
    User->>F: types 64, leaves the field
    F->>E: save(64), which ComponentSettings made: edit(record => setComponentSetting(record, { componentId, key, value: 64 }))
    E->>E: holds the next record, the screen shows it, and the run goes out of date
    E->>Q: save(next)
    Q->>S: execute(next), one at a time
    S-->>Q: saved, or not
    Q-->>E: on a failure, saveFailed: the banner says "Couldn't save your last change." with Try again
```

- **A field holds a draft.** What's typed stays in the field (`useDraft`) until it passes the field's checks, which are plain functions in [`application/details/`](../../src/application/details/) (`checkNumberDraft`, `checkComponentName`, `checkRetryDraft`, and so on), so they're tested without a browser. On Enter, or on leaving the field, a passing draft becomes a command; a failing one stays, with its message, and never reaches the project. Escape puts back the saved value.
- **Fields don't know whose setting they edit.** `Setting` picks a field by the descriptor's `kind`, and a field saves through `save(value)` and resets through `reset()`, which the component's, edge's, or step's settings turn into commands. A new component type brings its own descriptors, so it needs no field code. A failing field is `aria-invalid` and `aria-describedby` points at its message, unit, and help, so a screen reader reads them with the field.
- **Saving.** `OpenedProject` holds the record through `useProjectEdits`, so the screen shows every change at once. Saves go through `saveProject` one at a time, in order; each record is the whole project, so a record waiting behind the one in flight is replaced by a newer one. If a save fails, or `SaveProject` refuses the record (which the fields' checks should rule out), the change stays on screen and the banner offers Try again. The breadcrumb takes the project's name from the held record, so a rename, Undo, or Redo shows at once.
- **One command per gesture, wired in a hook.** Each gesture that edits (adding a component from the Library tab, connecting, moving, grouping, removing) is a hook in `ui/project/` that hands a command to `edit`, then says what it did from a polite region and moves the selection and focus. Add a new gesture the same way, not with new state.
- **Removing asks first,** naming what the remove takes and what it leaves behind (a removed component's workflow steps stay and become run issues, which the run group reports: [a workload that can't run](#a-workload-that-cant-run)). Confirming hands the remove to `edit`, clears the selection, and puts the focus on the first of the dock's list, its tab, or Unfold that is visible, since what made the selection may be gone ([how the dock shows a tab](#how-the-dock-shows-a-tab)).
- **Connecting.** Drawing an arrow always makes an edge; a workflow's calls go only along existing edges. "Connect to…" in a component's Details is the keyboard's way. Both go through `useConnect`; the diagram refuses a self-loop or a duplicate (`canConnect`), so the save's `validateArchitecture` is only a backstop.
- **Moving.** A box or a group moves by drag or arrow keys; `useNodeMoves` (in `diagram/`) reports each move once, when a drag ends or a run of key presses pauses, so each is one save and one undo step. React Flow moves only its own selected box with the arrow keys, so the canvas handles them itself, in the capture phase. A group's boundary has no position of its own: moving it moves its boxes. The layout isn't part of the `Project`, so a move leaves the run on screen current.
- **Undo and redo.** Each command that changes the record is one step in the screen's edit history ([`edit-history.ts`](../../src/application/edits/edit-history.ts)), with the records before and after it, so undoing a remove brings back the component, its edges, and its layout position at once. A new edit after an undo drops what could be redone, and opening the project again starts a new history, since none is stored. Undo and Redo save through the same queue as an edit. `useUndoRedo` then moves the selection as `selectionAfterUndo` says: onto what the undo brought back, or off what it took away. The shortcuts are ignored in a text field or a picker, so the field's own undo still works. Only saved commands are steps: never a draft, the selection, or a run. Undoing back to what ran makes the run current again, since undo puts back the very project the run started from.

## A run, from click to chart

`OpenedProject` owns a run through `useProjectRun`, above the parts that show it: the run group (its controls, progress bar, status, and verdict), the inspector's explanation of it (`RunExplanation`), and the dock's Run overlay, with the totals and charts (`RunEvidence`). So all three read the same run, and showing Details, collapsing the inspector, or narrowing the window, which moves the run group, doesn't stop it. `useProjectRun` takes the picked workload's id from the screen's view state, resolves it against the project, and holds two hooks: `useSimulationRun`, which runs it, and `useRunFindings`, which reads it. Clicking Run makes an `AbortController`, calls `runSimulation.execute` with the workload, its signal, and an `onSnapshot` that appends each snapshot to state, then records how the run ended as a `RunPhase` (`running`, `finished`, `stopped`, `failed`). Each phase after `idle` is a `RanModel`: the workload, and the project as it was when Run was clicked, which is the run's copy ([run freshness](#run-freshness)). Stop, or leaving the screen, aborts the controller.

In the browser, the use case's runner is `WebWorkerSimulationRunner`. It starts a fresh Worker for each run, posts it the project, and passes each snapshot the Worker posts back to `onSnapshot`. Stopping terminates the Worker, so snapshots still queued are dropped:

```mermaid
sequenceDiagram
    actor User
    participant UI as OpenedProject, useSimulationRun (ui)
    participant UC as RunSimulation (application)
    participant WB as WebWorkerSimulationRunner (adapter)
    participant W as Web Worker
    participant E as Engine (domain)

    User->>UI: Click "Run"
    UI->>UC: execute({ project, workloadId, onSnapshot, stopSignal })
    UC->>WB: run({ request, onSnapshot, stopSignal }) via SimulationRunner port
    WB->>W: new Worker, then postMessage({ kind: "run", request })
    W->>E: simulateWithMetrics, seeded from the workload
    loop every simulated second
        E-->>W: metrics snapshot
        W-->>WB: postMessage({ kind: "snapshot" })
        WB-->>UI: onSnapshot(snapshot), appended to state
    end
    E-->>W: final results
    W-->>WB: postMessage({ kind: "finished", run })
    WB->>W: terminate()
    WB-->>UC: resolves finished
    UC-->>UI: finished, phase becomes "finished"
    Note over UI,W: If the stop signal fires first, the runner terminates the Worker at once<br/>and resolves stopped. Snapshots still queued are dropped.
```

From the snapshots so far, the run group draws a progress bar while the run goes, the inspector what the run means, and the dock's Run overlay the evidence: the totals, a timeline of the requests that succeeded and failed each second, and four more charts folded under "Charts" (`runCharts`). The timeline's lines are the requests chart's own series, so the two can't disagree. Findings and charts take far longer than a snapshot takes to arrive, so `useRunFindings` defers the run (its id, project copy, workload, and snapshots together, so the deferred value never mixes two runs) with `useDeferredValue`, and the totals and charts draw the same deferred run: React puts clicks such as Stop first and skips snapshots it falls behind on, while the progress bar stays current.

**What the run means.** `useRunFindings` calls `findRun` with the [default detectors](finding-detectors.md) on the run so far, as the CLI does, and the inspector shows the result as the run's explanation (`RunExplanation`, UX design §9): the verdict, **Why** (each finding, with its causes nested beneath it, numbered as the CLI numbers them), and **Try** (the fixes those findings suggest, each once: `suggestedFixes`). Its words come from the phrasebook in their long form, and `MessageText` turns a `Message` into text by the same rules as the CLI (`partText`). It is named from the run's own copy of the workload and project, so a rename since doesn't change it, and components show by name through the `nameComponents` use case. The run's status, in the run group, ends with the verdict's title so a screen reader hears it when the level changes, not on every snapshot; for a moment after a new run starts, the deferred run is still the one before, and the status leaves the title out until it catches up.

**The run group.** Beside Run it holds the workload picker, a verdict chip (`verdictChipOf` in `run-status.ts`, which reads the same phase, seconds, and verdict as the status text), and `RunStatus`, two visually hidden status regions mounted with the group: the run's state, then "Out of date". The chip is a button that selects the run, not a live region, because the status regions already announce the verdict. A stopped or failed run keeps its status text visible, because nothing else says it was stopped, or why it failed.

### Run freshness

A run keeps the model it ran ([ADR-0018](../adr/0018-tie-a-run-to-the-model-it-ran.md)). Its phase holds the project as it was when the run started; a project is never changed in place, so holding that object is the copy. Everything drawn from the run reads it: the findings and their wording, the totals, and the charts all take the `RunSoFar` that `useRunFindings` builds from the copy. So an old run reads as it did, a finding can name a component that's since been renamed or removed, and a run that's going when the project changes finishes with what it started with.

`useProjectRun` asks `runIsCurrent` ([`application/run-analysis/run-freshness.ts`](../../src/application/run-analysis/run-freshness.ts)) whether the copy still matches the project, and exposes the answer as `outOfDate`. The comparison is by content, not by a revision number, so changing a setting and changing it back makes the run current again. It counts the architecture (component names included), the workflows, and the workload that ran; the project's name and description, the other workloads, and the layout (which isn't part of a `Project`) don't count. Its table has a row for every field of `Project`, so a new field doesn't compile until it's placed on one side. When the run is out of date, the run group, the explanation, and the dock's Run overlay each say so, and the findings stay as they were.

### A workload that can't run

A project can be saved with run issues: a step that calls a removed component, say, or a workload whose mix is empty ([the two groups of checks](domain-model.md#validation-who-checks-what)). `useProjectRun` asks the `checkWorkloads` use case which workloads can run, once per change to the project, and exposes the answer as `checks`. The picker marks such a workload "(can't run yet)", Run is unusable while one is picked (`RunSimulation` refuses it anyway, as `cant-run`, if a run starts before the screen catches up), and the run group says why in a status region that's on the page from the start, so a saved change that stops the picked workload running is announced and the focus stays where the user was editing ([UX design §10](../design/user-experience.md#10-what-a-screen-reader-hears)). A step's issues also show on the step in its workflow's outline ([how an issue finds its step](workflow-editor.md#how-an-issue-finds-its-step)), and a workload's on its mix entries and profile rows ([how an issue finds its row](workload-editor.md#how-an-issue-finds-its-row)).

### Worked example

[`src/ui/traces/user-interface.test.tsx`](../../src/ui/traces/user-interface.test.tsx) renders the whole app the way `main.tsx` does and follows a user from a template to a finished run. It records each click, each use case call, and what the screen shows, in [`user-interface.txt`](../../src/ui/traces/user-interface.txt). `ui/` can't import adapters, so the test's runner stands in for the Worker runner and sends two snapshots itself; the Worker's side is tested in `src/adapters/simulation/`.

Opening the app loads both lists. Creating a project saves it, asks for persistent storage (the first create only), and reloads the list:

```text
App renders inside UseCasesProvider, as main.tsx does
  call     listTemplates.execute() → [sample]
  call     listProjects.execute() → []
  screen   projects screen: your projects, and the templates
  screen   breadcrumb "Projects"

User clicks "Create a project from Sample project"
  call     createProjectFromTemplate.execute("sample") → created project-1
  call     storagePersistence.request() → persisted
  call     listProjects.execute() → [project-1 "Sample project"]
  screen   the list now has "Sample project"
```

Running it: each snapshot moves the progress bar, the verdict, the totals, and every chart on by a second. The totals reconcile at every step: started = succeeded + failed + in progress.

```text
User clicks "Run"
  call     runSimulation.execute({ project: project-1, workloadId: "steady", onSnapshot, stopSignal })
  call     runner.run({ request: { project: project-1, workloadId: "steady" }, onSnapshot, stopSignal })
  screen   status "Running Steady… Healthy so far."

Worker posts the snapshot for 0–1000 ms
  screen   status "Running Steady… Healthy so far."
  screen   progress 1 of 2 simulated seconds
  screen   verdict "Healthy so far": "All 18 answered requests succeeded; 2 are in progress." 0 findings
  screen   requests (run totals): started 20 = succeeded 18 + failed 0 + in progress 2
  screen   chart "Requests that succeeded and failed, per second": 1 s of points
  screen   chart "Requests per second, all workflows": 1 s of points, folded
  screen   chart "Latency of successful requests, p99": 1 s of points, folded
  ...

Worker posts finished
  call     runSimulation.execute → finished
  screen   status "Finished Steady. Healthy."
```

If the flow changes, that test fails and the diff shows the new timeline. If the change is intended, run `npx vitest run src/ui/traces --update`, then update the excerpts on this page.

## How the dock shows a tab

The dock is a band under the canvas with a tab for each overlay: Library (the one place to add a component), Components, Workflows, and Workloads, always there, then Run once a run starts. The dock holds no state of its own. Which tab shows and whether it's folded are `ScreenState.dock`, and the transitions that change the selection change them too: `select` of a workload shows the Workloads tab, unfolded, and sets `ScreenState.openWorkloadId`, the workload open in it; `select` of a workflow or a step shows the Workflows tab and sets `openWorkflowId`; and `run` (Run, through `selecting.showRun`) and `select` of the run (a verdict) show the Run tab. The user's tab and Fold go through `show-tab`, `fold-dock`, and `unfold-dock`. Because one dispatch changes the selection, the tab, and the open item, the inspector's Details and the tab's editor draw in the same render. Only a workload's `select` sets `openWorkloadId`, and only a workflow's or a step's sets `openWorkflowId`, so each tab keeps what it has open as other things are selected and cleared (UX design §5, rule 3: selecting never changes the tab, except where the selection has a tab of its own). Each tab reads its id against the project each time, so once its item goes, by a remove or an undo, the tab opens nothing, and the state holds no project data.

Every panel stays mounted, the hidden ones `hidden`, and Fold hides the tab list without unmounting, so a draft, the run's charts, and the run group survive a tab switch or a fold. `Tabs` follows the WAI-ARIA tabs pattern, and gives its `beside` slot (Fold) and its `end` slot (the run group, or on a row of its own when it doesn't fit) a place in the focus order.

Worked example: a run has finished, the user has removed the workload Steady and switched the dock to Run, and now presses Undo. `useUndoRedo` asks `selectionAfterUndo`, which says to select what the undo brought back, Steady, so a workload is selected while the dock shows another tab.

```mermaid
sequenceDiagram
    participant undo as useUndoRedo
    participant selection as useSelection
    participant state as nextScreenState
    participant dock as Dock
    undo->>selection: select { kind: "workload", workloadId: "steady" }
    selection->>state: dispatch select
    state-->>selection: selection = Steady, inspector = "open", dock = { shown: "workloads", folded: false }, openWorkloadId = "steady"
    selection->>dock: selecting.dock, selecting.openWorkloadId
    dock-->>undo: tabs "Library", "Components", "Workflows", "Workloads", and "Run", Workloads shown, with Steady's editor
    Note over selection: the inspector's Details heading takes the focus
```

Then:

- **Run again.** `onRunStart` is `showRun`, so the dock shows Run, unfolded. The Workloads tab stays, with Steady open in it. The focus stays on Run.
- **× (or Escape).** The selection clears, so the inspector shows the overview. `clear` leaves `shown` and `openWorkloadId` as they were, so the dock still shows Steady's editor.
- **A component or an edge selected.** Neither has a tab, so `shown` and the folding stay as they were.
- **A remove, which leaves the dock as it is** (rule 2). The selection clears, and `useAddAndRemove` moves the focus to the first of the Components list or the workflow's or workload's Add button, its tab, or Unfold that is visible (`focusInDock`), and announces what went from a polite region that is always in the dock, since a live region in a hidden panel says nothing.

## How it's tested

UI tests start with `// @vitest-environment jsdom`, render with Testing Library, and call `cleanup` in `afterEach` (see [Tests](../contributing/testing.md)).

| Helper | Use it for |
|---|---|
| `fakeUseCases(overrides)` ([`app/testing/`](../../src/ui/app/testing/)) | A component that calls one or two use cases. Every call you don't override rejects, so an unexpected call fails the test |
| `inMemoryUseCases(templates)` | Following a user through several steps: the real project use cases over in-memory adapters |
| `new RunSimulation({ runner })` with a test runner | Run tests. `ManualSimulationRunner` ([`run/testing/`](../../src/ui/run/testing/)) sends snapshots and ends the run when the test says |
| `renderOpenedProject()` ([`project/testing/`](../../src/ui/project/testing/)) | A test of the whole project screen: renders `OpenedProject` with the sample project (or the one given), a `ManualSimulationRunner`, and a real `saveProject` that saves to the `projects` it returns, with readers for the top bar, the run group, and the banner; its `change(project)` hands the screen a changed project as opening it again would. Its siblings in `project/testing/` find a button where it shows (`revealButton`), read the dock's polite region, and add a component from the Library |
| `stubWindowWidth("wide" \| "narrow")` ([`shared/testing/`](../../src/ui/shared/testing/)) | Any test that renders `OpenedProject`, `ProjectScreen`, or `App`: jsdom lacks the `matchMedia` that `useWideWindow` reads. Undo it with `vi.unstubAllGlobals()` |
| `stubDiagramBrowserApis()` ([`diagram/testing/`](../../src/ui/diagram/testing/)) | Any test that renders a `Diagram`, `ProjectScreen`, or `App`: jsdom lacks the `ResizeObserver` and `DOMMatrixReadOnly` that React Flow needs. Undo it with `vi.unstubAllGlobals()` |

Keep logic out of components where you can: `diagramOf` and `runCharts` are plain functions with plain tests, and the component tests check what the user sees and can do. Counts the CLI report shows too, such as the run totals, come from [`application/run-analysis/`](../../src/application/run-analysis/) ([ADR-0013](../adr/0013-derive-run-results-in-application-run-analysis.md)).

## Adding to it

- **A new screen or panel:** a folder under `src/ui/`, reading use cases with `useUseCases()`. Load with `useLoad`, render results with `handleStatus`, and give the screen a `ScreenHeading`. Build it from `Panel`, `CardList`, and `Button`, and lay it out in its own CSS Module. A size the tokens don't have yet becomes a token.
- **A dock overlay:** add its key to `OverlayKey` (`project/screen/screen-state.ts`), then register it in `OVERLAYS` (`project/dock/overlays.ts`), which doesn't compile until you do: whether it has anything to show, its tab's label, and the component that draws it, from the live `OverlayProps`. Its place in `OVERLAYS` is its tab's place. If a selection or Run should show its tab, that's a change to their transitions in `nextScreenState`, with its test in the map.
- **A new chart:** add a `TimeSeriesContent` to `runCharts`. Keep every series present from the first snapshot, in a fixed order, so lines keep their colors as the run fills in. A line that means good or bad says `status: "ok"` or `"error"`, so color is never the only cue. A chart that needs something `TimeSeriesChart` can't draw gets a new prop in our own types, in `src/ui/charts/`.
- **A new color:** add a token named for its role to `tokens.css`, as `light-dark(<light>, <dark>)` with two `#rrggbb` values, and add it to `CONTRAST_RULES` in `theme/tokens.test.ts` with each background it sits on. A color that carries no information goes in `DECORATIVE` with the reason instead. The test fails until you do one or the other, and fails if a pair is below its WCAG ratio. It can't tell whether neighboring chart series stay distinct for color-blind readers: for a series color, run the palette validator from Claude Code's dataviz skill on all eight, in each theme, against `--color-surface`. Series colors are for graphics only, never text.
- **A new use case for the UI:** see [How a component reaches a use case](#how-a-component-reaches-a-use-case).
