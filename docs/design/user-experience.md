# User experience

Wind Tunnel exists so a developer can describe their own system, run real-world traffic through it, and learn *why* it behaves as it does. This page is the design of the project screen, where all of that happens: what it's for, how it looks, the rules every part of it follows, and the reasons behind them. It's written for a person deciding what to build or changing what's there.

**Status.** M7 ("Canvas-first", [#188](https://github.com/alanbickel/wind-tunnel/issues/188)) rebuilds the screen around the diagram. Today's screen has the shell (item 2, [#190](https://github.com/alanbickel/wind-tunnel/issues/190)): one top bar, the full-bleed canvas, the inspector in a full-height column beside it, one surface that explains the run with Why and Try ([#242](https://github.com/alanbickel/wind-tunnel/issues/242)), and the dock under them, whose Run overlay holds the totals and charts ([#241](https://github.com/alanbickel/wind-tunnel/issues/241)), and the timeline, with the charts folded behind it ([#237](https://github.com/alanbickel/wind-tunnel/issues/237)); the later items are still to come. §2 and §5 were rewritten for [#246](https://github.com/alanbickel/wind-tunnel/issues/246) (2026-11-15): one job per region, and a map of the screen's states. #246 is built, down to the canvas saying how to connect ([#274](https://github.com/alanbickel/wind-tunnel/issues/274)). The [user interface guide](../architecture/user-interface.md) describes the code as it is; this page describes where it's going, and [§11](#11-how-m7-builds-it) says in what order. The rules in §3 to §6 hold on both screens.

**What isn't here.** Exact wording of messages, the list of edit commands, and the field-by-field data each step needs. Those live in the code and its tests, and, for work not built yet, in the issue that builds it. The M6 version of this page, which went through every journey step by step and is still cited by the M6 Roadmap items and ADRs 0010, 0018, 0019, and 0021, is [kept at its last commit](https://github.com/alanbickel/wind-tunnel/blob/6ef2e1e9ace6a3cb9a419bc9187fa3c2b8869d38/docs/design/user-experience.md). A `§x.y` in a code comment, a test, or a guide is a section of that M6 version.

## 1. The modeling loop

Modeling is a loop, and a user goes round it many times in a sitting. **Describe** part of your system: a component and its settings, the path a request takes, the traffic it faces. **Check** that Wind Tunnel's picture matches the one in your head. **Run** it, and read what broke, where, and why. Then change something and go round again.

The loop is only as fast as its slowest step, so no step needs a reload, a separate screen, or a Save button. A feature that doesn't help one of the three steps waits.

## 2. The screen

![The project screen after a run: a top bar with only the project and Undo and Redo, the canvas with status badges on each box, the inspector explaining the run in a full-height column, and the dock's Run tab with the run group at the end of its tab strip](mocks/project-screen-after-run.png)

*Sketch: [`mocks/project-screen.html`](mocks/project-screen.html) has the screen in each state of [§5](#5-selection-and-focus)'s map.*

The canvas fills the window. Around it are five regions, and each has one job:

- **The top bar** says where you are: the project's name (rename it there) after the breadcrumbs, Undo and Redo, and the ⋯ menu (the theme). Nothing about the run.
- **The banner**, under the top bar, is there only while something affects the whole project: a save that failed, with "Try again", or storage the browser may clear. A problem with one part of the project shows on that part instead (§3, principle 5).
- **The rail**, on the canvas's left edge, holds the canvas's view: zoom in, zoom out, and fit. Nothing else floats over the canvas.
- **The inspector** is a full-height column on the right, beside the canvas and the dock. It shows the selected thing, and with nothing selected, the project's overview ([§5](#5-selection-and-focus)). It collapses to a strip, and only the user collapses it.
- **The dock**, under the canvas, holds the project's lists and editors, and the run, in five tabs, in the order you go round the modeling loop: **Library** (the component types, to add one), **Components**, **Workflows**, **Workloads**, and **Run**. At the right end of its tab strip is the **run group**: the workload Run runs, Run and Stop (two buttons, so a late click on Stop can't start the next run), and the verdict ("Failing · 43.7%"). The dock folds down to its tab strip, and the run group stays.
- **The canvas** is your system: a box per component, an arrow per edge ([§4](#4-the-canvas)).

**Why one job per region.** Before [#246](https://github.com/alanbickel/wind-tunnel/issues/246), the run showed in two places (its explanation in the inspector, its totals in the dock), a workload opened from three, workflows were picked from two, four controls each closed a panel their own way, and opening a workload in the dock folded the inspector away. Each was reasonable alone; together you couldn't predict what a click would change. With one job each, what you're looking at depends only on what you chose, and §5 says how.

**Why the run's controls are in the dock.** Choosing a workload, editing it, and running it are one task, so they're in one place: the workload you pick in the Workloads tab is the one the run group names, beside Run. The run group stays when the dock folds, so Run and the verdict are always on screen.

**Why canvas-first.** The diagram is the user's system, the thing being built, and it's where an explanation lands best: "orders-db refused" means most on the orders-db box. On M6's screen the diagram has about a sixth of the window and says nothing after a run. [IcePanel](https://icepanel.io/) is the model for how this should feel: a full-bleed canvas, quiet chrome, and editing done on the picture rather than in forms.

**Window sizes.** The screen has two layouts, and `--breakpoint-wide` (64rem, 1024 px at the default text size) divides them ([#245](https://github.com/alanbickel/wind-tunnel/issues/245)):

- **Wide windows always fit the window.** The page never scrolls; the inspector's content and the dock's shown tab each scroll inside themselves. The top bar is one row. The dock takes at most half the canvas's column, and the canvas the rest. In the dock's tab strip, Fold sits right after the tabs, and the run group follows on the same row where it fits. Where it doesn't, it takes a row of its own under them, whole, wrapping only where it must: at 1024 px the verdict goes under Run and Stop. Folded, the dock is one row: Unfold, then the run group.
- **Narrow windows stack, and the page scrolls.** The canvas keeps a fixed height at the top, and the inspector and the dock become full-width sections below it, in that order. The dock is at most three quarters of the window tall, its shown tab scrolling inside it, so a long tab such as the run's charts doesn't make the page many windows tall. The top bar stays at the window's top as the page scrolls under it, and the run group moves into it, whole, on a row of its own under the bar's first, so Run is never scrolled out of sight. Selecting still moves the focus to the inspector's heading, so nothing opens out of sight.

**Resizing.** Everything reflows as the window changes size, and as the inspector collapses or the dock folds; the layout depends only on the window's size now, never on the size it had. The diagram fits its boxes to the canvas, clear of the rail, at most at their own size. It fits again whenever the canvas changes size, until you pan or zoom (by dragging, the wheel, or the rail's zoom buttons): from then on your view stays until you press Fit, after which it fits on each resize again.

## 3. Principles

Every part of the screen follows these. When a new feature seems to need an exception, that's a design question for the maintainer, not a local choice.

1. **The picture explains the run.** A run's results appear on the things they're about: a badge on the box, the finding beside it. Charts and tables are the evidence, a click away, not the first thing you read.
2. **One selection.** The screen has one selected thing or none, and every part reads the same one ([§5](#5-selection-and-focus)).
3. **Everything by keyboard, everything as text.** Whatever you can do by dragging on the canvas, you can do with a button and the keyboard, and whatever the canvas shows has a text version: the Components tab's lists, a workflow's outline, a profile's table. The canvas is the fast path, never the only one.
4. **Changes save as you make them, and each one can be undone** ([§6](#6-editing-and-saving)).
5. **Problems show where they are, and stop only what they break.** A workflow step that calls a removed component is marked on the step, counted on its workflow, and stops runs of the workloads that use it. Nothing else stops.
6. **Quiet by default.** Help, defaults, and their evidence are there on demand (an info control beside a setting), not printed under every field. Only the thing that needs attention gets color.
7. **One home, one meaning.** Each thing is reached from one place (a workflow from the Workflows tab, a workload from the Workloads tab), and other places link to it rather than repeat it. Each control means one thing wherever it appears: × clears the selection, and the chevron collapses or folds a region.

## 4. The canvas

**Boxes.** Each component is a card: an icon for its type, its name, and its type in words. After a run, the card gets a badge from the run's totals, telling three cases apart: it **refused** work (it turned requests away), its limits made work **wait**, or **ok** (neither). Each badge has its own shape as well as its color, so color is never the only signal, and the Components tab lists the same status. Once the run is out of date, the badges are drawn hollow: they're from an earlier version of the project.

**Arrows.** Edges belong to the architecture, so they're drawn, edited, and removed on their own, whether or not a workflow uses them. Drag from a box's handle to another box to connect them; from the keyboard, the inspector's "Connect to…" does the same. The canvas says how itself, with no control of its own: a handle's tooltip reads "Drag to another box to connect", and while the project has two components or more but no edges, one line on the canvas says the same and goes once there's an edge. Drawing always makes an edge, whatever is selected. A workflow's calls go only along the edges that are there, in their direction (§7), so connecting is how the architecture says what can call what.

**Moving.** Boxes move by dragging, or with the arrow keys once one has the focus. Where a box sits is saved with the project, and a move is one undo step when it ends.

**Adding and removing.** The dock's Library tab lists the component types, each as a card with its icon and a line on what it's for, and it's the one place to add a component. Drag a card onto the canvas to place the box where you drop it; or click it, or press Enter on it, to place it in the next free spot. Either way the new box is selected, with its name field focused, since naming it is what comes next, and the dock stays on the Library. The Library is separate from the Components tab, which lists what's in the project: one is what you can add, the other is what you have. Removing a component takes it and its own edges, never workflow steps; the confirmation names the steps that call it, and those steps are then marked as calling a component that's gone.

**The Library's categories.** The Library groups the types under a heading for each category, so you can find a type by what it's for. The categories come in the order a request meets them, and the types in each are in order of name:

| Category | Types |
|---|---|
| Front door | API Gateway |
| Compute | Lambda |
| Integration | SNS, SQS, Step Functions |
| Data | DynamoDB, Neptune, RDS, RDS Proxy, S3 |
| Security and identity | Cognito, Verified Permissions |

![The dock's Library tab with all twelve types as cards under five plain headings: Front door, Compute, Integration, Data, and Security and identity](mocks/project-screen-library.png)

- **Each type is in exactly one category,** the one you'd look in to add it. RDS Proxy is under Data, beside the database it sits in front of. S3 is under Data too, with the other places a request keeps things, rather than in a Storage category of its own.
- **The headings are plain:** nothing folds, and there are no counts and no sticky headings. A dozen types fit in one scroll. A category with no types yet isn't shown.
- **A screen reader** hears a heading for each category, one level under the tab's own, followed by that category's cards as a list named by the heading. Heading navigation jumps between categories, and each list announces its size. The Tab order is the cards in the order shown, one stop each, as before; headings take no tab stop.
- **A type's category comes from its field descriptors,** beside its `purpose`, not from UI code: like `purpose`, it says how the product presents the type, and the engine never reads it. The categories are a closed list in the application layer, which owns their order and their labels, and `ListComponentTypes` hands the Library the types already grouped, so a new type joins its category with no UI code. A registered type without a category fails a test.

### Groups

A group is a labeled boundary around some boxes, such as "auth" or "orders service", so a larger architecture reads as its parts. It's a picture only: it changes nothing in a run, and editing one never makes a run out of date. Groups that mean something in AWS (an account and Region, the scope of limits that components of one type share; later a VPC and an Availability Zone) are drawn and edited the same way, and differ in where they're kept and how their boundary looks ([ADR-0026](../adr/0026-keep-visual-groups-in-the-layout.md)).

![The canvas with two groups: "auth", a dashed boundary round API Gateway and the authorizer function, and "orders service", round fn-orders and orders-db, with the "auth" group selected, marked by a bar down its left side, and its name, its two boxes, and Add a component in the inspector](mocks/project-screen-group.png)

- **A group lists its boxes.** A box is in a group because the group lists it, not because of where it sits. A box is in at most one group, and groups don't nest. Each kind is its own layer, so a box can be in a visual group and, later, an account group too, and their boundaries may cross. A box that isn't in a group can still sit inside one's boundary if you put it there; that's only where it's drawn, and its accessible name and the Components tab show which group it is in, if any.
- **The boundary fits its boxes.** It's a dashed line round them with a margin, and the group's name in a band along its top. Nobody sizes it by hand: dragging a box away stretches it to follow. It's drawn behind the boxes and the arrows, so arrows cross it, and handles, badges, and a finding's marks stay on top; its margin is wider than a box's handles reach. Two groups' boundaries overlap when their boxes interleave, and that's allowed: where they do, the smaller boundary is drawn on top of the larger and a click there selects it, so each group's band and margin can still be reached (on a tie, the one later in Tab order). A box is always above every boundary, so clicking it selects the box. It has no badge after a run, since it has no status of its own, and it doesn't fade when a workflow is selected: only boxes and arrows do.
- **Making one.** A selected box's inspector says which group it's in, beside **Add to a group**: a menu of the project's groups, then **New group**. A new group holds that box, is named with the first free "Group N", and is selected with its name field focused, since naming it comes next. You can't select several boxes and group them, because the screen has one selection (§3, principle 2).
- **Adding and removing boxes.** From a box's inspector, Add to a group moves the box into the group you pick, out of the group of that kind it was in, if any, and **Remove from group** takes it out; the focus then moves to Add to a group. From a group's inspector, **Add a component…** picks a box to add from every box not in this group. A box that's in another group says so in the list ("fn-orders, in orders service"), and adding it moves it, as one undo step that names both groups ("Undo move fn-orders from orders service to auth"). Each of the group's boxes has its own Remove from group; after it, the focus moves to the next box's Remove from group, or to Add a component… after the last.
- **A group can't be empty.** Taking out its last box removes it, in the same undo step, and so do moving its last box to another group and removing the last component in it. The removal is announced with the edit that caused it ("Removed fn-authorizer from auth. auth is gone: it had no other boxes."; §10). If the group was selected, its removal follows §5's rule for when the selected thing goes.
- **Moving.** Dragging a group's name band or its margin moves the group and every box in it together; with the focus on a group, the arrow keys do the same. A move is one undo step when it ends, as a box's is: when you let go of the drag, or, with the arrow keys, once you stop pressing them for a moment.
- **Renaming and removing.** A group's inspector has its name field and Remove. Group names are unique (§6). Removing a group leaves its boxes where they are, without asking first, since only the boundary goes and Undo brings it back.
- **The text version.** The Components tab lists the groups beside the components and the connections, each with its boxes, and each row selects its group (§3, principle 3).

Each of these edits is one undo step, and saves as it's made (§6).

## 5. Selection and focus

The screen has one selection, or none: a component, an edge, a group, a workflow, a step, a workload, the run, or one of the run's findings. The screen holds it, above every region, so the canvas, the inspector, the dock's lists, and the run group all read the same one. It isn't saved, and it isn't an undo step.

**Focus and selection look different, because they are different.** The focus ring means the DOM focus: it's drawn on whatever has the focus, however it got there, and nothing else is ever a ring. The selection is a filled bar down the left edge of what's selected: a box, a row in one of the dock's lists, and the inspector itself, so one rule holds everywhere. A selected arrow has no left edge, so it's drawn thicker instead; a selected group's boundary gets the bar down its left side. Focus is where you are; the selection is what you act on.

**Tab on the canvas doesn't select**, because selecting moves the focus to the inspector's heading: selecting on focus would pull a keyboard user away before they reached the next box. Enter selects the focused box. Tab reaches each group just before the boxes in it, and the boxes in no group after the groups, so a group's boxes are together; Enter on a group selects it.

### What each selection shows

| Selected | Canvas | Inspector | Dock |
|---|---|---|---|
| Nothing | Nothing marked | The project's overview: its description, what it holds, its problems, and the latest run's verdict, which selects the run | Unchanged |
| Component | Marks the box | Its settings and its group, then, after a run, **In this run**: its status, the findings that name it, and a link that selects the run | Its row in Components is marked |
| Edge | Thickens the arrow | Its latency, timeout, retry, and the steps that call along it | Its row in Components is marked |
| Group | Marks its boundary; its boxes aren't marked | Its name, its boxes (each selects its box), Add a component…, and Remove | Its row in Components is marked |
| Workflow | Highlights the boxes and arrows it uses, fades the rest, numbers its calls | Its name, which workloads run it and how big a share of each, and Remove | Shows the Workflows tab, with its outline open |
| Step | Marks the step's box and the arrow its call arrives on | The step: what it calls, along which edge, and Remove | Shows the Workflows tab, with the step marked in the outline |
| Workload | Nothing | Its name, its problems, and Remove | Shows the Workloads tab, with its editor open. The run group picks it |
| The run | The badges, as always after a run | The run's explanation: the verdict in a sentence, Why, and Try | Shows the Run tab |
| A finding | Marks the boxes it names | The run's explanation, with the finding marked | Unchanged |

The inspector never shows a list or a whole editor, and the dock never shows one thing's settings: the inspector is for the one thing selected, the dock for the project's lists, the editors that need its width (a workflow's outline, a workload's profile and mix), and the run's evidence.

### The rules that move between states

1. **The selection alone decides what the inspector shows.** Nothing in the dock or the run group changes it.
2. **Only the user collapses the inspector or folds the dock.** Selecting, running, and removing never do. Selecting anything opens a collapsed inspector, and so does Run; a selection that shows a dock tab unfolds the dock, and so does Run.
3. **A selection may show a dock tab, as the table says, and Run shows the Run tab. Switching tabs changes nothing else:** not the selection, not the inspector, not the run group. Each tab keeps its own state while another shows: its scroll, and what it has open (the Workflows tab keeps the workflow whose outline it shows, even once a box is selected instead).
4. **Run selects the run** and shows the Run tab, since pressing Run means "show me what happens". The verdict in the run group, and the overview's, select it again later. Clicking a box takes you back to the box.
5. **The run group picks the workload you select**, so Run runs what you're looking at. Picking in the run group changes only what Run runs, never the selection.
6. **The run group is one unit.** The workload, Run and Stop, and the verdict are always together, wherever the layout puts them.
7. **× clears the selection; the chevron collapses or folds.** The inspector's × (and Escape in it) clears the selection, so it shows the overview, and returns the focus to whatever made the selection. Its chevron collapses it to a strip, and the dock's chevron folds it to its tab strip. No control does both.

- **Selecting** moves the focus to the inspector's heading, except when you select from a row in one of the dock's lists, or a finding: then the focus stays where it is, since what you selected it for is beside it.
- **Clicking** a box, an arrow, or a row selects it; clicking the empty canvas clears the selection. Clicking a box in a group selects the box; clicking the group's name band or its margin selects the group.
- **When the selected thing goes**, the selection clears and the focus moves to where you'd go next in the dock, since what made the selection may be gone too: for a workflow or a workload, its tab's "Add workflow" or "Add workload"; for a component, an edge, or a group, the Components tab's list. A step's remove is the exception: the focus goes to its caller in the outline ([#95](https://github.com/alanbickel/wind-tunnel/issues/95)). Undoing the remove selects it again. When an Undo or Redo removes what had the focus, the focus moves to the Undo or Redo button just used.
- **A finding can name a component that's been removed since the run**, because the run keeps its own copy of the project (§9). Selecting that finding marks nothing, and the finding says the component isn't in the project any more.
- **A new run replaces the run**, so a selected finding of the old one becomes the new run.

### The map

The screen's state is four things, and each changes only as the rules above say:

| Part | Can be |
|---|---|
| The selection | Nothing, or one of the nine kinds in the table above |
| The inspector | Open or collapsed |
| The dock | Which tab shows, and folded or not. Library, Components, Workflows, and Workloads are always there; Run is there once a run has started |
| The run | None; or running or finished, and, either way, current or out of date |

They're independent: any selection can be seen with the inspector open or collapsed, and beside any tab that's there, folded or not. These are the only limits, so a test written from the map should treat anything else as a bug:

- **No run:** the run and a finding can't be selected, the Run tab isn't there, and the run group has no verdict.
- **A selection shows a tab only as it's made** (rule 3): a workflow or a step shows Workflows, a workload shows Workloads, and the run shows Run. Every other selection leaves the tab as it was, and from then on you may show any tab, so a selected workflow beside the Library tab is a state, not a bug.
- **The run group picks a workload only as it's selected** (rule 5): picking another in the run group afterwards leaves the workload selected but not the one Run runs.

A collapsed inspector or a folded dock still holds what it shows, so opening it again shows the same thing.

How the selection moves:

```mermaid
stateDiagram-v2
    state "Nothing selected" as nothingSelected
    state "A thing: a component, an edge, a group, a workflow, a step, or a workload" as aThing
    state "The run" as theRun
    state "A finding" as aFinding
    [*] --> nothingSelected
    nothingSelected --> aThing: click it, or its row
    aThing --> aThing: click another
    aThing --> nothingSelected: × or Escape, empty canvas, or it's removed
    nothingSelected --> theRun: Run, or a verdict
    aThing --> theRun: Run, or a verdict
    theRun --> aFinding: select a finding
    aFinding --> theRun: Run, or a verdict
    theRun --> aThing: click it, or its row
    aFinding --> aThing: click it, or its row
    theRun --> nothingSelected: × or Escape, or empty canvas
    aFinding --> nothingSelected: × or Escape, or empty canvas
```

How the run moves, and what each part shows ([§9](#9-runs-and-results) has the rest):

```mermaid
stateDiagram-v2
    state "No run" as noRun
    state "Running" as running
    state "Finished" as finished
    [*] --> noRun
    noRun --> running: Run
    running --> finished: it reaches its duration, or Stop
    finished --> running: Run
```

Whether the run is current is separate, and holds from the moment it starts: the run copies the project as it starts (ADR-0018), so a change made while it runs makes it out of date as surely as one made after, and it stays out of date when it finishes. Editing isn't blocked while a run goes.

```mermaid
stateDiagram-v2
    state "Current" as current
    state "Out of date" as outOfDate
    [*] --> current: Run
    current --> outOfDate: a change to what it ran, while it runs or after
    outOfDate --> current: Undo back to what it ran
```

| The run | Run group | Run tab | Badges | The run's explanation |
|---|---|---|---|---|
| None | The workload, and Run, or why it can't run | Not there | None | Can't be selected |
| Running, current | The workload, Stop, and its progress | The run so far | From the run so far, solid | "Running", with its progress |
| Running, out of date | The same, its progress marked "out of date" | The same, with a line saying so | From the run so far, hollow | The same, opening with a line saying it's of an earlier version |
| Finished, current | The workload, Run, and the verdict | The totals and charts | Solid | The verdict, Why, and Try |
| Finished, out of date | The same, the verdict marked "out of date" | The same, with a line saying so | Hollow | The same, opening with a line saying it's of an earlier version |

## 6. Editing and saving

How edits reach storage is [ADR-0019](../adr/0019-edit-projects-with-commands-and-save-each-change.md); the short version:

- **There's no Save button.** Each change is checked and saved as it's made.
- **A field holds a draft.** What you type stays in the field until it passes the field's checks (a range, a p99 at or above its median, a name nobody else uses), and becomes a change on Enter or when you leave the field. A draft that fails shows its message on the field and never reaches the project. Escape puts the saved value back.
- **The architecture must always be valid; workflows and workloads needn't be.** A component's settings and the edges can't be saved broken, and the screen's pickers and fields can't make them so. A workflow or a workload with a problem saves, shows the problem where it is, and stops only runs that need it (§3, principle 5).
- **A remove takes only what it owns.** Removing a component takes its edges; removing a step takes the calls under it; removing a workflow takes it out of the workloads' mixes.
- **Undo** takes back one saved change at a time, and says which ("Undo change orders-db's query workers"). A remove comes back whole, with what it took. A draft, the selection, and a run are never undo steps. The history lasts while the project is open.
- **If a save fails** (the browser's storage refused it), the banner under the top bar says so and offers "Try again", and the change stays on screen.

Names are unique where a user picks one by name: projects, workflows, workloads, groups, and components of one type. They're compared ignoring case and the spaces around them.

## 7. Workflows

A workflow is the path one kind of request takes through your architecture: a tree of calls, each step calling one component with one action, and making its own calls in order while it holds that component's resources (a Lambda invocation keeps its concurrency slot while its database call runs). A component does nothing until a workflow calls it.

![A workflow selected: its path highlighted on the canvas with the rest faded, the Workflows tab with the list of workflows and the selected one's outline, and the inspector naming the workloads that run it](mocks/project-screen-workflow.png)

A workflow is edited on the canvas and in the dock's Workflows tab, side by side: the tab lists the workflows on its left, and shows the open one's outline on its right.

- **Pick a workflow** from the Workflows tab's list. Its boxes and arrows are highlighted and the rest of the diagram fades. Each call is numbered on its arrow, in the order the requests take them.
- **The player** steps through the path one call at a time, marking each step's box and arrow in turn, so you can watch a request travel.
- **Add a call by picking its edge.** A call goes only along an edge that's already there, from the caller to the component it calls ([ADR-0019](../adr/0019-edit-projects-with-commands-and-save-each-change.md#addendum-2026-11-12)). With a workflow selected, the edges leaving the boxes in its path offer to carry a new call; pick one to add it. If the target accepts more than one action (RDS takes `read` and `write`), a small popover asks which. If no edge leads where the call should go, connect the boxes first (§4): adding a call never adds an edge.
- **The outline** in the Workflows tab is the same tree as text, and the keyboard's way to do everything: each row selects its step, a grip drags it among its siblings (Move up and Move down do the same from the keyboard), and each step that can take a call has "Add a call from …". A row's component and action can be changed in place; the step keeps its place and its id.
- **Async work.** A step that enqueues a message has a second tree under it, the work done when a consumer takes the message off the queue. It's drawn dashed on the canvas and set off in the outline, and it's edited the same way ([ADR-0021](../adr/0021-edit-async-work-through-the-same-commands.md)).
- **Removing a step** takes the calls under it, and asks first if there are any.
- **A new workflow** starts from "Add workflow", in the Workflows tab: you name it and pick its first component, by clicking a box or from the draft's picker. It saves once that first step is complete, as one undo step; until then nothing is stored, and Escape drops it.

With a workflow selected, the inspector says which workloads run it, and how big a share of each.

## 8. Workloads

A workload is the traffic: which workflows run, in what mix, at what rate over time, for how long, from which random seed. Without one, nothing runs.

![A workload open: the Workloads tab with the list of workloads and the open one's editor (duration, seed, the request-rate profile, and the mix), the run group naming it beside Run, and the inspector with its name](mocks/project-screen-workload.png)

The workload editor lives in the dock's Workloads tab, because a workload is about time, and the dock is wide, which a rate-over-time curve needs; after a run, the run's own timeline is one tab along, so the target and what happened line up. The tab lists the workloads on its left, and shows the open one's editor on its right.

- **Opening one.** Selecting one in the Workloads tab opens it and picks it in the run group, so Run runs what you're looking at. Picking in the run group changes only what Run runs. "Add workload", in the tab, makes one at once (it's valid from the start: 60 s, seed 42, one point at 100 requests/s, and an empty mix), opens it, and focuses its name.
- **Duration and seed.** How long requests keep arriving, in simulated seconds, and the seed: the same seed always gives the same run, so changing it shows how much a result owes to luck.
- **The profile** is the target request rate over time, drawn as a line through its points: straight between them, level before the first and after the last. Drag a point to move it, click the line to add one, or select one and nudge it with the arrow keys. "As table" shows the same points as rows of time and rate, the version a screen reader reads, and as editable as the chart.
  - The points are always in time order, and no two share a time, since a line can't have two rates at one moment. Moving a point past its neighbor re-sorts it, rate and all.
  - A profile keeps at least one point.
  - **As built ([#184](https://github.com/alanbickel/wind-tunnel/issues/184)):** the table is the editor, and the chart above it is a read-only picture drawn from the saved points; dragging, clicking the line, and arrow-key nudging aren't built (only if the table proves slow for shaping a curve). A point is addressed by its time, not by a row number, because a change of time re-sorts the rows; the commands sort, and a field only refuses a negative number or a time another point has. "Add point" puts a point 10 s after the last, at its rate. Undo doesn't move the focus. [The workload editor guide](../architecture/workload-editor.md#the-profile) has the rest.
  - The run ends at the duration, marked on the chart. A point after it is allowed, drawn muted with a note: it still shapes the line before the end, and a user may want a short look at a long profile.
- **The mix** is the workflows the workload runs and their weights. Weights are relative: 80 and 20 mean four requests in five run the first. Each row shows its share, to a tenth of a percent, and the shares always add up to exactly 100.0%, the last tenths going to the largest remainders. A bar above the rows shows the split at a glance.
- **What this sends.** Under the mix, the editor adds it up: about how many requests the profile sends over the duration, how many each workflow gets, and the peak rate. Lunch rush says about 66,000, and a run of it starts 65,974: you can check that a workload says what you meant before you run it.
- **Problems.** An empty mix is the one problem a workload can have from the screen. It saves, shows on the mix, is marked in the run group's picker, and stops only that workload's runs.

Removing a workflow takes it out of every mix, and its confirmation names the workloads it leaves; Undo puts it back at its weights.

**Open for the workload item ([#178](https://github.com/alanbickel/wind-tunnel/issues/178)):** the profile chart is the first chart you can edit, and [ADR-0011](../adr/0011-draw-charts-with-recharts-behind-our-own-components.md) has every chart drawn with Recharts, which doesn't support dragging points. Whether that's Recharts with custom handles or our own SVG behind the same component boundary is that item's decision, and may need an addendum to ADR-0011.

## 9. Runs and results

- **Run** is in the run group, at the end of the dock's tab strip, beside the workload it runs. If the workload can't run, the reason is beside Run instead. While a run goes, the run group shows its progress; when it ends, the verdict: "Healthy", "Failing", and so on, with the share that failed.
- **The canvas shows the result** on each box, as badges (§4).
- **The inspector explains it.** Run selects the run, and the inspector shows the verdict in a sentence, then **Why**, the findings, and **Try**, the fixes they suggest. Selecting a finding marks the boxes it names. Selecting anything else shows that instead; the verdict, in the run group or in the project's overview, selects the run again. Findings are written by the detectors described in [findings.md](findings.md).
- **A component carries its part of the run.** After a run, its details end with **In this run**: its status, the findings that name it, and a link back to the run, so you can read why orders-db refused beside the settings you'd change.
- **The Run tab** holds the run's evidence: the totals, and the timeline (the whole run, requests that succeeded and failed over time, read-only for now, with its table) with the full set of charts behind it, under "Charts", folded until you open it: requests per second, latency, work in progress and waiting per component, each with its table. Succeeded is drawn green and Failed red, dashed, wherever they're drawn. A run that's out of date keeps its timeline, under the line saying it's of an earlier version. The explanation is words, in the inspector; the evidence is numbers over time, in the dock.
- **A run keeps the project it ran** ([ADR-0018](../adr/0018-tie-a-run-to-the-model-it-ran.md)). Everything shown about a run is worded from its own copy, whatever has changed since. A run is current while the architecture, the workflows, and the workload it ran are unchanged; renaming the project, moving boxes, or editing another workload doesn't count, and undoing back to what ran makes it current again. Once it isn't, the verdict in the run group is marked "out of date", the badges go hollow, and the run's explanation opens with a line saying it's of an earlier version. Runs aren't stored: the screen keeps its latest until you leave.

## 10. What a screen reader hears

A change saves when its field is left, and what follows can show somewhere else on the screen. A sighted user sees it; a screen reader user hears it only if it's announced.

- **Status messages are announced politely**, without moving the focus: the run going out of date, a save that failed, a workload that can't run any more. Each comes from a live region that's on the page before its text changes, since many screen readers skip a region that appears with its text already in it.
- **A field's error is tied to its field** (`aria-invalid` and `aria-describedby`), so it's read whenever the field has the focus, and announced when you leave a field whose draft failed.
- **A save that works isn't announced**: the field shows it, and it's what you just did.
- **A remove is announced** ("Removed orders-db."), from a region beside the "Add" button the focus moves to, since nothing at the new focus says what went. Taking a box out of a group is announced the same way, from the inspector ("Removed fn-authorizer from auth."). When an edit leaves a group empty, so it goes too, the same announcement says so ("Removed fn-authorizer. auth is gone: it had no other boxes."), since nothing else on the screen points at the boundary that went.
- **A group is heard with what it holds.** Its tab stop is named by the group and its size ("auth, group of 2 components"; "cache, group of 1 component"), and each box in a group says so after its type ("fn-authorizer, Lambda, in auth"). A box on the canvas isn't drawn inside its group in the page's structure, since each box is placed on its own, so the box's name carries the membership. Making a group and moving boxes in and out are controls in the inspector, so none of it needs the canvas.
- **The canvas is never the only way.** The Components tab (each component with its type and status, each connection, and each group with its boxes), the workflow outline, and the profile table carry everything the canvas shows (§3, principle 3). Each row selects what it names, as clicking it on the canvas does.

## 11. How M7 builds it

The [Roadmap](https://github.com/alanbickel/wind-tunnel/issues/32)'s M7 items, in order, cut over in place: the app works after every PR, and there's no feature flag, since there are no outside users yet. Each item updates the architecture guides it changes.

1. **This design** ([#188](https://github.com/alanbickel/wind-tunnel/issues/188)).
2. **The shell:** the full-bleed canvas, the top bar, and the inspector, holding today's Details and Run content unchanged. §2, §3.
3. **Node cards:** icon, name, type, and the run's badges, hollow when out of date. §4, §9.
4. **Select a finding:** marks its boxes on the canvas. §5, §9.
5. **The workload editor** in the dock ([#178](https://github.com/alanbickel/wind-tunnel/issues/178)), its sub-issues rewritten against §8 before they start. §8.
6. **Workflows on the canvas** ([#197](https://github.com/alanbickel/wind-tunnel/issues/197)): the highlighted path with the rest faded, numbered calls, and adding a call by picking its edge. §7.
7. **The timeline dock:** the run over time, read-only, with the full charts behind it. §9.
8. **The player:** steps through a workflow's path one call at a time, after the timeline dock so the two can share a playback model. §7.

The screen's view state ([#246](https://github.com/alanbickel/wind-tunnel/issues/246)) came before the timeline dock, since the timeline is one of the dock's tabs. It reworked §2's regions and §5's rules in small slices, each listed on #246: the screen's state held in one place first, with no visible change, then the run as a selection with the run group in the dock, the dock's tabs, the floating panels' removal, the full-height inspector, and how to connect on the canvas. It's built.

## 12. Not yet

- **Point-in-time investigation.** A scrubber on the timeline that shows the boxes as they were at a moment, the start of playground-style exploration: drag to 31 s and see orders-db refusing. It builds on the read-only timeline; until then, the badges show the whole run.
- **Labels on the arrows** after a run (the rate along an edge, its share of failures). The run's metrics are kept per component, not per edge, so they'd need per-edge totals first.
- **Patterns in the Library:** a few components already connected, such as an API in front of a function and its database, added in one go.
- **Comparing a run with the one before**, and saying what changed since the run. Both need a comparison of two models. In the [Backlog milestone](https://github.com/alanbickel/wind-tunnel/milestone/8).
- **A "take this fix" control** on a finding's fix, which needs a fix to name its component, setting, and value. Also in the Backlog.
- **A "new random seed" control**, worth adding once runs can be compared.

## The mocks

[`mocks/project-screen.html`](mocks/project-screen.html) is the sketch this page shows: one page with a switcher for each state in [§5](#5-selection-and-focus)'s map, from an empty project to a run that's out of date, a folded dock, and a narrow window. Run `npm run dev` and open `/docs/design/mocks/project-screen.html` to use it; GitHub shows HTML as source. Its PNGs are five of its states, taken with `#<state>` on the URL, which opens it on that state. Its Library cards leave out their icons. It's dated (2026-11-15, with the Library's categories added 2026-11-26, and groups 2026-11-30, for [#344](https://github.com/alanbickel/wind-tunnel/issues/344)) and isn't kept in step with the app or with this page, which is the authority where they differ.

The earlier sketches, of #188's screen and its workflow and workload editors, were removed when #246 replaced them, so that only one sketch says how the screen looks. They're in the history at [`f1314b1`](https://github.com/alanbickel/wind-tunnel/tree/f1314b1/docs/design/mocks).
