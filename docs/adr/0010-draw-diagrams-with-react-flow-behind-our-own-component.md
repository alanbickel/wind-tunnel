# ADR-0010: Draw architecture diagrams with React Flow, behind our own component

- **Status:** Accepted
- **Date:** 2026-10-17

## Context

M3 shows a project's architecture: its components as boxes, and its edges as arrows between them. Each component's position is already stored in the project's `layout` ([ADR-0004](0004-persist-projects-in-indexeddb.md), [ADR-0008](0008-ports-exchange-project-records.md)), and the bundled templates ship with one, so the view doesn't need automatic layout.

The MVP view is read-only, but later work is not: editing architectures on the canvas and animating requests along edges are both planned (MVP design §1). Pan, zoom, dragging, connecting nodes, and edge routing are a lot to build by hand.

Diagram libraries have their own node, edge, and event types. If those types spread through the UI, every screen that shows a diagram depends on the library, and replacing it (with another library, or our own SVG) means rewriting them all.

## Decision

Use [React Flow](https://reactflow.dev/) (`@xyflow/react`, MIT). Its nodes are React components, and it handles pan, zoom, editing, and animated edges.

**Only `src/ui/diagram/` imports `@xyflow/react`.** That folder exports a `Diagram` component whose props are our own types: nodes (ID, label, component type, position) and edges (ID, source, target). It converts them to React Flow's types inside. When editing arrives, it adds callbacks in our own terms (a node moved, an edge was added), not React Flow's change events.

Consumers, such as the architecture view, map a project into those props and render `<Diagram>`. They never see a React Flow type.

ESLint enforces the boundary: importing `@xyflow/react` in `src/ui/` or `src/adapters/` outside `src/ui/diagram/` is an error. (`domain/` and `application/` already reject every unapproved package.)

## Consequences

- Replacing React Flow means rewriting one folder. Consumers and their tests don't change.
- The wrapper costs some code: our own node and edge types, and a mapping in each direction once editing exists. Features we want from React Flow must be added to `Diagram`'s props first, which slows down their first use.
- `Diagram`'s props must not leak React Flow types (for example, by re-exporting its `Node`). ESLint can't see that; reviewers check it.
- React Flow adds to the bundle, and its stylesheet must be imported.

## Addendum, 2026-10-25

**Context.** M6 makes the diagram's components and edges selectable ([#85](https://github.com/alanbickel/wind-tunnel/issues/85), [UX design §4.1](../design/user-experience.md#41-selection)): a click on a box or an arrow shows its settings in the Details tab. The decision above calls the MVP view read-only and says what editing will add to `Diagram`, but not selecting, which changes nothing in the project.

**What changed.** Selecting fits the decision as written: `Diagram` gained a `selected` prop and an `onSelect` callback in our own types (`DiagramItem`: a node or an edge, by id), and the React Flow events stay inside `src/ui/diagram/`. The diagram is still read-only in the sense this ADR meant: nothing can be moved, connected, or deleted. React Flow's own selection stays off (`elementsSelectable={false}`); the diagram marks the selection it's given, so the project screen holds the one selection that the diagram, its text version, and Details share. Without `onSelect`, `Diagram` is as it was: nothing takes a tab stop or answers a click.

## Addendum, 2026-10-30

**Context.** M6 lets a user connect components by drawing on the diagram ([#96](https://github.com/alanbickel/wind-tunnel/issues/96), [UX design §2.1](../design/user-experience.md#21-model-your-own-system) step 5). The 2026-10-25 addendum said nothing on the canvas could be connected.

**What changed.** Connecting fits the decision as written, as selecting did: `Diagram` gained an `onConnect` callback in our own types (`DiagramConnection`: a source and a target node, by id), and React Flow's `onConnect` and `isValidConnection` stay inside `src/ui/diagram/`. Given `onConnect`, the boxes' handles become connectable, and the diagram refuses a drag from a box to itself or a second arrow the same way (`canConnect`) before it's reported. The diagram doesn't add the arrow itself: the project screen saves the edge, and the arrow appears when the content it's given has it. Nothing can be moved or deleted on the canvas yet; without `onConnect`, nothing can be connected.

## Addendum, 2026-11-03

**Context.** M6 lets a user move the diagram's boxes, by mouse and by keyboard, and saves where they go ([#106](https://github.com/alanbickel/wind-tunnel/issues/106), [UX design §2.4](../design/user-experience.md#24-add-a-component-and-remove-one) step 1). The 2026-10-30 addendum said nothing on the canvas could be moved.

**What changed.** Moving fits the decision as written, as selecting and connecting did: `Diagram` gained an `onMove` callback in our own types (`DiagramMove`: a node, by id, and its new position), and React Flow's drag events and node changes stay inside `src/ui/diagram/` (`useNodeMoves`). The canvas draws a box being moved where it was put and reports the move once, when the drag ends or a run of arrow key presses pauses. The project screen saves it in the layout, and the box then stays where the content it's given puts it. React Flow moves only its own selected box with the arrow keys, and its selection is off here, so the canvas moves the focused box itself and keeps the keys from React Flow. Nothing can be deleted on the canvas yet; without `onMove`, nothing can be moved.

## Addendum, 2026-11-05

**Context.** M6 shows a selected workflow's path on the diagram, and a selected step's component and the edge its call arrives on ([#121](https://github.com/alanbickel/wind-tunnel/issues/121), [UX design §4.1](../design/user-experience.md#41-selection)). A step marks a box and an arrow at once, which the single `selected` item the 2026-10-25 addendum quotes can't say.

**What changed.** The `selected` prop is now `marks`, in our own types (`DiagramMarks`: the `selected` items, and the items on a `path`), and the classes that draw them stay inside `src/ui/diagram/`. The decision is unchanged: the diagram still marks only what it's given, and React Flow's own selection stays off.

## Addendum, 2026-11-11

The UX design was rewritten for M7 ([#188](https://github.com/alanbickel/wind-tunnel/issues/188)), and its sections were renumbered. The links above to its §4.1, §2.1, and §2.4 were written for the M6 version, [kept at its last commit](https://github.com/alanbickel/wind-tunnel/blob/6ef2e1e9ace6a3cb9a419bc9187fa3c2b8869d38/docs/design/user-experience.md). Selection is now the new page's [§5](../design/user-experience.md#5-selection-and-focus), and connecting and moving boxes its [§4](../design/user-experience.md#4-the-canvas). This decision is unchanged.

## Addendum, 2026-11-30

**Context.** M8 draws visual groups on the canvas ([#354](https://github.com/alanbickel/wind-tunnel/issues/354), [UX design §4](../design/user-experience.md#4-the-canvas)). A group is a boundary round several boxes, which React Flow's own `group` node and `parentId` sub-flows could model, but those make membership a property of the node and move children with their parent.

**What changed.** `DiagramContent` gained `groups`, in our own types (`DiagramGroup`: an `id`, a `label`, a `kind` that picks the boundary's look, and the `nodeIds` of its boxes). Membership stays the group's list, as [ADR-0026](0026-keep-visual-groups-in-the-layout.md) decides, so the canvas uses a node type of its own (`group-boundary`) with no `parentId`, and fits its rectangle to the boxes' held positions and measured sizes (`groupBoundsOf`), so dragging a box stretches it live. It is drawn as a React Flow node with a negative `zIndex`, which puts it under the boxes and the arrows; a larger boundary sits under a smaller one it overlaps. React Flow's types stay inside `src/ui/diagram/`. For now the boundary is inert: no pointer events, no tab stop, no drag.

**Under the arrows.** The issue feared a node layer would draw over the edge layer, and said to draw the boundaries in a layer under the edges if so. React Flow gives an edge a `zIndex` of its own (0 by default) in the same stacking context as the nodes, so a node at a negative `zIndex` should be under the arrows. We went with the node, on that reading of React Flow; the check in a browser is the maintainer's, and if the arrows are covered, the boundaries move to a layer under the edges.

**Selecting a group.** Later the same day ([#355](https://github.com/alanbickel/wind-tunnel/issues/355)), a boundary stopped being inert where the diagram can select: it takes clicks and a tab stop, and Enter selects it. It is still inert in a read-only diagram, and still can't be dragged. `Diagram`'s props didn't change; the [user interface guide](../architecture/user-interface.md) says how it works.

**Moving a group.** Later the same day ([#356](https://github.com/alanbickel/wind-tunnel/issues/356)), a group became movable, as boxes did in the 2026-11-03 addendum: `Diagram` gained an `onGroupMove` callback in our own types (`DiagramGroupMove`: a group's id, and the offset its boxes moved by, as the `moveGroup` command takes it). Given it, a boundary can be dragged, or moved with the arrow keys once it has the focus, and the move is reported once, on the same terms as a box's. React Flow's drag of the boundary stays inside `src/ui/diagram/` (`useNodeMoves`): the canvas moves the group's boxes and lets the boundary fit them, rather than make them React Flow children, so membership stays the group's list. Without `onGroupMove`, no group can be moved.
