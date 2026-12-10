# User experience

Wind Tunnel exists so a developer can describe their own system, run real-world traffic through it, and learn *why* it behaves as it does. This page is the design of the project screen, where all of that happens: what each part is for, the rules every part follows, and the reasons behind them. It's for a person deciding what to build or changing what's there. The [user interface guide](../architecture/user-interface.md) describes the code; this page says what the screen should do.

**What isn't here.** Exact wording of messages, the list of edit commands, and the field-by-field data each step needs. Those live in the code and its tests. A `§x.y` in a code comment, a test, or an ADR is a section of the M6 version of this page, [kept at its last commit](https://github.com/alanbickel/wind-tunnel/blob/6ef2e1e9ace6a3cb9a419bc9187fa3c2b8869d38/docs/design/user-experience.md); the sections below keep their current numbers.

## Sections

Read this index, then only the section you need.

- [1. The modeling loop](#1-the-modeling-loop): describe, check, run, change; why no step needs a reload or a Save button
- [2. The screen](#2-the-screen): the five regions and their one job each, and how the layout follows the window
- [3. Principles](#3-principles): the seven rules every part of the screen follows
- [4. The canvas](#4-the-canvas): boxes, arrows, moving, adding and removing, the Library's categories, groups, and accounts
- [5. Selection and focus](#5-selection-and-focus): the one selection, what each kind shows, the rules between states, and the map of the screen's states
- [6. Editing and saving](#6-editing-and-saving): drafts, validity, removes, undo, failed saves, unique names
- [7. Workflows](#7-workflows): the path a request takes, and how it's edited on the canvas and in the outline
- [8. Workloads](#8-workloads): the traffic: duration, seed, the rate profile, the mix
- [9. Runs and results](#9-runs-and-results): how a run shows on the canvas, in the inspector, and in the dock, and when it's out of date
- [10. What a screen reader hears](#10-what-a-screen-reader-hears): what's announced, and how each part is named
- [11. How M7 builds it](#11-how-m7-builds-it): the order the screen was built in
- [12. Not yet](#12-not-yet): ideas that aren't built
- [The mocks](#the-mocks): the HTML sketch of the screen's states

## 1. The modeling loop

Modeling is a loop, and a user goes round it many times in a sitting. **Describe** part of your system: a component and its settings, the path a request takes, the traffic it faces. **Check** that Wind Tunnel's picture matches the one in your head. **Run** it, and read what broke, where, and why. Then change something and go round again.

The loop is only as fast as its slowest step, so no step needs a reload, a separate screen, or a Save button. A feature that doesn't help one of the three steps waits.

## 2. The screen

![The project screen after a run: a top bar with only the project and Undo and Redo, the canvas with status badges on each box, the inspector explaining the run in a full-height column, and the dock's Run tab with the run group at the end of its tab strip](mocks/project-screen-after-run.png)

The canvas fills the window. Around it are five regions, and each has one job:

- **The top bar** says where you are: the project's name (rename it there), Undo and Redo, and the ⋯ menu (the theme). Nothing about the run.
- **The banner**, under the top bar, is there only while something affects the whole project: a save that failed, with "Try again", or storage the browser may clear. A problem with one part of the project shows on that part instead (§3, principle 5).
- **The rail**, on the canvas's left edge, holds the canvas's view: zoom in, zoom out, and fit. Nothing else floats over the canvas.
- **The inspector** is a full-height column on the right. It shows the selected thing, and with nothing selected, the project's overview ([§5](#5-selection-and-focus)). Only the user collapses it.
- **The dock**, under the canvas, holds the project's lists and editors, and the run, in five tabs in the order you go round the modeling loop: **Library** (the component types, to add one), **Components**, **Workflows**, **Workloads**, and **Run**. At the right end of its tab strip is the **run group**: the workload Run runs, Run and Stop (two buttons, so a late click on Stop can't start the next run), and the verdict ("Failing · 43.7%"). The dock folds down to its tab strip, and the run group stays.
- **The canvas** is your system: a box per component, an arrow per edge ([§4](#4-the-canvas)).

**Why one job per region.** When the run showed in two places, a workload opened from three, and four controls each closed a panel their own way, each choice was reasonable alone, but together you couldn't predict what a click would change. With one job each, what you're looking at depends only on what you chose, and §5 says how.

**Why the run's controls are in the dock.** Choosing a workload, editing it, and running it are one task, so they're in one place, and the run group stays on screen when the dock folds, so Run and the verdict are always visible.

**Why canvas-first.** The diagram is the user's system, and it's where an explanation lands best: "orders-db refused" means most on the orders-db box. [IcePanel](https://icepanel.io/) is the model for how this should feel: a full-bleed canvas, quiet chrome, and editing done on the picture rather than in forms.

**Window sizes.** Two layouts, divided by `--breakpoint-wide` (`src/ui/theme/tokens.css`, 64rem):

- **Wide windows always fit the window.** The page never scrolls; the inspector's content and the dock's shown tab each scroll inside themselves. The dock takes at most half the canvas's column. The run group follows the tab strip's Fold control on the same row where it fits, and takes a row of its own, whole, where it doesn't.
- **Narrow windows stack, and the page scrolls.** The canvas keeps a fixed height at the top, with the inspector and the dock below it as full-width sections, in that order. The dock is at most three quarters of the window tall. The top bar stays at the window's top, and the run group moves into it, whole, so Run is never scrolled out of sight.

**Resizing.** The layout depends only on the window's current size, never on the size it had. The diagram fits its boxes to the canvas whenever the canvas changes size, until you pan or zoom; from then on your view stays until you press Fit.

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

**Boxes.** Each component is a card: an icon for its type, its name, and its type in words. After a run, the card gets a badge from the run's totals: it **refused** work (it turned requests away), its limits made work **wait**, or **ok** (neither). Each badge has its own shape as well as its color, so color is never the only signal, and the Components tab lists the same status. Once the run is out of date, the badges are drawn hollow.

**Arrows.** Edges belong to the architecture, so they're drawn, edited, and removed on their own, whether or not a workflow uses them. Drag from a box's handle to another box to connect them; from the keyboard, the inspector's "Connect to…" does the same. The canvas says how itself, with no control of its own: a handle's tooltip, and, while the project has two components or more but no edges, one line on the canvas. A workflow's calls go only along the edges that are there, in their direction (§7), so connecting is how the architecture says what can call what.

**Moving.** Boxes move by dragging, or with the arrow keys once one has the focus. Where a box sits is saved with the project, and a move is one undo step when it ends.

**Adding and removing.** The dock's Library tab lists the component types as cards, and it's the one place to add a component. Drag a card onto the canvas to place the box where you drop it; or click it, or press Enter on it, to place it in the next free spot. Either way the new box is selected with its name field focused, since naming it comes next, and the dock stays on the Library. The Library is what you can add; the Components tab is what you have. Removing a component takes it and its own edges, never workflow steps; the confirmation names the steps that call it, and those steps are then marked as calling a component that's gone.

### The Library's categories

The Library groups the types under a heading for each category, in the order a request meets them, and the types in each by name:

| Category | Types |
|---|---|
| Front door | API Gateway |
| Compute | Lambda |
| Integration | SNS, SQS, Step Functions |
| Data | DynamoDB, Neptune, RDS, RDS Proxy, S3 |
| Security and identity | Cognito, Verified Permissions |

![The dock's Library tab with all twelve types as cards under five plain headings: Front door, Compute, Integration, Data, and Security and identity](mocks/project-screen-library.png)

- **Each type is in exactly one category,** the one you'd look in to add it. RDS Proxy is under Data, beside the database it sits in front of; S3 is under Data too, rather than in a Storage category of its own.
- **The headings are plain:** nothing folds, no counts, no sticky headings. A category with no types isn't shown.
- **A type's category comes from its field descriptors,** beside its `purpose`, not from UI code: it says how the product presents the type, and the engine never reads it. The categories are a closed list in the application layer, which owns their order and labels, and `ListComponentTypes` hands the Library the types already grouped, so a new type joins its category with no UI code. A registered type without a category fails a test.
- **A screen reader** hears each category as a heading, one level under the tab's own, followed by its cards as a list named by the heading. Headings take no tab stop.

### Groups

A group is a labeled boundary around some boxes, such as "auth" or "orders service", so a larger architecture reads as its parts. It's a picture only: it changes nothing in a run, and editing one never makes a run out of date. Groups that mean something in AWS (an account and Region, the scope of limits that components of one type share; later a VPC and an Availability Zone) are drawn and edited the same way, and differ in where they're kept and how their boundary looks ([ADR-0026](../adr/0026-keep-visual-groups-in-the-layout.md)). [Accounts](#accounts) are the first.

![The canvas with two groups: "auth", a dashed boundary round API Gateway and the authorizer function, and "orders service", round fn-orders and orders-db, with the "auth" group selected, its whole boundary in the accent color with a bar down its left side, and its name, its two boxes, and Add a component in the inspector](mocks/project-screen-group.png)

- **A group lists its boxes.** A box is in a group because the group lists it, not because of where it sits. A box is in at most one group of a kind, and groups don't nest. Each kind is its own layer, so a box can be in a visual group and an account too, and their boundaries may cross. A box merely drawn inside a boundary isn't a member; its accessible name and the Components tab show which group it is in, if any.
- **The boundary fits its boxes.** It's a dashed line round them with a margin, and the group's name in a band along its top. The line is in the strongest border color, at least 3:1 against the canvas, so it stands out from the canvas's grid in a busy diagram. Selected, the whole boundary turns the accent color, with the bar down its left side (§5); hovering darkens it, since its band and margin can be clicked. Nobody sizes it by hand: dragging a box away stretches it. It's drawn behind the boxes and arrows. Where two groups' boundaries overlap because their boxes interleave, the smaller is drawn on top and a click there selects it (on a tie, the one later in Tab order). A box is always above every boundary, so clicking it selects the box. A group has no badge and doesn't fade when a workflow is selected: only boxes and arrows do.
- **Making one.** A selected box's inspector says which group it's in, beside **Add to a group**: a menu of the project's groups, then **New group**. A new group holds that box, is named with the first free "Group N", and is selected with its name field focused. You can't select several boxes and group them, because the screen has one selection (§3, principle 2).
- **Adding and removing boxes.** Add to a group moves the box into the group you pick, out of the group of that kind it was in, and **Remove from group** takes it out. From a group's inspector, **Add a component…** picks from every box not in this group; a box in another group says so in the list, and adding it moves it, as one undo step that names both groups. After a removal the focus moves to the next box's Remove from group, or to Add a component… after the last.
- **A group can't be empty.** Taking out its last box removes the group, in the same undo step, and so do moving its last box away and removing the last component in it. The removal is announced with the edit that caused it (§10). If the group was selected, §5's rule for when the selected thing goes applies.
- **Moving.** Dragging a group's name band or its margin moves the group and every box in it together; with the focus on a group, the arrow keys do the same. A move is one undo step when it ends: at release, or, with the arrow keys, once you stop pressing them for a moment.
- **Renaming and removing.** A group's inspector has its name field and Remove. Group names are unique (§6). Removing a group leaves its boxes where they are, without asking, since only the boundary goes and Undo brings it back.
- **The text version.** The Components tab lists the groups beside the components and the connections, each with its boxes, and each row selects its group (§3, principle 3).

### Accounts

An account is a group that changes a run: the components of one type in it share that type's account-level quotas, as they would in one AWS account and Region ([ADR-0027](../adr/0027-share-account-level-limits-across-an-account-group.md)). It's drawn, selected, moved, renamed, and removed as a visual group is, above. This says what differs.

![The canvas with an account, prod, a solid tinted boundary with a cloud and "prod · Account" in its band, round API Gateway, fn-authorizer, and fn-orders. It encloses the dashed auth group and crosses the dashed orders service group, whose orders-db is in the default account. The Components tab lists Accounts under Groups, with the default account last](mocks/project-screen-accounts.png)

- **Its look.** A solid line round its boxes, a light tint inside, and a band with a cloud, its name, and "Account". A visual group is dashed and unfilled, so the kinds differ in line and fill, not in color alone. Accounts are drawn under visual groups. An account's boundary fits its boxes and every visual boundary whose boxes are all in it, with a margin of its own outside them, so it nests round such a group and crosses one that's only partly in it. Each kind's band and margin select that kind.
- **Every component is in one account.** A component in no account is in the **default account**, which has AWS's default quotas, and they can't be changed (ADR-0027 decision 1). It has no boundary, since it would surround every ungrouped box. Its home is the Components tab's Accounts list, where it's always the last row, even in a project with no accounts, and its row selects it: its boxes are marked, and its inspector shows its quotas, read-only, and its components.
- **Moving a box.** A selected box's inspector has a Groups section with a row for each kind. The Account row is a menu: the project's accounts, then the default account, then **New account**. Picking one moves the box there. New account makes one holding the box, named with the first free "Account N", and selects it with its name field focused. There's no Remove from account on a box, since leaving one account is joining another. From an account's inspector, **Remove from account** (into the default account) and **Add a component…** work as a visual group's do. Removing an account puts its components in the default account.
- **Quotas live on the account.** Its inspector has **Quotas**: a section for each type it has members of, in the order the type's first member joined, headed by the type and how many it has ("Lambda · 2 functions"). Each quota is a field with its info control. One at AWS's default says "AWS default"; a changed one offers Reset. Only changed values are stored, and a type's quotas go when its last member leaves (ADR-0027 decision 4). The labels, help, and evidence come from the type, as a component's settings do.
- **A box shows what it takes, and where it's set.** Its **Account limits** section lists the quotas it shares, read-only, each naming its account as a link (principle 7): "Concurrency 1,000 · shared in prod".
- **From a quota to an account, in one step.** For a box in the default account, each of those lines has **Change…**, and the default account's inspector has **Make it an account**. Both move every component of the default account into a new account, and select it, as one undo step; Change… also focuses that quota. They move all of them, because one box moved alone would get quotas of its own, and the run would quietly change.
- **Reserved concurrency.** A Lambda function's inspector has **Reserved concurrency**, empty while it's unreserved, with what it leaves under it: "Leaves 900 of prod's 1,000 for its other function." The account's Lambda quotas list the reservations, and what they leave the unreserved functions.
- **Reserving too much** (more than the account's concurrency less the 100 AWS keeps unreserved) saves, and is a problem on the account (principle 5): marked on its band, on each reserving function's field, and on its Lambda quotas, listed once in the overview's problems, where it selects the account, and given as the reason beside Run. It stops every run until a reservation or the quota changes (ADR-0027 decision 5.3).
- **After a run,** an account's band gets a badge when one of its limits refused work or made it wait, in the same shapes as a box's, and none when they didn't. Its inspector ends with **In this run**: a gauge for each shared limit, its peak against the account's limit, and what each member took at the peak. A member's own In this run shows the same gauge, named by its account. A finding at an account limit marks the account and the members it names (§9).

![prod selected: its boundary in the accent color, with a bar down its left side. Its inspector has its name; Quotas, with API Gateway's request rate changed to 20,000 and offering Reset, its burst and Lambda's concurrency at AWS's defaults, and Lambda's reservations; then its components, each with Remove from account, Add a component, and Remove](mocks/project-screen-account.png)

The mock's other account states show a box in an account (its Account menu open), the default account and a box in it, a function reserving too much, and an account after a run and at a finding.

## 5. Selection and focus

The screen has one selection, or none: a component, an edge, a group (of either kind), the default account, a workflow, a step, a workload, the run, or one of the run's findings. The screen holds it, above every region, so the canvas, the inspector, the dock's lists, and the run group all read the same one. It isn't saved, and it isn't an undo step.

**Focus and selection look different, because they are different.** The focus ring means the DOM focus: it's drawn on whatever has the focus, however it got there, and nothing else is ever a ring. The selection is a filled bar down the left edge of what's selected: a box, a row in one of the dock's lists, and the inspector itself. A selected arrow has no left edge, so it's drawn thicker instead. A selected group also turns its whole boundary the accent color, since a bar alone doesn't show where a large group ends; its boxes stay unmarked. Focus is where you are; the selection is what you act on.

**Tab on the canvas doesn't select**, because selecting moves the focus to the inspector's heading: selecting on focus would pull a keyboard user away before they reached the next box. Enter selects the focused box or group. Tab reaches the accounts first, all of them, since an account can cross a visual group; then each visual group just before the boxes in it, and the boxes in no visual group after the groups.

### What each selection shows

| Selected | Canvas | Inspector | Dock |
|---|---|---|---|
| Nothing | Nothing marked | The project's overview: its description, what it holds, its problems, and the latest run's verdict, which selects the run | Unchanged |
| Component | Marks the box | Its settings and its group, then, after a run, **In this run**: its status, the findings that name it, and a link that selects the run | Its row in Components is marked |
| Edge | Thickens the arrow | Its latency, timeout, retry, and the steps that call along it | Its row in Components is marked |
| Group | Marks its boundary; its boxes aren't marked | Its name, its boxes (each selects its box), Add a component…, and Remove. An account adds its quotas, and after a run, **In this run** (§4) | Its row in Components is marked |
| The default account | Marks its boxes, since it has no boundary | Its quotas at AWS's defaults, read-only, Make it an account, and its components (each selects its box) | Its row in Components' Accounts list is marked |
| Workflow | Highlights the boxes and arrows it uses, fades the rest, numbers its calls | Its name, which workloads run it and how big a share of each, and Remove | Shows the Workflows tab, with its outline open |
| Step | Marks the step's box and the arrow its call arrives on | The step: what it calls, along which edge, and Remove | Shows the Workflows tab, with the step marked in the outline |
| Workload | Nothing | Its name, its problems, and Remove | Shows the Workloads tab, with its editor open. The run group picks it |
| The run | The badges, as always after a run | The run's explanation: the verdict in a sentence, Why, and Try | Shows the Run tab |
| A finding | Marks the boxes it names, and the account, for a finding at an account limit | The run's explanation, with the finding marked | Unchanged |

The inspector never shows a list or a whole editor, and the dock never shows one thing's settings: the inspector is for the one thing selected, the dock for the project's lists, the editors that need its width (a workflow's outline, a workload's profile and mix), and the run's evidence.

### The rules that move between states

1. **The selection alone decides what the inspector shows.** Nothing in the dock or the run group changes it.
2. **Only the user collapses the inspector or folds the dock.** Selecting, running, and removing never do. Selecting anything opens a collapsed inspector, and so does Run; a selection that shows a dock tab unfolds the dock, and so does Run.
3. **A selection may show a dock tab, as the table says, and Run shows the Run tab. Switching tabs changes nothing else:** not the selection, not the inspector, not the run group. Each tab keeps its own state while another shows: its scroll, and what it has open.
4. **Run selects the run** and shows the Run tab, since pressing Run means "show me what happens". The verdict in the run group, and the overview's, select it again later. Clicking a box takes you back to the box.
5. **The run group picks the workload you select**, so Run runs what you're looking at. Picking in the run group changes only what Run runs, never the selection.
6. **The run group is one unit.** The workload, Run and Stop, and the verdict are always together, wherever the layout puts them.
7. **× clears the selection; the chevron collapses or folds.** The inspector's × (and Escape in it) clears the selection, so it shows the overview, and returns the focus to whatever made the selection. Its chevron collapses it to a strip, and the dock's chevron folds it to its tab strip. No control does both.

- **Selecting** moves the focus to the inspector's heading, except when you select from a row in one of the dock's lists, or a finding: then the focus stays where it is, since what you selected it for is beside it.
- **Clicking** a box, an arrow, or a row selects it; clicking the empty canvas clears the selection. Clicking a group's name band or its margin selects the group.
- **When the selected thing goes**, the selection clears and the focus moves to where you'd go next in the dock: for a workflow or a workload, its tab's "Add workflow" or "Add workload"; for a component, an edge, or a group of either kind, the Components tab's list. A step's remove is the exception: the focus goes to its caller in the outline ([#95](https://github.com/alanbickel/wind-tunnel/issues/95)). Undoing the remove selects it again. When an Undo or Redo removes what had the focus, the focus moves to the Undo or Redo button just used.
- **A finding can name a component that's been removed since the run**, because the run keeps its own copy of the project (§9). Selecting that finding marks nothing, and the finding says the component isn't in the project any more.
- **A new run replaces the run**, so a selected finding of the old one becomes the new run.

### The map

The screen's state is four things, and each changes only as the rules above say:

| Part | Can be |
|---|---|
| The selection | Nothing, or one of the ten kinds in the table above |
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
    state "A thing: a component, an edge, a group, the default account, a workflow, a step, or a workload" as aThing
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

A workflow is edited on the canvas and in the dock's Workflows tab, side by side: the tab lists the workflows on its left, and shows the open one's outline on its right. [The workflow editor guide](../architecture/workflow-editor.md) is how it's built.

- **Pick a workflow** from the Workflows tab's list. Its boxes and arrows are highlighted, the rest fades, and each call is numbered on its arrow in the order the requests take them.
- **Add a call by picking its edge.** A call goes only along an edge that's already there, from the caller to the component it calls ([ADR-0019](../adr/0019-edit-projects-with-commands-and-save-each-change.md#addendum-2026-11-12)). With a workflow selected, the edges leaving the boxes in its path offer to carry a new call. If the target accepts more than one action (RDS takes `read` and `write`), a small popover asks which. If no edge leads where the call should go, connect the boxes first (§4): adding a call never adds an edge.
- **The outline** is the same tree as text, and the keyboard's way to do everything: each row selects its step, a grip drags it among its siblings (Move up and Move down do the same from the keyboard), and each step that can take a call has "Add a call from …". A row's component and action can be changed in place; the step keeps its place and its id.
- **Async work.** A step that enqueues a message has a second tree under it, the work done when a consumer takes the message off the queue. It's drawn dashed on the canvas and set off in the outline, and it's edited the same way ([ADR-0021](../adr/0021-edit-async-work-through-the-same-commands.md)).
- **Removing a step** takes the calls under it, and asks first if there are any.
- **A new workflow** starts from "Add workflow": you name it and pick its first component, by clicking a box or from the draft's picker. It saves once that first step is complete, as one undo step; until then nothing is stored, and Escape drops it.
- **The player** is a designed control, not yet built: it would step through the path one call at a time, marking each step's box and arrow in turn, so you can watch a request travel.

## 8. Workloads

A workload is the traffic: which workflows run, in what mix, at what rate over time, for how long, from which random seed. Without one, nothing runs.

![A workload open: the Workloads tab with the list of workloads and the open one's editor (duration, seed, the request-rate profile, and the mix), the run group naming it beside Run, and the inspector with its name](mocks/project-screen-workload.png)

The workload editor lives in the dock's Workloads tab, because a workload is about time, and the dock is wide, which a rate-over-time curve needs; after a run, the run's own timeline is one tab along, so the target and what happened line up. The tab lists the workloads on its left, and shows the open one's editor on its right. [The workload editor guide](../architecture/workload-editor.md) is how it's built.

- **Opening one** selects it and picks it in the run group (§5, rule 5). "Add workload" makes one at once, valid from the start (60 s, seed 42, one point at 100 requests/s, an empty mix), opens it, and focuses its name.
- **Duration and seed.** How long requests keep arriving, in simulated seconds, and the seed: the same seed always gives the same run, so changing it shows how much a result owes to luck.
- **The profile** is the target request rate over time, a line through its points: straight between them, level before the first and after the last. "As table" shows the same points as rows of time and rate, the version a screen reader reads.
  - The points are always in time order, and no two share a time, since a line can't have two rates at one moment. A profile keeps at least one point.
  - The run ends at the duration, marked on the chart. A point after it is allowed, drawn muted with a note: it still shapes the line before the end.
  - **Not built yet:** the chart is a read-only picture, and the table is the editor. Dragging a point, clicking the line to add one, and arrow-key nudging are designed but wait to see whether the table proves slow for shaping a curve. They'd need a chart that supports dragging points, which [ADR-0011](../adr/0011-draw-charts-with-recharts-behind-our-own-components.md)'s Recharts doesn't, so they may need an addendum to it.
- **The mix** is the workflows the workload runs and their weights. Weights are relative: 80 and 20 mean four requests in five run the first. Each row shows its share, to a tenth of a percent, and the shares always add up to exactly 100.0%, the last tenths going to the largest remainders. A bar above the rows shows the split at a glance.
- **What this sends.** Under the mix, the editor adds it up: about how many requests the profile sends over the duration, how many each workflow gets, and the peak rate. Lunch rush says about 66,000, and a run of it starts 65,974: you can check that a workload says what you meant before you run it.
- **Problems.** An empty mix is the one problem a workload can have from the screen. It saves, shows on the mix, is marked in the run group's picker, and stops only that workload's runs.

Removing a workflow takes it out of every mix, and its confirmation names the workloads it leaves; Undo puts it back at its weights.

## 9. Runs and results

- **Run** is in the run group, beside the workload it runs. If the workload can't run, the reason is beside Run instead. While a run goes, the run group shows its progress; when it ends, the verdict: "Healthy", "Failing", and so on, with the share that failed.
- **The canvas shows the result** on each box, as badges, and on an account whose limit refused work or made it wait (§4).
- **The inspector explains it.** Run selects the run, and the inspector shows the verdict in a sentence, then **Why**, the findings, and **Try**, the fixes they suggest. Selecting a finding marks the boxes it names, and for a finding at an account limit, the account too: it owns the limit, and the boxes took from it. An account named in a finding is set apart, as a component is, and selects it; the default account selects the default account. Selecting anything else shows that instead; the verdict selects the run again. Findings are written by the detectors described in [findings.md](findings.md).
- **A component carries its part of the run.** After a run, its details end with **In this run**: its status, the findings that name it, and a link back to the run, so you can read why orders-db refused beside the settings you'd change.
- **The Run tab** holds the evidence: the totals, and the timeline (the whole run, requests that succeeded and failed over time, read-only, with its table), with the full set of charts behind it under "Charts", folded until you open it: requests per second, latency, work in progress and waiting per component, each with its table. Succeeded is drawn green and Failed red, dashed, wherever they're drawn. The explanation is words, in the inspector; the evidence is numbers over time, in the dock.
- **A run keeps the project it ran** ([ADR-0018](../adr/0018-tie-a-run-to-the-model-it-ran.md)). Everything shown about a run is worded from its own copy, whatever has changed since. A run is current while the architecture, the workflows, and the workload it ran are unchanged; renaming the project, moving boxes, or editing another workload doesn't count, and undoing back to what ran makes it current again. Once it isn't, the verdict is marked "out of date", the badges go hollow, and the explanation opens with a line saying it's of an earlier version (the table in §5 has each part). Runs aren't stored: the screen keeps its latest until you leave.

## 10. What a screen reader hears

A change saves when its field is left, and what follows can show somewhere else on the screen. A sighted user sees it; a screen reader user hears it only if it's announced.

- **Status messages are announced politely**, without moving the focus: the run going out of date, a save that failed, a workload that can't run any more. Each comes from a live region that's on the page before its text changes, since many screen readers skip a region that appears with its text already in it.
- **A field's error is tied to its field** (`aria-invalid` and `aria-describedby`), so it's read whenever the field has the focus, and announced when you leave a field whose draft failed.
- **A save that works isn't announced**: the field shows it, and it's what you just did.
- **A remove is announced** ("Removed orders-db."), from a region beside the "Add" button the focus moves to, since nothing at the new focus says what went. Taking a box out of a group is announced the same way, from the inspector. When an edit leaves a group empty, so it goes too, the announcement says so ("Removed fn-authorizer. auth is gone: it had no other boxes."), since nothing else on the screen points at the boundary that went.
- **A group is heard with what it holds.** Its tab stop is named by the group and its size ("auth, group of 2 components"; "prod, account of 3 components"), and each box in a group says so after its type, its visual group before its account ("fn-authorizer, Lambda, in auth, in account prod"). Once the project has an account, a box in none says "in the default account"; before that, every box is, so nothing says it. A box isn't drawn inside its group in the page's structure, so the box's name carries the membership.
- **Account edits say where the boxes went,** since nothing at the focus shows it: "Moved fn-orders to prod, from the default account."; "Removed prod. Its 3 components are in the default account."; "Made Account 1 from the default account's 3 components." Reserving too much is a status message, announced politely when it starts and when it's fixed.
- **The canvas is never the only way.** The Components tab (each component with its type and status, each connection, and each group with its boxes), the workflow outline, and the profile table carry everything the canvas shows (§3, principle 3). Each row selects what it names, as clicking it on the canvas does.

## 11. How M7 builds it

The [Roadmap](https://github.com/alanbickel/wind-tunnel/issues/32)'s M7 ("Canvas-first", [#188](https://github.com/alanbickel/wind-tunnel/issues/188)) cut the screen over in place: the app worked after every PR, with no feature flag, since there were no outside users. In order: the shell (full-bleed canvas, top bar, inspector, [#190](https://github.com/alanbickel/wind-tunnel/issues/190)); node cards with badges; selecting a finding; the workload editor ([#178](https://github.com/alanbickel/wind-tunnel/issues/178)); workflows on the canvas ([#197](https://github.com/alanbickel/wind-tunnel/issues/197)); the timeline dock ([#237](https://github.com/alanbickel/wind-tunnel/issues/237)); and the player, which isn't built (§7).

[#246](https://github.com/alanbickel/wind-tunnel/issues/246) reworked §2's regions and §5's rules in slices, each listed on it: the screen's state held in one place, the run as a selection with the run group in the dock, the dock's tabs, the inspector as a full-height column, and how to connect on the canvas ([#274](https://github.com/alanbickel/wind-tunnel/issues/274)). It's built.

## 12. Not yet

- **Point-in-time investigation.** A scrubber on the timeline that shows the boxes as they were at a moment: drag to 31 s and see orders-db refusing. Until then, the badges show the whole run.
- **Labels on the arrows** after a run (the rate along an edge, its share of failures). The run's metrics are kept per component, not per edge, so they'd need per-edge totals first.
- **Patterns in the Library:** a few components already connected, such as an API in front of a function and its database, added in one go.
- **Comparing a run with the one before**, and saying what changed since the run. Both need a comparison of two models. In the [Backlog milestone](https://github.com/alanbickel/wind-tunnel/milestone/8).
- **A "take this fix" control** on a finding's fix, which needs a fix to name its component, setting, and value. Also in the Backlog.
- **A "new random seed" control**, worth adding once runs can be compared.

## The mocks

[`mocks/project-screen.html`](mocks/project-screen.html) is the sketch this page shows: one page with a switcher for each state in [§5](#5-selection-and-focus)'s map. Run `npm run dev` and open `/docs/design/mocks/project-screen.html` to use it; GitHub shows HTML as source. Its PNGs are some of its states, taken with `#<state>` on the URL. It isn't kept in step with the app or with this page, which is the authority where they differ.
