import { describe, expect, it } from "vitest";
import type { AccountGroup } from "../../domain/model/project";
import type { ProjectRecord } from "../ports/project-record";
import { sampleRecord } from "../testing/sample-record";
import {
  addToAccountGroupName,
  makeAccountGroupName,
  removeAccountGroupName,
  removeFromAccountGroupName,
  renameAccountGroupName,
} from "./account-group-step-names";
import { makeAccountGroup } from "./account-group-edits";

/** The sample, with Function and API in "prod"; Table is in no account. */
const prod: AccountGroup = {
  id: "prod",
  name: "prod",
  componentIds: ["fn", "api"],
  quotas: {},
};
const withProd: ProjectRecord = {
  ...sampleRecord,
  project: {
    ...sampleRecord.project,
    architecture: {
      ...sampleRecord.project.architecture,
      accountGroups: [prod],
    },
  },
};

describe("the account group commands' undo names", () => {
  // Fails if a name uses an id where the screen shows a name, or a
  // command's name stops saying what it did.
  it("names each command in the screen's words", () => {
    expect(
      addToAccountGroupName(withProd, {
        groupId: "prod",
        componentId: "table",
      }),
    ).toBe("Move Table to prod");
    expect(removeFromAccountGroupName(withProd, { componentId: "fn" })).toBe(
      "Move Function to the default account",
    );
    expect(
      renameAccountGroupName(withProd, { groupId: "prod", name: "production" }),
    ).toBe("Rename prod to production");
    expect(removeAccountGroupName(withProd, { groupId: "prod" })).toBe(
      "Remove account prod",
    );
  });

  // Fails if the make step's name isn't the name the command gives the
  // account it makes.
  it("names a new account as the command does", () => {
    const input = { groupId: "new", componentId: "table" };
    const made = makeAccountGroup(withProd, input);
    const name = made.project.architecture.accountGroups.find(
      (g) => g.id === "new",
    )?.name;

    expect(name).toBe("Account 1");
    expect(makeAccountGroupName(withProd, input)).toBe(
      "Make Account 1 with Table",
    );
  });
});
