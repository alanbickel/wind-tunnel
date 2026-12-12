// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import {
  accountsOf,
  details,
  nameField,
  PROD,
  press,
  projectWithAccounts,
  select,
  undoText,
} from "./testing/account-panels";
import { dockRegion } from "./testing/canvas-panels";
import {
  detailsHeading,
  renderOpenedProject,
  savedRecord,
} from "./testing/render-opened-project";

/** Types into the field and leaves it, as a user tabbing on would. */
function typeAndLeave(input: HTMLInputElement, text: string): void {
  input.focus();
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

/** A quota's field in Details, by its label. */
function quotaField(label: string): HTMLInputElement {
  return within(details()).getByRole<HTMLInputElement>("textbox", {
    name: label,
  });
}

/** The sample with every box in the default account. */
const NO_ACCOUNTS = projectWithAccounts([]);

/** What prod stores for a type, in the saved record. */
const storedFor = (
  record: Parameters<typeof accountsOf>[0],
  type: string,
): unknown => record.project.architecture.accountGroups[0]?.quotas[type];

// An account's Quotas, the default account's, and a box's Account limits
// (UX §4, "Accounts"). prod holds API (API Gateway) and Function (Lambda);
// Table (DynamoDB) is in the default account and has no account limits.

describe("OpenedProject's account quotas", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(cleanup);

  // Fails if an account's sections aren't headed by type and count in the
  // order its members joined (Function, then API), or a default quota isn't
  // marked "AWS default".
  it("shows an account's quotas by type, unchanged ones as AWS's default", () => {
    renderOpenedProject({ project: PROD });
    select(/^prod: /);

    const sections = within(details()).getAllByRole("group");
    const headings = sections.map((s) => s.getAttribute("aria-label"));
    expect(headings).toContain("API Gateway · 1 API");
    expect(headings).toContain("Lambda · 1 function");
    expect(quotaField("Concurrency").value).toBe("1000");
    expect(within(details()).getAllByText("AWS default")).toHaveLength(3);
  });

  // Fails if a change doesn't save as one undo step naming the account and
  // quota, stores a value equal to the default, or Reset keeps the key.
  it("saves a quota that differs, and Reset drops it", async () => {
    const { projects } = renderOpenedProject({ project: PROD });
    select(/^prod: /);

    typeAndLeave(quotaField("Concurrency"), "50");
    const changed = await savedRecord(
      projects,
      (r) => storedFor(r, "lambda") !== undefined,
    );
    expect(storedFor(changed, "lambda")).toEqual({ concurrency: 50 });
    expect(undoText()).toBe("Undo change prod's concurrency");

    press(
      within(details()).getByRole("button", {
        name: "Reset Concurrency to 1,000",
      }),
    );
    const reset = await savedRecord(
      projects,
      (r) => storedFor(r, "lambda") === undefined,
    );
    expect(reset.project.architecture.accountGroups[0]?.quotas).toEqual({});
    expect(undoText()).toBe("Undo reset prod's concurrency");
  });

  // Fails if a draft outside the descriptor's range saves, or shows no message.
  it("doesn't save a quota outside its range", async () => {
    const { projects } = renderOpenedProject({ project: PROD });
    select(/^prod: /);

    typeAndLeave(quotaField("Request rate"), "0");

    expect(quotaField("Request rate").getAttribute("aria-invalid")).toBe(
      "true",
    );
    const lookup = await projects.get(PROD.id);
    expect(lookup.status).toBe("missing");
  });

  // Fails if the default account shows fields, or Make it an account doesn't
  // move every box into one new account as one named undo step, announce it,
  // select the account, and focus its name.
  it("makes an account of the default account, from the mouse", async () => {
    const { projects } = renderOpenedProject({ project: NO_ACCOUNTS });
    select(/^Default account: /);
    expect(within(details()).getByText("Quotas · AWS defaults")).toBeTruthy();
    expect(within(details()).getByText("Concurrency 1,000")).toBeTruthy();
    expect(within(details()).queryAllByRole("textbox")).toEqual([]);

    press(
      within(details()).getByRole("button", { name: "Make it an account" }),
    );

    const saved = await savedRecord(
      projects,
      (r) => accountsOf(r).length === 1,
    );
    expect(accountsOf(saved)).toEqual([["Account 1", ["api", "fn", "table"]]]);
    // In the dock's region: the new account's own Details starts silent.
    expect(dockRegion().textContent).toBe(
      "Made Account 1 from the default account's 3 components.",
    );
    expect(detailsHeading().textContent).toBe("Account 1 · Account");
    expect(document.activeElement).toBe(nameField());
    expect(undoText()).toBe("Undo make Account 1 from the default account");
  });

  // Fails if Make it an account can't be pressed from the keyboard, as Enter
  // does a button.
  it("makes an account of the default account, from the keyboard", async () => {
    const { projects } = renderOpenedProject({ project: NO_ACCOUNTS });
    select(/^Default account: /);
    const button = within(details()).getByRole("button", {
      name: "Make it an account",
    });
    button.focus();

    fireEvent.click(button);

    await savedRecord(projects, (r) => accountsOf(r).length === 1);
  });

  // Fails if the default account lists a section for a type none of its
  // boxes is: here only Table, with no account limits, is in it.
  it("shows no quotas for a default account without types that have them", () => {
    renderOpenedProject({ project: PROD });
    select(/^Default account: /);

    expect(within(details()).queryByText("Quotas · AWS defaults")).toBeNull();
  });

  // Fails if a box in the default account lacks Change… or its line, or
  // Change… doesn't make the account, select it, and focus that quota.
  it("Change… on a box in the default account makes the account and focuses the quota", async () => {
    const { projects } = renderOpenedProject({ project: NO_ACCOUNTS });
    select("Function (Lambda)");
    expect(within(details()).getByText("Account limits")).toBeTruthy();
    expect(
      within(details()).getByText(
        "Shared in the default account, at AWS's default.",
      ),
    ).toBeTruthy();

    press(
      within(details()).getByRole("button", { name: "Change Concurrency" }),
    );

    await savedRecord(projects, (r) => accountsOf(r).length === 1);
    expect(detailsHeading().textContent).toBe("Account 1 · Account");
    expect(document.activeElement).toBe(quotaField("Concurrency"));
  });

  // Fails if a box in a named account shows Change…, or its account isn't a
  // link that selects it, or a type without limits gets a section.
  it("shows a box its account as a link, and nothing for a type without limits", () => {
    renderOpenedProject({ project: PROD });
    select("Function (Lambda)");

    expect(
      within(details()).getByText(/Concurrency 1,000 · shared in/),
    ).toBeTruthy();
    expect(
      within(details()).queryByRole("button", { name: /^Change/ }),
    ).toBeNull();
    press(within(details()).getByRole("button", { name: "prod" }));
    expect(detailsHeading().textContent).toBe("prod · Account");

    select("Table (DynamoDB)");
    expect(screen.queryByText("Account limits")).toBeNull();
  });
});
