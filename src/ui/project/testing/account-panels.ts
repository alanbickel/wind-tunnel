import { fireEvent, screen, within } from "@testing-library/react";
import type { ProjectRecord } from "../../../application/ports/project-record";
import { sampleRecord } from "../../../application/testing/sample-record";
import type { Project } from "../../../domain/model/project";
import { revealButton } from "./canvas-panels";
import { detailsHeading } from "./render-opened-project";

// What the account tests share. The sample has Backend (Function, Table) as
// a visual group; API is in none.

/**
 * The sample with an account of each list of ids: the first is prod, with
 * id acct-1; the rest acct-2, acct-3, ….
 */
export function projectWithAccounts(
  componentIds: readonly string[][],
): Project {
  const { project } = sampleRecord;
  const accountGroups = componentIds.map((ids, index) => ({
    id: `acct-${String(index + 1)}`,
    name: index === 0 ? "prod" : `acct-${String(index + 1)}`,
    componentIds: ids,
    quotas: {},
  }));
  return {
    ...project,
    architecture: { ...project.architecture, accountGroups },
  };
}

/** prod, of API and Function; Table is in the default account. */
export const PROD = projectWithAccounts([["api", "fn"]]);

/** prod, of API and Function, and acct-2, of Table alone. */
export const TWO = projectWithAccounts([["api", "fn"], ["table"]]);

/** The account groups the saved record has, as their names and members. */
export function accountsOf(
  record: ProjectRecord,
): [string, readonly string[]][] {
  return record.project.architecture.accountGroups.map((g) => [
    g.name,
    g.componentIds,
  ]);
}

/** Focuses a button and presses it, as Enter or Space does. */
export function press(button: HTMLElement): void {
  button.focus();
  fireEvent.click(button);
}

/** Selects what a row of the dock's lists names. */
export function select(name: string | RegExp): void {
  press(revealButton(name));
}

/** Details, which holds the selection's inspector. */
export function details(): HTMLElement {
  return screen.getByRole("region", { name: "Details" });
}

/** Details' polite region, which says what an edit in it did. */
export function detailsRegion(): HTMLElement {
  const region = detailsHeading()
    .closest("div[class]")
    ?.parentElement?.querySelector(':scope > [role="status"]');
  if (!(region instanceof HTMLElement)) throw new Error("No Details region");
  return region;
}

/** The top bar's Undo, named for the step it would undo. */
export function undoText(): string | null {
  return within(screen.getByRole("banner")).getByRole("button", {
    name: /^Undo\b/,
  }).textContent;
}

/** The Name field of the account's inspector. */
export function nameField(): HTMLInputElement {
  return within(details()).getByRole("textbox", { name: "Name" });
}
