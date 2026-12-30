# The Workflow Editor

How a workflow gets from the call tree in a project to what the screen shows, for maintainers new to the code. A workflow is the path one kind of request takes through the architecture ([UX design §7](../design/user-experience.md#7-workflows)). The dock's Workflows tab lists a project's workflows and shows the open one's steps as an outline, each step with its run issues under it; the canvas draws a selected workflow's path; the inspector edits the one thing selected. Steps take the same edits in the main tree and in async work ([the commands](#the-commands), [async work](#async-work)). [Changing it](#changing-it) says how to add a command. Read [the domain model](domain-model.md) and [the user interface](user-interface.md) first.

## Sections

Read this index, then only the section you need.

- [A workflow, three ways](#a-workflow-three-ways): the stored call tree, the outline, and the path on the diagram, for one example
- [How a step is addressed](#how-a-step-is-addressed): why a step is selected by its id, not its path
- [The parts](#the-parts): the components from UI to domain, in a diagram
- [Selecting a workflow or a step](#selecting-a-workflow-or-a-step): the Workflows tab, Details, focus, and undo
- [The path on the diagram](#the-path-on-the-diagram): what a workflow or step marks, and the call numbers
- [How an issue finds its step](#how-an-issue-finds-its-step): turning a run issue's path into a step
- [The commands](#the-commands): each workflow and step command, and what it changes
- [Adding a call](#adding-a-call): the outline's draft call
- [Adding a call from the canvas](#adding-a-call-from-the-canvas): the "+" on an arrow
- [Changing a step](#changing-a-step): the pickers, and what a change drops
- [A step's request settings](#a-steps-request-settings): per-request settings on a step
- [Authorizer steps](#authorizer-steps): what the details add to an authorizer, and where the choices come from
- [Async work](#async-work): an `enqueue` step's async slot, with a worked sequence
- [Removing a workflow](#removing-a-workflow): the confirmation, undo, and the workloads' mixes
- [When a new workflow exists](#when-a-new-workflow-exists): the draft that is never stored
- [Worked example](#worked-example): the tests that lay the editor's output out as text
- [Changing it](#changing-it): how to add a step command

## A workflow, three ways

The same workflow appears three ways on the screen, and this section answers "how does the tree on disk become what I see?" The example is Template B's "Create order", because it has both kinds of child: `calls`, made in order while the step holds its component, and `async` work, done later, when a queue's consumer takes the message.

**1. The stored call tree.** What `Workflow.root` holds, and the template's JSON: each step has an ID, a component's ID, and an action. A step's `calls` are its children; an `enqueue` may have one `async` child.

```mermaid
flowchart TB
    apiStep["create-order-api<br/>api · invoke"]
    fnStep["create-order-fn-api<br/>fn-api · invoke"]
    queueStep["create-order-orders-queue<br/>orders-queue · enqueue"]
    writerStep["create-order-fn-writer<br/>fn-writer · invoke"]
    dbStep["create-order-orders-db<br/>orders-db · write"]
    apiStep -->|calls| fnStep
    fnStep -->|calls| queueStep
    queueStep -.->|async| writerStep
    writerStep -->|calls| dbStep
```

**2. The outline in the Workflows tab.** Selecting the workflow opens its steps there, numbered, as `workflowDetails` builds them: each step named by its component's name and its action, never by an ID; its calls numbered under its own number; and an `enqueue`'s async work after its calls. Each line is a button that selects the step.

```text
1  API Gateway · invoke
   1.1  fn-api · invoke
        1.1.1  orders-queue · enqueue
               Async work, done when a consumer takes the message
               1.1.1.1  fn-writer · invoke
                        1.1.1.1.1  orders-db · write
```

**3. The path on the diagram.** Selecting the workflow highlights every component a step calls and every edge a call follows, async work included. Here that's the five components above and the four edges `api → fn-api`, `fn-api → orders-queue`, `orders-queue → fn-writer`, and `fn-writer → orders-db`; orders-read, which only "Get order" uses, isn't on it. Selecting the step `1.1.1.1  fn-writer · invoke` keeps the path and marks fn-writer and `orders-queue → fn-writer`, the edge the queue delivers its message along. [The path on the diagram](#the-path-on-the-diagram) says how.

[`workflowPathText`](../../src/application/details/workflow-path-text.ts) also writes a workflow's path as one line of text. No screen shows it (the Components tab replaced the "As text" panel that did), and the worked example's tests still use it: "Create order: API Gateway → fn-api → orders-queue (enqueue), then fn-writer → orders-db (write)." A workflow that branches gets a path per leaf, joined by semicolons.

## How a step is addressed

A step is named by its `id`, not by where it is in the tree ([ADR-0020](../adr/0020-give-workflow-steps-stable-ids.md)). A path such as `["workflows", 1, "root", "calls", 0]` shifts when an earlier sibling moves or goes, so a selection held as a path would jump to another step after an edit or an undo; an ID doesn't change. So a selected step is `{ kind: "step", workflowId, stepId }`, and the outline keeps each step's ID beside its number for selecting it, never for showing it. Run issues still carry paths, because they're worked out afresh from the project each time; [How an issue finds its step](#how-an-issue-finds-its-step) turns one into the step's ID.

The bundled templates' step IDs are readable (`create-order-fn-api`), but a copy of a template gets new ones from the `IdGenerator`, as a blank project's steps would. Nothing can come to depend on a template's IDs, and a test can't look up a copied step by one.

## The parts

How the pieces connect (the [legend](architecture-overview.md#the-system-at-a-glance) explains the colors):

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 320}}}%%
flowchart TB
    subgraph ui["ui/project/"]
        tab["<b>WorkflowsOverlay, WorkflowList, WorkflowOutline</b><br/>[Component: dock/]<br/>The Workflows tab: a row per workflow, with its problems, beside the open one's outline with its issues and edits"]:::component
        details["<b>SelectionDetails, SelectedStep, StepSettings</b><br/>[Component]<br/>The inspector: a workflow's name, Used by, and Remove; a step on its own, its request settings, and its Remove"]:::component
        list["<b>ArchitectureView</b><br/>[Component]<br/>The diagram's marks, and the arrows' offers"]:::component
        selecting["<b>useSelection</b><br/>[Component]<br/>The selection, the tab, and where the focus returns"]:::component
        undo["<b>useUndoRedo</b><br/>[Component]<br/>Moves the selection after an undo"]:::component
    end
    subgraph app["application/"]
        describeUc["<b>DescribeSelection</b><br/>[Component: use-cases/]<br/>Finds the workflow and the step"]:::component
        checkUc["<b>CheckWorkflows</b><br/>[Component: use-cases/]<br/>Each workflow's check, for the list"]:::component
        outline["<b>workflowDetails, stepDetails, usedByLine</b><br/>[Component: details/]<br/>The numbered outline, a step on its own, and their words"]:::component
        checks["<b>workflowRunChecks</b><br/>[Component: run-checks/]<br/>Each issue on its step; the count"]:::component
        phrases["<b>run-issue-phrases</b><br/>[Component: run-checks/]<br/>An issue's words, with the step as the subject"]:::component
        afterUndo["<b>selectionAfterUndo</b><br/>[Component: details/]<br/>Keeps a step while it's there"]:::component
        onDiagram["<b>selectionOnArchitecture</b><br/>[Component: details/]<br/>The path, and what a step marks"]:::component
        offers["<b>callOffersOf</b><br/>[Component: details/]<br/>The arrows that offer a call, and the steps each could go under"]:::component
        edits["<b>workflow-edits</b><br/>[Component: edits/]<br/>addCall, addAsyncWork, changeStep (drops what's under the step, and its settings), moveStep, removeStep (an async root empties its slot)"]:::component
        setting["<b>SetStepSetting, setStepSetting</b><br/>[Component: use-cases/, edits/]<br/>One request setting, checked by the type's schema; the default isn't stored"]:::component
    end
    diagram["<b>Diagram</b><br/>[ui/diagram/]"]:::external
    stepTree["<b>stepsOfWorkflow, stepAt, stepLinksOf</b><br/>[domain/model/step-tree.ts]"]:::external
    findIssues["<b>findRunIssues</b><br/>[domain/components/]"]:::external
    tab -->|"select(workflow), select(step)"| selecting
    tab -->|"execute({ project })"| checkUc
    tab & details -->|"execute({ project, selection })"| describeUc
    details -->|"selectWithin(caller)"| selecting
    details -->|"edit(command)"| setting
    describeUc --> outline
    describeUc & checkUc --> checks
    checks --> findIssues
    checks --> phrases
    describeUc & afterUndo & checks & onDiagram --> stepTree
    undo --> afterUndo
    tab & details -->|"edit(command)"| edits
    edits --> stepTree
    list --> onDiagram
    list -->|"useEdgeOffers"| offers
    offers --> stepTree
    list -->|"edit(command)"| edits
    list -->|"marks"| diagram
    style ui fill:none,stroke:#666,stroke-dasharray:5 5
    style app fill:none,stroke:#666,stroke-dasharray:5 5
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef external fill:#999,stroke:#6b6b6b,color:#fff
```

## Selecting a workflow or a step

- **The Workflows tab** lists the project's workflows in project order, each with its count of run issues, and shows the open workflow's outline. Selecting a workflow, or one of its steps, opens it there and shows the tab, unfolded (`ScreenState.openWorkflowId`, [the UI guide](user-interface.md#how-the-dock-shows-a-tab)). The tab keeps it open while anything else is selected, so the outline stays while you click the diagram's boxes.
- **Details.** (A workload's Details is [its own guide's](workload-editor.md); "Used by" names its workloads.) `DescribeSelection` answers a workflow with a `WorkflowDetails`: the name, the workloads whose mix has it, each with the workflow's share of that mix (`usedBy`, rounded by `mixShares` as the mix's rows are, so the two always agree), the outline, and the words of its Remove. It answers a step with a `StepDetails`: the step's line of the outline, its workflow, and how a request reaches it (`arrival`: the first step, called by a step along an edge, delivered by a queue, or "but fn-orders has no edge to orders-db"). It describes nothing for a workflow the project doesn't have, or a step that isn't in that workflow. A step whose component is gone reads "a removed component · read", since a component's ID is never shown.
- **Focus.** Selecting a workflow from its row moves the focus to the Details heading, as for a component. Selecting a step from its line in the outline leaves the focus on the line (`select(…, "none")`), since the outline is where you're working (UX design §5).
- **Undo and redo.** `selectionAfterUndo` keeps a selected workflow while the project still has it, and a selected step while its workflow still has a step with its ID, async work included; otherwise it clears the selection. It keeps them even through an undo that brings a component or an edge back, which would otherwise select what came back.

## The path on the diagram

A selected workflow's path, or a selected step's, is drawn on the diagram as the [M6 UX design's §4.1](https://github.com/alanbickel/wind-tunnel/blob/6ef2e1e9ace6a3cb9a419bc9187fa3c2b8869d38/docs/design/user-experience.md#41-selection) table says (M7's canvas adds to it: [UX design §5](../design/user-experience.md#5-selection-and-focus)). [`selectionOnArchitecture`](../../src/application/details/selection-on-architecture.ts) works out which parts, and `ArchitectureView` hands them to `Diagram` as its `marks`:

- **The path** is every component the workflow's steps call, and the edge each call follows, from its caller's component to its own; async work's edge runs from the queue to its consumer. `stepLinksOf` (in `step-tree.ts`) pairs each step with its caller. A step selection keeps its workflow's path.
- **A step** marks its component and the edge its call arrives on. The root step has no caller, since the user calls it, so it marks only its component.
- **Only what the architecture has.** A step whose component was removed marks nothing, and a call with no edge arrives on none; the outline says why ([How an issue finds its step](#how-an-issue-finds-its-step)).
- **Shape, not color alone.** A path's boxes and arrows are thick and accented, a selected step's mark is a bar and a thicker arrow, and everything off the path fades but stays selectable.
- **The calls are numbered.** [`callNumbersOf`](../../src/application/details/call-numbers.ts) numbers the selected workflow's calls from 1, in the order a request makes them: a step's calls in turn, each call's own calls before the next, and a step's async work after its calls. It's the order of `stepLinksOf`. Each number goes to the edge its call follows, and an edge several calls share lists each ("2, 6") in one label. A call with no edge shows no number, though it still uses one. Each number also carries its marks (`callNumbersOf` takes the registry, through `DescribeSelection.callNumbers`): a shield, named "authorizer", beside an authorizer step's number, and after it a chip with an invoked authorizer's cache word in lower case ("cache 120 s"); a step its caller checks has the shield only. A shared edge's label keeps each number's own marks ([`CallNumbersLabel`](../../src/ui/diagram/CallNumbersLabel.tsx)).

## How an issue finds its step

A run issue names where it is by a path into the project, not by a step's ID ([How a step is addressed](#how-a-step-is-addressed)): `findStepIssues` walks each workflow's tree and records the path it took. [`workflowRunChecks`](../../src/application/run-checks/workflow-run-checks.ts) turns each issue back into its step, so the outline can show it there:

```mermaid
flowchart TB
    removed["orders-db is removed<br/>(its steps stay)"]
    walk["<b>findStepIssues</b> walks Get order<br/>unknown-component at<br/>workflows, 0, root, calls, 0, calls, 0, componentId"]
    trim["<b>stepPathOf</b>: is the path to the step,<br/>or to one of its fields?"]
    walkBack["<b>stepAt</b> follows root, calls 0, calls 0<br/>and stops at componentId"]
    stepId["the step's ID: get-order-orders-db"]
    words["<b>stepIssueOnStep</b><br/>This step calls a component that<br/>isn't in the architecture any more."]
    outlineLine["the outline: under 1.1.1 a removed component · read"]
    count["the list: Get order · 1 problem"]
    removed --> walk --> trim --> walkBack --> stepId --> outlineLine
    walk --> words --> outlineLine
    walk --> count
```

- **`stepAt`** ([`step-tree.ts`](../../src/domain/model/step-tree.ts)) follows `calls` and an index, or `async`, as far as the path goes, and stops at anything else: a path that runs on into the step's `componentId` or `action` names that step.
- **A path that ends in `async` is the one that needs care.** It's the async work's own path, so a missing edge from a queue to its consumer, whose path is to the step called, lands on the consumer. But the two issues about a step's async work itself (`async-not-on-enqueue`, `async-not-delivered`) name the step's `async` field too, so `stepPathOf` drops that last part first, by a table keyed by the issue's kind: they land on the step that has the async work.
- **The words** come from the same phrasebook as the top bar's, with the step as the subject. They name components by name and never show an ID; a removed component has no name to give, so the step says only that it's gone.
- **The count** is one per issue, so a step with two issues counts twice, and it matches the sentences under the steps.
- **On the canvas**, with the workflow selected, the same per-step issues become a ▲: `callNumbersOf` puts one beside the number on the arrow of a call that has an issue, and `boxProblemsOf` puts one on the corner of the box of a step with no arrow to carry it (the root step, or a call or async work whose edge is gone), one per box, naming each step by its outline number. A step whose component is gone has no box, so only the outline shows its issue. The Components tab says the same in words.
- **The fixes** are a table keyed by the issue's kind (`STEP_ISSUE_FIXES` in `step-issue-fixes.ts`), so each authorizer or cache issue sits beside a button in the outline and the inspector: `makeAuthorizer` for `authorizer-not-first`, `makeOrdinaryCall` for `authorizer-not-a-call` and `not-an-authorizer`, and `removeStepCache` for the three cache issues that have no field to correct them in. `invalid-cache-settings` has no button on an authorizer step whose Cache section is editable, since the field there fixes it. A button runs through `useStepEdits.fixIssue` as one undo step, and the focus then goes to the step's button. A test lists every issue kind, so a new one needs a decided fix.

## The commands

Each edit to a workflow is a command in [`workflow-edits.ts`](../../src/application/edits/workflow-edits.ts), a plain function from record to record that [the user interface guide](user-interface.md#editing-and-saving) describes. Each does the whole change, so it's one undo step, and returns the very record it was given when there's nothing to do. None adds an edge: edges belong to the architecture, so a step command goes only along an edge that's there (`hasEdgeBetween`, in [`edge-edits.ts`](../../src/application/edits/edge-edits.ts), [ADR-0019's addendum](../adr/0019-edit-projects-with-commands-and-save-each-change.md)), and an edge is drawn on the diagram or with "Connect to…" as its own undo step. The doc comments hold each command's cases; this is what each changes in the record, and what it leaves alone.

| Command | Changes in the record |
|---|---|
| `renameWorkflow` | The workflow's `name`; its id, steps, and the workloads' mixes stay. The field checks the name first (`checkWorkflowName`): not empty, and not another workflow's, ignoring case and surrounding spaces |
| `addWorkflow` | A workflow after the others, with a root step that has the given component and action, and no calls. It's added only once the first step is complete ([When a new workflow exists](#when-a-new-workflow-exists)) |
| `removeWorkflow` | The workflow, and its entry in every workload's mix, so no mix names a workflow the project doesn't have. The architecture and other workflows stay |
| `addCall` | A new step as the last of a step's `calls`, along an edge that's there. The step can be any step, in the main tree or in async work |
| `addAsyncWork` | The `async` of an `enqueue` step that has none, along the queue's edge to the consumer |
| `changeStep` | A step's `componentId` and `action`, together. The step keeps its id and loses everything under it, `calls` and `async` alike, and its request `settings`, whatever changed: what's under a step belongs to what it was. A step changed to `enqueue` has an empty async slot. The root has no caller, so it may change to any component; a step whose edge has since gone may still change its action |
| `setStepSetting` | One of a step's request `settings`, by its key; the default removes the key, and the step loses `settings` when none is left ([ADR-0024](../adr/0024-carry-request-settings-on-the-step.md) decision 2). Unlike the others, it checks the value with the type's schema for the step's action, since settings that don't fit are a run issue, not a save error, so it takes the registry and the screen runs it through the `SetStepSetting` use case |
| `addAuthorizer` | A new step as the **first** of a step's `calls`, along an edge that's there, with `role: "authorizer"` and the action its type declares for an authorizer ([ADR-0029](../adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md)). It gets `cache: { ownerId }`, the caller's component, when the caller's type declares `caches` and the authorizer isn't `checkedByCaller`. Like `setStepSetting`, the three authorizer commands read the types, so the screen runs them through the `AuthorizerEdits` use case, which also offers the components that can authorize a step |
| `makeAuthorizer` | One of a step's calls moves first among its siblings, with what's under it, and gets the role, and a `cache` on `addAuthorizer`'s terms if it has none. Its action, request `settings`, `calls`, and `async` stay. It's the fix for `authorizer-not-first` |
| `makeOrdinaryCall` | The step's `role` and `cache`, together: an ordinary call isn't offered a cache. Its place and everything else stay |
| `addStepCache` | `cache: { ownerId }` on a step that has none, so it follows the owner type's defaults ([ADR-0028](../adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md)); the record as it was for a step that's guarded already |
| `removeStepCache` | The step's `cache`, settings and all; every other field stays. The record as it was for a step with none. It's the fix a screen offers for a guard that doesn't belong |
| `setCacheSetting` | One of a step's cache settings, `ttlSeconds` or `hitRatio`, by key; the owner type's default removes the key (decision 3.3), and the cache keeps its `ownerId` when none is left. Like `setStepSetting`, it checks the value, with the owner type's cache schema, and returns the record as it was for one it refuses, so the screen runs it through the `SetCacheSetting` use case |
| `moveStep` | One step's place among its siblings, its calls and async work with it: its caller's `calls` swap two entries. A workflow's first step, or an async root (its slot's only step), has no siblings and doesn't move |
| `removeStep` | The step, and every step under it, async work included. A caller left with no calls loses its `calls` field. Removing an async root leaves its queue's slot empty: the queue's `async` goes and its `calls` stay. A workflow's first step doesn't go |

Renaming a workflow, adding or removing one, adding, moving, or removing a step, and giving a step the authorizer role or taking it away all make the run on screen out of date, because workflows are part of what ran ([ADR-0018](../adr/0018-tie-a-run-to-the-model-it-ran.md)); renaming the project doesn't.

### Moving and removing a step

Both commands work by the step's id, on the workflow they're given, and both find the step that holds it (`holderOf`, which searches `calls` and `async`: for an async root it's the queue). The edges never change: after a remove, the Details of an edge no step uses say so. The [worked example](#editing-it) runs them.

The words come from `describeSelection`, not the UI: each `OutlineStep` has `editing`, which says whether its Move up and Move down are usable, who its caller is, and what Remove asks (`stepRemovalText`; nothing for a step with nothing under it, which goes at once). The workflow's first step has no `editing`, so no buttons. An async root has Remove but no Move, and its `editing` names its queue as its caller and as the step whose slot a remove empties (`emptiesSlotOf`).

- **The focus.** A move leaves it on the button pressed: React puts the focus back on an element it moved, as long as the step's key is its id, so a step keyed by its place would leave it on its neighbour's. A move that can't go that way is `aria-disabled`, not `disabled`, so the focus can stay. A remove takes the step's buttons away, so `useFocusAfterRedraw` puts the focus on the caller's step button once the outline has drawn again.

## Adding a call

Under each step's calls, "Add a call from …" opens a draft call: a component picker, and once a component is chosen, an action picker. Like a new workflow's first step, the draft lives only in the UI (`AddCall`, local state), so nothing is stored until both are chosen, and Escape drops it and saves nothing. A component whose type accepts one action has it chosen already, so choosing the component saves the call.

`NewCall` (a use case, since the id comes from the `IdGenerator` port) says what the draft needs: an id for the call, and the components to offer: only those the caller has an edge to, in edge order (`callChoices`), since a call never adds an edge. A caller with none to offer says to connect it first. The draft reads it again whenever the project changes, so an Undo that takes a component or an edge away takes it from the picker.

On save, `useStepEdits` runs `addCall` through `edit` (one undo step, described "Add a call from API Gateway to orders-db"), selects the new step, and announces it. The new step is selected by id, so an Undo that takes it away clears the selection (`selectionAfterUndo`); the edge it went along stays, because it was drawn by a step of its own.

## Adding a call from the canvas

With a workflow, or one of its steps, selected, each arrow leaving a box in the workflow's path has a "+" button. It's the canvas's way to do what "Add a call from …" does in the outline, and it calls the same `addCall`, so it's the same undo step and announcement, and it never adds an edge. The outline stays the keyboard's full way to do it.

- **Which arrows offer.** [`callOffersOf`](../../src/application/details/call-offers.ts) lists each arrow whose source is a box some step of the selected workflow can take a call under, as the outline's "Add a call from …" says: not an `enqueue`, not a step whose component is gone. Arrows the path already uses offer too, since a step can call the same component twice. An `enqueue` with an empty async slot offers the async work, which runs `addAsyncWork`.
- **The button** is drawn by React Flow's label layer ([`OfferEdge`](../../src/ui/diagram/OfferEdge.tsx)); a click on it must not reach the canvas, which would clear the selection.
- **Which step gets the call.** The selected step, if it's on the arrow's source box; otherwise the only step there. If the box is in the path more than once and none of its steps is selected, a popover ([`OfferQuestionForm`](../../src/ui/project/OfferQuestionForm.tsx)) asks "Under step". It also asks for the action, but only when the target accepts several (RDS takes `read` and `write`). A change to the selection or the project while it's open closes it, since its answer would save under the old offer.
- **Add as an authorizer.** When the target's type can authorize and the step has no authorizer step yet (`AuthorizerEdits.choices` says), the popover opens even for one action and asks "Add as": the caller's authorizer, which goes first, or a call, which goes last. Choosing the authorizer runs `addAuthorizer` through `useStepEdits`, as the outline's does, so it's the same undo step and announcement; it asks no action, since the type declares it.

## Changing a step

Selecting a step puts two pickers under its line, Component and Action, showing what it is now (`ChangeStep`). Choosing an action saves at once. Choosing a component saves at once if its type accepts the step's action, or accepts only one action, which the step takes; otherwise the component waits as a draft, in the UI only, until an action is chosen: a step is never saved without both. A step whose action its component doesn't accept (the run issue `action-not-accepted`) shows an empty action picker, since the picker never shows an action it can't offer.

`ChangeStep` (a use case) says what the pickers need, with the components to offer from the same `callChoices` that `NewCall` uses (the caller's neighbours, plus the step's own component if its edge has gone, so the picker shows what the step is; for the root, every component), and how many steps are under the step.

- **A change drops what's under the step, after asking.** Any change to a step's component or action drops every step under it, calls and async work, so when `stepsBelow` isn't 0 the pickers hold the change and ask first, as a remove does (`RemoveConfirmation`). A step with nothing under it changes at once. A step's request settings go without a question, since they're a few values and one undo brings them back ([ADR-0024](../adr/0024-carry-request-settings-on-the-step.md) decision 5). Undo's name and the announcement say what went. An `enqueue` offers no "Add a call": its follow-up work is its async work (a stored project with such calls still opens).
- **Changing an `enqueue` back to a `write`** removes the async root and everything under it, and keeps all the edges: the ones no step uses now say so in their Details.
- **The selection** stays on the step, whose id doesn't change; so does the focus, which stays on the picker.

## A step's request settings

A step can tell the component it calls about this request, for its action: an item's size, say ([request settings](component-definitions.md#request-settings), [ADR-0024](../adr/0024-carry-request-settings-on-the-step.md)). When a step is selected, its Details lists them under "Request settings", if its action takes any, through the same `Setting` fields as a component's. The words come from the type's descriptors, its `requestFields` for the action, beside its config's in [`application/details/fields/`](../../src/application/details/fields/) (`requestSettingDetails`).

- **A step stores only what it sets.** A setting it doesn't set shows the type's default, from its schema. Reset to default saves the default, which `setStepSetting` stores as no value, so the step follows the default again; typing the default does the same.
- **What drops them.** Changing the step's component or action drops its settings ([changing a step](#changing-a-step)). Removing its component leaves them, unchecked, until the step changes or goes.
- **Which types take them** is whichever declare `requestFields` (see [`application/details/fields/`](../../src/application/details/fields/)). The UI tests use the test item store, through `itemStoreUseCases` in `application/testing/`, so they don't depend on an AWS type's settings.

A step with a `cache` also has a **Cache section** after its Role (`cacheSection` in [`cache-details.ts`](../../src/application/details/cache-details.ts), `StepCache` in the UI). The cache stores only what it sets, as a request setting does ([ADR-0028](../adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md)): the TTL, whose range and default are the owner type's (`cacheTtlRange`, read from the type's `caches` declaration), and the expected hit ratio, whose range comes from the engine. The hit ratio is typed in percent and stored as a fraction (`storedCacheValue`), and its field refuses 100% with the reason, through the range's `belowMax`. Only an invoked authorizer step's section is editable, through `setCacheSetting`; any other step's shows the cache read-only, and the owner's inspector lists the steps it guards (`guardedSteps`). A step's cache issues and their fix, Remove the cache, stay with the step's other issues.

## Authorizer steps

An authorizer step is a calling component's first call, with the role `authorizer` ([ADR-0029](../adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md), [UX §7](../design/user-experience.md#authorizers)). It's edited as any step is; the details add its words, and where they come from is the types' `authorizer` declaration, which the UI can't read, so `workflowDetails` and `stepDetails` take the registry (optional: `callOffersOf` doesn't need the words).

- **The outline step** gains `tags` ("Authorizer", then its cache's word from `cacheWord`: "Cache off", "No hit ratio", "Cache 120 s"; "Authorizer, checked by API Gateway" for a type that's `checkedByCaller`, which has no cache), `spokenName` (the button's name for a screen reader, which replaces its text), and `addAuthorizerLabel`. All come from [`authorizer-words.ts`](../../src/application/details/authorizer-words.ts) and `outlineOf`.
- **Where the choices come from.** `addAuthorizerLabel` is set where `AuthorizerEdits.choices` has a component, so the offer and the picker read the same list. The outline's `AddAuthorizer` calls `choices` again for its picker and saves at once when there's one. Each choice says whether the caller's cache comes with it (`cached`), for the announcement.
- **The Role section.** `StepDetails.role` is a sentence and at most one `RoleAction` (Make it the authorizer, Make it an ordinary call), each with its Undo name and announcement, so the UI only runs the command (`useStepEdits`' `changeRole`). A call is offered the role only when its type's authorizer is invoked, its action is the type's authorizer action, and its caller has none.
- **A change that drops the role** says so: `ChangeStepStart` carries `authorizerOf` and `hasCache` for `changeStepText`.

## Async work

An `enqueue` step with no async work shows its slot (`OutlineStep.asyncSlot`, derived from the step: an empty slot is stored as no `async`) and a button to add some. The button opens the same draft as "Add a call" (`AddCall`, over the same `NewCall` use case, with the queue as the caller), and once a component and an action are chosen `useStepEdits` hands `addAsyncWork` to `edit` and selects the new step. The draft offers only the consumers the queue has an edge to.

- **The async root's line** has Remove and the pickers that change it, but no Move.
- **Remove** on the async root leaves the slot empty and takes no edge; the selection and the focus go to the queue step, whose slot's button is now there.
- **A chain of queues** works: an `enqueue` under async work gets a slot like any other.
- **A stored project's issues** (`async-not-on-enqueue`, `async-not-delivered`) show on the step that has the async work. Remove on the root, or changing the step's action, fixes them.

The sketch's first two steps, as one flow. Each edge is drawn first, with "Connect to…" or a drag, as its own undo step, and each command then goes along it:

```mermaid
sequenceDiagram
    actor User
    participant O as WorkflowOutline (ui)
    participant S as useStepEdits (ui)
    participant C as changeStep, addAsyncWork (application)
    participant E as useProjectEdits (ui)
    participant D as Diagram, Details
    User->>E: draws fn-orders → orders-queue
    User->>O: picks orders-queue for orders-db · write
    O->>S: change(step, orders-queue · enqueue)
    S->>E: edit(changeStep), described "Change orders-db · write to orders-queue · enqueue"
    E->>C: changeStep along the edge fn-orders → orders-queue, and the step's async slot is empty
    S->>D: announce "Changed … It has no async work yet."
    User->>E: draws orders-queue → fn-writer
    User->>O: "Add async work…", picks fn-writer, picks invoke
    O->>S: addAsync({ callerStepId, start, choice, action })
    S->>E: edit(addAsyncWork), described "Add async work from orders-queue to fn-writer"
    E->>C: addAsyncWork sets the queue's async step, along orders-queue → fn-writer
    E-->>D: the outline shows fn-writer, selected
    S->>D: announce "Added async work from orders-queue to fn-writer."
    User->>E: Undo: one step takes back the async work, and the edge stays
```

[`async-work-sequence.test.ts`](../../src/adapters/templates/details/async-work-sequence.test.ts) builds [M6 UX design §2.6's sketch](https://github.com/alanbickel/wind-tunnel/blob/6ef2e1e9ace6a3cb9a419bc9187fa3c2b8869d38/docs/design/user-experience.md#26-sketch-put-a-queue-in-front-of-a-slow-component) in a copy of Template A, through the same edit history the screen keeps, and writes each stage to [`async-work-sequence.txt`](../../src/adapters/templates/details/async-work-sequence.txt): three edges, each drawn before the step that goes along it, then each undone in turn, and the announcement of each. It also checks that the result has no run issues and that a run of it delivers messages. If a stage changes, run `npx vitest run src/adapters/templates/details --update` and read the diff.

## Removing a workflow

Remove, in the inspector's header, asks first, and warns when workloads run the workflow: "Lunch rush and Steady day run it; it leaves their mixes." (`workflowRemovalText`, from `describeSelection`). Then `useAddAndRemove` runs `removeWorkflow` through `edit`, clears the selection, and puts the focus on "Add workflow" (`focusInDock`); a remove never changes the tab or unfolds the dock, and its announcement comes from the dock's polite region, which is on the page from the start (a region inside a hidden tab might not be announced).

- **Undo** puts back the workflow at its place and the mix entries in one step, because the history keeps the record from before.
- **A workload's mix** loses the entry, which [the workload editor](workload-editor.md#a-workload-three-ways) shows as the mix without it; a workload left with no entry has an empty mix, and can't run: "The mix has no workflows."

## When a new workflow exists

A workflow is stored with a root step, and a step names a component, so a workflow can't be stored before its first step's component is chosen. "Add workflow" therefore opens a *draft*, which lives only in the UI. It's a selection, `{ kind: "new-workflow" }`, so selecting anything else replaces it in the same update, and it's never saved because no selection is.

```mermaid
stateDiagram-v2
    [*] --> Draft: Add workflow
    Draft: Draft, not stored
    Draft: name "workflow-1" selected, empty first step
    Draft --> ComponentChosen: choose a component
    ComponentChosen --> ActionChosen: choose an action
    Draft --> ActionChosen: choose a component with one action
    ActionChosen --> Saved: the name passes its check
    ActionChosen --> ActionChosen: the name fails; saves when it passes
    Saved: Saved and selected
    Saved: one command, one undo step
    Draft --> NothingSaved: Escape, or select something else
    ComponentChosen --> NothingSaved: Escape, or select something else
    ActionChosen --> NothingSaved: Escape, or select something else
    NothingSaved --> [*]
    Saved --> [*]
```

- **What starts it.** `NewWorkflow` (a use case, since the ids come from the `IdGenerator` port) returns the workflow's id and its root step's, the first free name (`newWorkflowName`, which compares names as `checkWorkflowName` does, so the suggestion passes), and every component with the actions its type accepts. `NewWorkflowDetails` reads the ids and the name once when the draft opens, so they belong to the draft, and reads the components again whenever the project changes: Undo and Redo stay usable under a draft, and a step must call a component that is there.
- **What saves it.** The draft saves when the name passes `checkWorkflowName` and the step has a component and an action. Checks run when a picker changes and when the name field commits (Enter, or leaving it), so a draft whose name was wrong saves once the name is fixed. Saving hands `addWorkflow` to `edit` and selects the workflow with `selectWithin`, in the same event; no effect watches for it.
- **What drops it.** Escape, or selecting anything else, unmounts the draft: nothing was saved, and there's no undo step. A browser fires `blur` on the name field as it's removed, which would commit a draft that Escape meant to drop (or commit one that has just saved); jsdom doesn't, so no ordinary test catches it. A ref that Escape and the save set, and the commit checks, guards it.

## Worked example

Two tests lay out the editor's output as text, so a change to an outline, a path line, or an edit's effect shows up as a diff. Each lives beside the templates, since `application/` can't import them. If a stage changes and the change is intended, run `npx vitest run src/adapters/templates/details --update` and read the diff.

- [`workflow-outlines.test.ts`](../../src/adapters/templates/details/workflow-outlines.test.ts) describes each template's workflows with `DescribeSelection` and lays them out as the screen does (the inspector's "Used by" line, then the Workflows tab's outline), each followed by its `workflowPathText` line, in [`workflow-outlines.txt`](../../src/adapters/templates/details/workflow-outlines.txt). Template B's "Create order" is the outline and path line in [A workflow, three ways](#a-workflow-three-ways).

### Editing it

[`workflow-edit-sequence.test.ts`](../../src/adapters/templates/details/workflow-edit-sequence.test.ts) runs the step commands on Template A's "Create order", with a `read` added before its `write`, through the same edit history the screen keeps, and writes each stage's outline and path line to [`workflow-edit-sequence.txt`](../../src/adapters/templates/details/workflow-edit-sequence.txt). The test also checks that no move or remove touches an edge, that adding a call, or changing it, along an edge adds none, and that each undo gives back the very record from before.

## Changing it

To add a step command (say, `duplicateStep`), in the order a reviewer will read it:

1. **The command**, in [`workflow-edits.ts`](../../src/application/edits/workflow-edits.ts): a plain function from record to record that takes its step by id, like `moveStep`, with the properties [the commands](#the-commands) lists. `moveStep` and `removeStep` share `changeCallsHolding`, which finds the step that holds an id among its calls and swaps in the calls `change` returns; a command that changes one step's calls should use it, and one that changes a step in place can use `mapSteps` ([`step-tree.ts`](../../src/domain/model/step-tree.ts)).
2. **Its words**, in `application/details/`, not the UI: what the outline needs to offer it (`StepEditing`, built by `stepEditing` in `workflow-details.ts`), and a confirmation's question if it takes something with it (`removal-text.ts`, beside `stepRemovalText`). The undo name is the command's `describe`, in `useStepEdits`: the verb, then the step as the outline labels it, "Move orders-db · read up".
3. **The button**, in `WorkflowOutline`, calling the command through `useStepEdits`, which saves it, selects what should be selected, and announces it. Make a button that can be unusable `aria-disabled` (the `Button`'s `usable`), and say where the focus goes.
4. **Tests**, each with a `// Fails if` comment you've watched go red: the command in `workflow-edits.test.ts` (or its own file, as `addCall`'s is); its words in `workflow-details.test.ts` or `removal-text.test.ts`; the screen in `OpenedProject.step-edits.test.tsx`; and a stage in the edit sequence above. Update the commands table.

A new step *action* or component type needs nothing from the editor: its pickers read the registry's `actions`, so a type that accepts a new action offers it as soon as it's registered ([adding a component type](../../CONTRIBUTING.md#adding-a-component-type)). `changeStep` rebuilds a changed step from its id, component and action, so a field added to `Step` that belongs to the step itself must be named there (see [Gotchas](../../CONTRIBUTING.md#gotchas)). A type that declares request settings needs nothing beyond its descriptors' `requestFields`.
