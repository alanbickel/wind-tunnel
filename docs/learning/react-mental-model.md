# React: Mental Model and Pitfalls

React behaviors that surprise someone new to it, collected while building Wind Tunnel. Each entry has the surprise, why React works that way, the fix, where it shows up in this codebase, and a source on react.dev.

The model underneath most of them: **a component is a function from props and state to UI.** On any state change, React calls the function again, compares the new output with the last, and changes only the DOM that differs. React doesn't track which values a component reads; it re-runs the component and diffs the result.

---

### `useState(fn)` runs `fn` once; it doesn't subscribe to it

Passing a function to `useState` makes it an _initializer_: React calls it on the first render and keeps the result as the initial state. It never calls it again, and nothing about the function is reactive. `useState(fn())` behaves the same, but calls `fn` on every render and throws the result away after the first.

**Why it bites:** coming from signals (Solid, Vue), a function looks like something React will watch. State changes only through its setter.
**Fix:** pass the function, not its result, when the initial value is costly or reads the outside world (storage, parsing).
**In Wind Tunnel:** the theme menu reads the saved theme from `localStorage` this way ([#37](https://github.com/alanbickel/wind-tunnel/pull/37)).
**Source:** [Avoiding recreating the initial state](https://react.dev/reference/react/useState#avoiding-recreating-the-initial-state). In Strict Mode, React calls initializers twice in development to catch impure ones.

### A state change re-renders the component and everything under it

When a component's state changes, React re-renders it and, recursively, every component it renders, whether or not their props changed. A re-render is a function call and a diff, not DOM work: React touches only the DOM nodes that differ.

**Why it bites:** state high in the tree that changes often (a hover, a keystroke, a pointer position) makes everything below it re-render on each change.
**Fix:** see the next two entries before reaching for `memo`.
**In Wind Tunnel:** each run snapshot, several a second, re-renders the project screen, which holds the run: the top bar, the Run tab's tables, and four charts. `OpenedProject` wraps the architecture in `memo`, and keeps each of its props the same object while what it holds is, so the diagram doesn't redraw. Fine at today's sizes; the first place to watch as the run screen grows.
**Source:** [Render and commit](https://react.dev/learn/render-and-commit)

### `memo` is an optimization, not state management: move state down first

`memo` skips re-rendering a component whose props haven't changed. Wrapping components in it to stop a volatile parent re-rendering them treats the symptom. react.dev's own advice is to keep state as low in the tree as it's needed ("don't keep transient state like forms and whether an item is hovered at the top of your tree"), and to let wrapper components take their content as `children`, which don't re-render when the wrapper's state changes.

**Why it bites:** `memo` breaks silently when a prop is a new object or function on each render, so a codebase that leans on it needs `useMemo` and `useCallback` everywhere to keep it working. React Compiler adds that memoization automatically at build time.
**Fix:** put state in the component that uses it; pass content as `children`; memoize only what you've measured.
**Source:** [`memo`: Should you add memo everywhere?](https://react.dev/reference/react/memo#skipping-re-rendering-when-props-are-unchanged)

### Keep fast-changing values out of React state

A value that changes on every frame, like a drag position, shouldn't be React state at all: each change would re-render. Keep it in a ref or an external store and update the DOM directly (a CSS transform), committing to state only when the gesture ends. Where a component needs a slice of a store, it subscribes to just that slice, which brings back fine-grained updates from outside React.

**In Wind Tunnel:** React Flow keeps nodes and edges in its own store, and each node subscribes to its own part, so dragging one node doesn't re-render the others. Our `Diagram` wrapper never sees that machinery.
**Source:** [Referencing values with refs](https://react.dev/learn/referencing-values-with-refs), [`useSyncExternalStore`](https://react.dev/reference/react/useSyncExternalStore)

### A context change re-renders every component that reads it

When a context provider's `value` changes (compared with `Object.is`), every component under it that reads the context re-renders, and `memo` doesn't stop it. A provider whose value is a new object on each render re-renders all its readers every time.

**Fix:** keep a context's value stable (`useMemo`), split contexts that change at different rates, and keep things the browser can do itself out of React.
**In Wind Tunnel:** the theme is CSS custom properties, not a context. Changing it sets one attribute on `<html>`, and the browser re-resolves every `var()` without React re-rendering anything ([ADR-0012](../adr/0012-style-the-ui-with-css-tokens-and-css-modules.md)).
**Source:** [`useContext` caveats](https://react.dev/reference/react/useContext#caveats)

### State is a snapshot: it changes on the next render, not now

Calling a setter doesn't change the variable in the code that's running; the new value arrives on the next render. Two clicks before React re-renders both see the old state.

**Fix:** to make sure something runs once, guard it with a `useRef`, which changes immediately.
**In Wind Tunnel:** `useCreateFromTemplate`, `useSimulationRun`, and `useStoragePersistence` guard with refs so a double click can't start two creates or two runs.
**Source:** [State as a snapshot](https://react.dev/learn/state-as-a-snapshot)

### To reset state when a prop changes, set it during render, not in an effect

A `useState` value starts from its initial value once; a later prop doesn't reach it. The obvious fix, an effect that copies the prop into state, renders the stale value first, then again with the new one.

**Why it bites:** in Solid a derived value just follows its source. In React, state that should follow a prop has to be told to.
**Fix:** first, see whether the state can go: compute the value during render, or give the component a `key` so React starts it fresh. If neither fits, keep the prop you last saw in state, and when it differs, set both during render, behind that guard. React throws away that render's output and renders again at once, so nothing stale reaches the screen.
**In Wind Tunnel:** a field's draft starts again when the saved value changes (`useDraft`), and `useProjectEdits` starts from a newly loaded record. Details keys each component's fields by its id, so a draft can't carry over to the next component.
**Source:** [Adjusting some state when a prop changes](https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes)

### A function created during render is a new function every render

Functions and objects written inside a component are recreated on every render, so an effect that depends on one re-runs every render too.

**Fix:** wrap the function in `useCallback` (or the object in `useMemo`) with the values it depends on, or define it outside the component.
**In Wind Tunnel:** `useLoad(load)` runs `load` when it changes, so each screen wraps `load` in `useCallback`; without it, a screen would reload on every render ([UI guide](../architecture/user-interface.md#patterns-youll-see)).
**Source:** [`useCallback`](https://react.dev/reference/react/useCallback)

### A ref callback runs again whenever it's a new function

`ref` takes a function as well as a ref object. React calls it with the DOM node when the element mounts, which makes it a simple way to focus something as it appears, with no effect. In SolidJS, `ref={fn}` runs once, when the element is created, and nothing re-runs it. In React, if the function is a new one on a render, React calls the old one with `null` (or runs the cleanup it returned) and then calls the new one with the node again. An inline `ref={(el) => el?.focus()}` therefore takes the focus back on every render, even while the user is moving through a menu with the arrow keys.

**Fix:** use a function defined outside the component, or wrap it in `useCallback`, so it stays the same function and runs only when the element mounts and unmounts.
**In Wind Tunnel:** the settings menu and a box's Account menu pass `focusChecked` (`src/ui/shared/menu-keys.ts`), a module-level function, so the checked item takes the focus once, as the menu opens.
**Source:** [`ref` callback function](https://react.dev/reference/react-dom/components/common#ref-callback)

### Rendering away the focused element drops the focus to `<body>`

When a render takes out the element that has the focus, React removes its DOM node and does nothing about the focus. The browser moves it to `<body>`, so a keyboard user is sent back to the top of the page, and a screen reader says nothing useful. Solid behaves the same: neither framework owns the focus. What changes in React is how easily it happens. A component whose output depends on state (`items.length === 0 ? <p>None left</p> : <Picker />`) swaps the focused picker for a line of text as a side effect of the render.

**Fix:** before an edit that can take away the focused control, decide where the focus goes next, and move it there with a ref once the new output is on the page.
**In Wind Tunnel:** `useFocusAfterEdit` moves the focus after Remove from group or Remove from account to the next box's button, or to the Add a component picker after the last. Adding the last candidate from an account's picker replaces it with "Every component is in this account.", so it asks for the added box's Remove from account instead. A group's picker still drops the focus to `<body>` there.
**Source:** [Manipulating the DOM with refs](https://react.dev/learn/manipulating-the-dom-with-refs): focusing a node has "no built-in way" in React, and needs a ref.
