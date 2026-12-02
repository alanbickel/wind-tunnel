import { describe, expect, it } from "vitest";
import {
  accountGroup,
  accountsProject,
} from "../components/testing/accounts-project";
import { IMPLICIT_ACCOUNT_ID, type AccountGroup } from "./project";
import { validateAccountGroups } from "./validate-account-groups";
import { validateArchitecture } from "./validate-architecture";

const issuesOf = (...groups: AccountGroup[]) =>
  validateAccountGroups(accountsProject(groups).architecture);

describe("validateAccountGroups", () => {
  // Fails if a group with members that exist, each in one group, is
  // reported, or a project with no groups is.
  it("passes groups whose components exist, each in one group", () => {
    expect(issuesOf()).toEqual([]);
    expect(
      issuesOf(accountGroup("g1", ["a", "q"]), accountGroup("g2", ["b"])),
    ).toEqual([]);
  });

  // Fails if a group can have the implicit account's ID, which the run's
  // snapshots key the implicit account by (ADR-0027 decision 6.1).
  it("refuses a group with the implicit account's ID", () => {
    expect(issuesOf(accountGroup(IMPLICIT_ACCOUNT_ID, ["a"]))).toEqual([
      {
        path: ["architecture", "accountGroups", 0, "id"],
        message: `Account group ID "${IMPLICIT_ACCOUNT_ID}" is the implicit account's.`,
      },
    ]);
  });

  // Fails if checkMembers stops checking a group has a component, which
  // the document schema checks only when a project loads, not when it saves.
  it("refuses a group with no components", () => {
    expect(issuesOf(accountGroup("g", []))).toEqual([
      {
        path: ["architecture", "accountGroups", 0, "componentIds"],
        message: 'Account group "g" has no components.',
      },
    ]);
  });

  // Fails if memberProblem stops checking a listed component exists, so a
  // group could list one the project removed.
  it("refuses a group that lists a component the project doesn't have", () => {
    expect(issuesOf(accountGroup("g", ["a", "gone"]))).toEqual([
      {
        path: ["architecture", "accountGroups", 0, "componentIds", 1],
        message: 'Account group "g" lists unknown component "gone".',
      },
    ]);
  });

  // Fails if the walk forgets the groups seen so far, between groups or
  // within one, so a component could take from two accounts.
  it("refuses a component in two groups, or twice in one", () => {
    expect(
      issuesOf(accountGroup("g1", ["a"]), accountGroup("g2", ["b", "a"])),
    ).toEqual([
      {
        path: ["architecture", "accountGroups", 1, "componentIds", 1],
        message: 'Component "a" is already in account group "g1".',
      },
    ]);
    expect(issuesOf(accountGroup("g", ["a", "a"]))).toHaveLength(1);
  });

  // Fails if validateArchitecture stops running these checks, or stops
  // checking account group IDs are unique.
  it("runs within validateArchitecture, which checks the groups' IDs are unique", () => {
    const project = accountsProject([
      accountGroup("g", ["a"]),
      accountGroup("g", ["gone"]),
    ]);
    expect(validateArchitecture(project).map((i) => i.message)).toEqual([
      'Duplicate account group ID "g".',
      'Account group "g" lists unknown component "gone".',
    ]);
  });
});
