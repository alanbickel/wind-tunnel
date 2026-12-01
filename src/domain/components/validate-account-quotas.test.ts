import { describe, expect, it } from "vitest";
import type { AccountGroup } from "../model/project";
import { findArchitectureIssues } from "./find-architecture-issues";
import {
  accountGroup,
  accountsProject,
  accountsRegistry,
} from "./testing/accounts-project";
import { validateAccountQuotas } from "./validate-account-quotas";

const registry = accountsRegistry();

/** A group holding "a" and "q", with these quotas. */
const withQuotas = (quotas: AccountGroup["quotas"]): AccountGroup => ({
  ...accountGroup("g", ["a", "q"]),
  quotas,
});

const issuesOf = (group: AccountGroup) =>
  validateAccountQuotas(accountsProject([group]), registry);

const at = (...path: (string | number)[]) => [
  "architecture",
  "accountGroups",
  0,
  "quotas",
  ...path,
];

describe("validateAccountQuotas", () => {
  // Fails if quotas that fit their type's schema are reported, or a group
  // that sets none is.
  it("passes quotas that fit the type's schema, and none at all", () => {
    expect(issuesOf(withQuotas({}))).toEqual([]);
    const set = { "test-worker-pool": { accountWorkers: 7 } };
    expect(issuesOf(withQuotas(set))).toEqual([]);
  });

  // Fails if checkQuotas stops checking against the type's schema, or the
  // issue's path doesn't reach the quota.
  it("refuses a quota its type's schema refuses, at the quota", () => {
    const set = { "test-worker-pool": { accountWorkers: -1, colour: "red" } };
    expect(issuesOf(withQuotas(set)).map((i) => i.path)).toEqual([
      at("test-worker-pool", "accountWorkers"),
      at("test-worker-pool"),
    ]);
  });

  // Fails if setProblem stops checking the type declares account limits,
  // so a group could set quotas nothing would read.
  it("refuses quotas for a type that declares no account limits", () => {
    expect(issuesOf(withQuotas({ "test-message-queue": {} }))).toEqual([
      {
        path: at("test-message-queue"),
        message:
          "Test message queue has no account-level limits, so an account group can't set quotas for it.",
      },
    ]);
  });

  // Fails if setProblem stops looking the type up, so an unknown one
  // throws or passes.
  it("refuses quotas for an unknown type", () => {
    expect(issuesOf(withQuotas({ nope: {} }))).toEqual([
      { path: at("nope"), message: 'Unknown component type "nope".' },
    ]);
  });

  // Fails if setProblem stops checking the group has a component of the
  // type, so quotas could outlive the type's last member.
  it("refuses quotas for a type the group has no component of", () => {
    const group = {
      ...accountGroup("g", ["q"]),
      quotas: { "test-worker-pool": { accountWorkers: 7 } },
    };
    expect(issuesOf(group)).toEqual([
      {
        path: at("test-worker-pool"),
        message:
          'Account group "g" has no Test worker pool component, so it can\'t set quotas for it.',
      },
    ]);
  });

  // Fails if findArchitectureIssues stops running these checks, so
  // SaveProject and loadProject would let a bad quota through.
  it("runs within findArchitectureIssues", () => {
    const set = { "test-worker-pool": { accountWorkers: -1 } };
    const project = accountsProject([withQuotas(set)]);
    expect(findArchitectureIssues(project, registry)).toHaveLength(1);
  });
});
