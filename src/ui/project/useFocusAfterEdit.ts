import { useCallback, useLayoutEffect, useRef, type RefCallback } from "react";

/** Elements that can take the focus after an edit, by a key of the caller's. */
export interface FocusAfterEdit {
  /** Gives an element a ref, so it can be found by its key. */
  readonly target: (key: string) => RefCallback<HTMLElement>;
  /**
   * Asks for the element with the key to take the focus once the
   * component has drawn again. Ask only for an edit that changed
   * something, so a redraw follows.
   */
  readonly after: (key: string) => void;
}

/**
 * Puts the focus on one of a component's elements after an edit redraws
 * it, when the element that had the focus goes, or the one to take it is
 * only drawn by the edit: a group's Remove from group sends it to the next
 * box's, or to the picker under them. The elements are found by the refs
 * they were given, so a key may be any id.
 */
export function useFocusAfterEdit(): FocusAfterEdit {
  const found = useRef(new Map<string, HTMLElement>());
  const pending = useRef<string>(undefined);
  useLayoutEffect(() => {
    const wanted = pending.current;
    pending.current = undefined;
    if (wanted !== undefined) found.current.get(wanted)?.focus();
  });
  const target = useCallback(
    (key: string): RefCallback<HTMLElement> =>
      (element) => {
        if (element === null) found.current.delete(key);
        else found.current.set(key, element);
      },
    [],
  );
  const after = useCallback((key: string) => {
    pending.current = key;
  }, []);
  return { target, after };
}
