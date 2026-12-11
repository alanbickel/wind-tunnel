import { describe, expect, it } from "vitest";
import type { AccountGroup } from "../../domain/model/project";
import {
  addToAccountGroup,
  removeFromAccountGroup,
} from "../edits/account-group-edits";
import type { ProjectRecord } from "../ports/project-record";
import { sampleRecord } from "../testing/sample-record";
import {
  addedToAccountText,
  goneAccountsText,
  removedAccountText,
  removedFromAccountText,
} from "./account-group-text";

const account = (
  id: string,
  componentIds: readonly string[],
): AccountGroup => ({ id, name: id, componentIds, quotas: {} });

const withAccounts = (...accountGroups: AccountGroup[]): ProjectRecord => ({
  ...sampleRecord,
  project: {
    ...sampleRecord.project,
    architecture: { ...sampleRecord.project.architecture, accountGroups },
  },
});

/** Function and API in "prod", Table alone in "staging". */
const twoAccounts = withAccounts(
  account("prod", ["fn", "api"]),
  account("staging", ["table"]),
);

describe("account edit announcements", () => {
  // Fails if a move doesn't name the account it left, by name, or calls the
  // implicit account anything but "the default account" (UX §10).
  it("names the component, where it went, and where from", () => {
    const onlyProd = withAccounts(account("prod", ["fn"]));

    expect(
      addedToAccountText(onlyProd, { groupId: "prod", componentId: "table" }),
    ).toBe("Moved Table to prod, from the default account.");
    expect(removedFromAccountText(twoAccounts, { componentId: "fn" })).toBe(
      "Moved Function to the default account, from prod.",
    );
    expect(
      addedToAccountText(twoAccounts, {
        groupId: "prod",
        componentId: "table",
      }),
    ).toBe("Moved Table to prod, from staging.");
  });

  // Fails if removing an account doesn't count its components, or doesn't
  // say "component is" for one.
  it("says where a removed account's components went", () => {
    expect(removedAccountText(twoAccounts, { groupId: "prod" })).toBe(
      "Removed prod. Its 2 components are in the default account.",
    );
    expect(removedAccountText(twoAccounts, { groupId: "staging" })).toBe(
      "Removed staging. Its component is in the default account.",
    );
  });

  // Fails if an account a move left empty isn't said to be gone, or one
  // that's still there is.
  it("says which accounts a move left empty, and only those", () => {
    const tableToProd = addToAccountGroup(twoAccounts, {
      groupId: "prod",
      componentId: "table",
    });
    const fnOut = removeFromAccountGroup(twoAccounts, { componentId: "fn" });

    expect(goneAccountsText({ before: twoAccounts, after: tableToProd })).toBe(
      " staging is gone: it had no other boxes.",
    );
    expect(goneAccountsText({ before: twoAccounts, after: fnOut })).toBe("");
  });
});
