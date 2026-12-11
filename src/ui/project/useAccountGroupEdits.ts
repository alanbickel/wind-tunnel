import { useCallback } from "react";
import {
  addedToAccountText,
  goneAccountsText,
  removedFromAccountText,
} from "../../application/details/account-group-text";
import {
  addToAccountGroup,
  makeAccountGroup,
  removeFromAccountGroup,
  type AddToAccountGroupInput,
} from "../../application/edits/account-group-edits";
import {
  addToAccountGroupName,
  makeAccountGroupName,
  removeFromAccountGroupName,
} from "../../application/edits/account-group-step-names";
import { useUseCases } from "../app/useUseCases";
import { focusInDock } from "./dock/focus-in-dock";
import { editGroups, tookAway, type GroupEditsInput } from "./useGroupEdits";

/**
 * Making an account and moving a component between accounts, from the
 * box's inspector (UX design §4, "Accounts"): each one undo step, named
 * for what it did. Unlike a visual group edit, each makes a run out of
 * date, since accounts are in the architecture (ADR-0026). Renaming an
 * account is its name field's, and removing one is `AddAndRemove`'s, as
 * any remove is.
 */
export interface AccountGroupEdits {
  /**
   * Makes an account of the component, named with the first free
   * "Account N", taking it out of the account it was in, and selects the
   * new account with its name field focused, since naming it is next.
   */
  readonly make: (componentId: string) => void;
  /**
   * Moves the component to the account. Returns what to announce: "Moved
   * fn-orders to prod, from staging.", and, if that left staging empty,
   * that it went. Undefined if nothing changed.
   */
  readonly add: (input: AddToAccountGroupInput) => string | undefined;
  /**
   * Moves the component to the default account. Returns what to announce:
   * "Moved fn-orders to the default account, from prod.", and, if that
   * left prod empty, that it went. Undefined if nothing changed, or if it
   * took the selected account away: then, as a remove does, the selection
   * clears, the focus moves to the Components tab's list, and the dock
   * announces it (UX design §5).
   */
  readonly removeFrom: (componentId: string) => string | undefined;
}

/** What account edits save through, select with, and say: a group edit's. */
export type AccountGroupEditsInput = GroupEditsInput;

/** The account edits of a project screen. */
export function useAccountGroupEdits(
  input: AccountGroupEditsInput,
): AccountGroupEdits {
  const make = useMake(input);
  const add = useAddToAccount(input);
  const removeFrom = useRemoveFromAccount(input);
  return { make, add, removeFrom };
}

/** Make, as `AccountGroupEdits` describes it. */
function useMake({
  edits,
  selecting,
}: AccountGroupEditsInput): AccountGroupEdits["make"] {
  const { newAccountGroup } = useUseCases();
  const { edit } = edits;
  const { selectWithin } = selecting;
  return useCallback(
    (componentId: string) => {
      const input = newAccountGroup.execute({ componentId });
      const change = editGroups(edit, {
        command: (record) => makeAccountGroup(record, input),
        name: (record) => makeAccountGroupName(record, input),
      });
      if (change === undefined) return;
      // Its name field, since naming it is next, as a new visual group's.
      selectWithin({ kind: "group", groupId: input.groupId }, "name");
    },
    [newAccountGroup, edit, selectWithin],
  );
}

/** Add, as `AccountGroupEdits` describes it. */
function useAddToAccount({
  edits,
}: AccountGroupEditsInput): AccountGroupEdits["add"] {
  const { edit } = edits;
  return useCallback(
    (input: AddToAccountGroupInput) => {
      const change = editGroups(edit, {
        command: (record) => addToAccountGroup(record, input),
        name: (record) => addToAccountGroupName(record, input),
      });
      if (change === undefined) return undefined;
      return (
        addedToAccountText(change.before, input) + goneAccountsText(change)
      );
    },
    [edit],
  );
}

/** Remove from account, as `AccountGroupEdits` describes it. */
function useRemoveFromAccount(
  input: AccountGroupEditsInput,
): AccountGroupEdits["removeFrom"] {
  const { edit } = input.edits;
  const { selection, clear } = input.selecting;
  const { componentsListRef, announce } = input.changes;
  return useCallback(
    (componentId: string) => {
      const target = { componentId };
      const change = editGroups(edit, {
        command: (record) => removeFromAccountGroup(record, target),
        name: (record) => removeFromAccountGroupName(record, target),
      });
      if (change === undefined) return undefined;
      const said =
        removedFromAccountText(change.before, target) +
        goneAccountsText(change);
      if (!tookAway(selection, change.after)) return said;
      clear();
      focusInDock(componentsListRef.current);
      announce(said);
      return undefined;
    },
    [edit, selection, clear, componentsListRef, announce],
  );
}
