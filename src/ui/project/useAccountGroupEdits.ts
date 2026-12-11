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
import { editGroups } from "./useGroupEdits";
import type { ProjectEdits } from "./useProjectEdits";
import type { ProjectSelection } from "./useSelection";

/**
 * Making an account and moving a component between accounts, from the
 * box's inspector (UX design §4, "Accounts"): each one undo step, named
 * for what it did. Unlike a visual group edit, each makes a run out of
 * date, since accounts are in the architecture (ADR-0026). Renaming and
 * removing an account are the account's own inspector's.
 */
export interface AccountGroupEdits {
  /**
   * Makes an account of the component, named with the first free
   * "Account N", taking it out of the account it was in, and selects the
   * new account with the focus on the inspector's heading.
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
   * left prod empty, that it went. Undefined if nothing changed.
   */
  readonly removeFrom: (componentId: string) => string | undefined;
}

/** What account edits save through, and select with. */
export interface AccountGroupEditsInput {
  readonly edits: ProjectEdits;
  readonly selecting: ProjectSelection;
}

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
      selectWithin({ kind: "group", groupId: input.groupId }, "heading");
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
function useRemoveFromAccount({
  edits,
}: AccountGroupEditsInput): AccountGroupEdits["removeFrom"] {
  const { edit } = edits;
  return useCallback(
    (componentId: string) => {
      const input = { componentId };
      const change = editGroups(edit, {
        command: (record) => removeFromAccountGroup(record, input),
        name: (record) => removeFromAccountGroupName(record, input),
      });
      if (change === undefined) return undefined;
      return (
        removedFromAccountText(change.before, input) + goneAccountsText(change)
      );
    },
    [edit],
  );
}
