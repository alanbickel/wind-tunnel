import { describe, expect, it } from "vitest";
import {
  IMPLICIT_ACCOUNT_ID,
  type Project,
} from "../../domain/model/project";
import { accountSelection } from "./account-selection";

const project: Project = {
  id: "p",
  name: "p",
  architecture: {
    components: [],
    edges: [],
    accountGroups: [
      { id: "prod", name: "prod", componentIds: [], quotas: {} },
    ],
  },
  workflows: [],
  workloads: [],
};

describe("accountSelection", () => {
  // Fails if the implicit account isn't the default account's selection, or
  // a group's isn't its group's.
  it("selects the default account for the implicit ID, a group by its ID", () => {
    expect(accountSelection(project, IMPLICIT_ACCOUNT_ID)).toEqual({
      kind: "default-account",
    });
    expect(accountSelection(project, "prod")).toEqual({
      kind: "group",
      groupId: "prod",
    });
  });

  // Fails if a group the project no longer has still gives a selection.
  it("selects nothing for a group the project doesn't have", () => {
    expect(accountSelection(project, "gone")).toBeUndefined();
  });
});
