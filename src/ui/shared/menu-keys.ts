import type { FocusEvent, KeyboardEvent } from "react";

// The keyboard of a menu button's menu (WAI-ARIA APG, "Menu Button"),
// shared by the app's menus: the settings menu and a box's Account menu.

/** Every item of a menu, radio or not. */
const ITEM_SELECTOR = '[role="menuitemradio"], [role="menuitem"]';

/** Calls `leave` when the focus moves out of the element the event is on. */
export function closeOnLeave(
  event: FocusEvent<HTMLElement>,
  leave: () => void,
): void {
  if (event.currentTarget.contains(event.relatedTarget)) return;
  leave();
}

/** The menu's ref: as it mounts, focuses the checked item, or the first if none is. */
export function focusChecked(menu: HTMLElement | null): void {
  const checked = menu?.querySelector<HTMLElement>('[aria-checked="true"]');
  (checked ?? menu?.querySelector<HTMLElement>(ITEM_SELECTOR))?.focus();
}

/** Where a key moves the focus among the items, given their count and the focused one. */
type Mover = (count: number, current: number) => number;

const MOVES: Readonly<Record<string, Mover>> = {
  ArrowDown: (count, current) => (current + 1) % count,
  ArrowUp: (count, current) => (current - 1 + count) % count,
  Home: () => 0,
  End: (count) => count - 1,
};

/**
 * Escape and Tab close the menu (Tab's default is left alone, so the browser
 * moves on from the button); the other keys move the focus among the items.
 */
export function moveOrClose(
  event: KeyboardEvent<HTMLElement>,
  close: () => void,
): void {
  if (event.key === "Tab") {
    close();
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    close();
    return;
  }
  const move = MOVES[event.key];
  if (move === undefined) return;
  event.preventDefault();
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(ITEM_SELECTOR),
  ];
  const current = items.findIndex((item) => item === document.activeElement);
  items[move(items.length, current)]?.focus();
}
