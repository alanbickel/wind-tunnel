import { describe, expect, it } from "vitest";
import {
  accountGroup,
  accountsProject,
  accountsRegistry,
} from "../../domain/components/testing/accounts-project";
import { findArchitectureIssues } from "../../domain/components/find-architecture-issues";
import {
  IMPLICIT_ACCOUNT_ID,
  type AccountGroup,
} from "../../domain/model/project";
import type { ProjectRecord } from "../ports/project-record";
import { runIsCurrent } from "../run-analysis/run-freshness";
import { NO_LAYOUT } from "../testing/no-layout";
import {
  accountGroupOf,
  addToAccountGroup,
  makeAccountGroup,
  makeAccountOfDefault,
  removeAccountGroup,
  removeFromAccountGroup,
  renameAccountGroup,
} from "./account-group-edits";
import { setAccountQuota } from "./account-quota-edits";
import { removeComponent } from "./component-edits";

// The project has worker pools "a" and "b", whose type declares account
// limits, and queue "q", whose type declares none.

const registry = accountsRegistry();

/** A record of the accounts project with these account groups. */
function recordWith(...groups: AccountGroup[]): ProjectRecord {
  return {
    project: accountsProject(groups),
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    layout: NO_LAYOUT,
  };
}

const POOL = "test-worker-pool";

/** A group with these components, and a quota for the worker pools. */
const withPoolQuota = (id: string, componentIds: string[]): AccountGroup => ({
  ...accountGroup(id, componentIds),
  quotas: { [POOL]: { accountWorkers: 7 } },
});

const groupsOf = (record: ProjectRecord) =>
  record.project.architecture.accountGroups;

/** A deep copy, to check later that a command left its input alone. */
const copyOf = (record: ProjectRecord): ProjectRecord =>
  JSON.parse(JSON.stringify(record)) as ProjectRecord;

/** The record passes every architecture check, so it could be saved. */
const expectValid = (record: ProjectRecord) => {
  expect(findArchitectureIssues(record.project, registry)).toEqual([]);
};

describe("makeAccountOfDefault", () => {
  // Fails if a component of the implicit account is left behind, one in
  // another account is taken, or the group has quotas or the wrong name.
  it("moves every component in no account into one new group, with no quotas", () => {
    const record = recordWith(accountGroup("g1", ["a"]));
    const before = copyOf(record);

    const next = makeAccountOfDefault(record, { groupId: "g2" });

    expect(groupsOf(next)).toEqual([
      accountGroup("g1", ["a"]),
      { id: "g2", name: "Account 1", componentIds: ["b", "q"], quotas: {} },
    ]);
    expectValid(next);
    expect(record).toEqual(before);
  });

  // Fails if "Account 1" is taken again instead of the first free name.
  it("names it with the first free Account N", () => {
    const taken = { ...accountGroup("g1", ["a"]), name: "Account 1" };

    const next = makeAccountOfDefault(recordWith(taken), { groupId: "g2" });

    expect(groupsOf(next)[1]?.name).toBe("Account 2");
  });

  // Fails if an empty implicit account still makes a group, which would be empty.
  it("changes nothing when every component is in an account", () => {
    const record = recordWith(accountGroup("g1", ["a", "b", "q"]));

    expect(makeAccountOfDefault(record, { groupId: "g2" })).toBe(record);
  });

  // Fails if the implicit account's own id can be given to a group.
  it("refuses the implicit account's id", () => {
    const record = recordWith();

    expect(makeAccountOfDefault(record, { groupId: IMPLICIT_ACCOUNT_ID })).toBe(
      record,
    );
  });

  // Fails if the change leaves the run looking current, though accounts are
  // in the architecture.
  it("makes a run out of date", () => {
    const start = recordWith();

    const next = makeAccountOfDefault(start, { groupId: "g" });

    expect(
      runIsCurrent({
        ran: start.project,
        workloadId: "none",
        project: next.project,
      }),
    ).toBe(false);
  });
});

describe("makeAccountGroup", () => {
  // Fails if the group isn't named "Account 1", doesn't hold only the
  // component with no quotas, or the command changes its input.
  it("makes a group of one component, named Account 1, with no quotas", () => {
    const record = recordWith();
    const before = copyOf(record);

    const next = makeAccountGroup(record, { groupId: "g", componentId: "a" });

    expect(groupsOf(next)).toEqual([
      { id: "g", name: "Account 1", componentIds: ["a"], quotas: {} },
    ]);
    expect(record).toEqual(before);
    expectValid(next);
  });

  // Fails if the component stays in its old group, so it's in two, or the
  // old group is kept with no components.
  it("takes the component out of its group, which goes if that empties it", () => {
    const next = makeAccountGroup(recordWith(accountGroup("old", ["a"])), {
      groupId: "g",
      componentId: "b",
    });
    expect(groupsOf(next).map((g) => g.componentIds)).toEqual([["a"], ["b"]]);
    expect(groupsOf(next)[1]?.name).toBe("Account 1");

    const alone = recordWith(accountGroup("old", ["a"]));
    expect(makeAccountGroup(alone, { groupId: "g", componentId: "a" })).toBe(
      alone,
    );
  });

  // Fails if a component the project doesn't have can be put in a group.
  it("leaves the record as it was for an unknown component", () => {
    const record = recordWith();
    expect(
      makeAccountGroup(record, { groupId: "g", componentId: "gone" }),
    ).toBe(record);
  });

  // Fails if a group can be made with the implicit account's ID, which no
  // group can have (ADR-0027 decision 6.1).
  it("refuses the implicit account's ID", () => {
    const record = recordWith();
    expect(
      makeAccountGroup(record, {
        groupId: IMPLICIT_ACCOUNT_ID,
        componentId: "a",
      }),
    ).toBe(record);
  });
});

describe("renameAccountGroup", () => {
  // Fails if the rename changes anything but the name, or a same-name
  // rename returns a new record, which would save.
  it("renames a group, and leaves the record as it was for no change", () => {
    const record = recordWith(withPoolQuota("g", ["a"]));

    const next = renameAccountGroup(record, { groupId: "g", name: "Prod" });

    expect(groupsOf(next)).toEqual([
      { ...withPoolQuota("g", ["a"]), name: "Prod" },
    ]);
    expect(renameAccountGroup(record, { groupId: "g", name: "g" })).toBe(
      record,
    );
    expect(renameAccountGroup(record, { groupId: "x", name: "y" })).toBe(
      record,
    );
  });
});

describe("addToAccountGroup", () => {
  // Fails if the component is added anywhere but the end, or stays in the
  // group it came from.
  it("moves a component into a group, at the end of its list", () => {
    const record = recordWith(
      accountGroup("g1", ["a", "q"]),
      accountGroup("g2", ["b"]),
    );

    const next = addToAccountGroup(record, { groupId: "g2", componentId: "a" });

    expect(groupsOf(next).map((g) => g.componentIds)).toEqual([
      ["q"],
      ["b", "a"],
    ]);
    expectValid(next);
  });

  // Fails if the group a component leaves is kept with no components.
  it("removes the group the component leaves, if that empties it", () => {
    const record = recordWith(
      accountGroup("g1", ["a"]),
      accountGroup("g2", ["b"]),
    );

    const next = addToAccountGroup(record, { groupId: "g2", componentId: "a" });

    expect(groupsOf(next)).toEqual([accountGroup("g2", ["b", "a"])]);
  });

  // Fails if moving a group's last worker pool keeps the pools' quotas
  // there, which the architecture checks would refuse to save.
  it("drops the quotas of the type whose last component leaves", () => {
    const record = recordWith(
      withPoolQuota("g1", ["a", "q"]),
      accountGroup("g2", ["b"]),
    );

    const next = addToAccountGroup(record, { groupId: "g2", componentId: "a" });

    expect(groupsOf(next)[0]).toEqual(accountGroup("g1", ["q"]));
    expectValid(next);
  });

  // Fails if the quotas go while a component of the type is still there.
  it("keeps the quotas while another component of the type stays", () => {
    const record = recordWith(
      withPoolQuota("g1", ["a", "b"]),
      accountGroup("g2", ["q"]),
    );

    const next = addToAccountGroup(record, { groupId: "g2", componentId: "a" });

    expect(groupsOf(next)[0]).toEqual(withPoolQuota("g1", ["b"]));
  });

  // Fails if adding a member again, to an unknown group, or an unknown
  // component returns a new record, which would save.
  it("leaves the record as it was when there's nothing to add", () => {
    const record = recordWith(accountGroup("g", ["a"]));
    const add = (groupId: string, componentId: string) =>
      addToAccountGroup(record, { groupId, componentId });

    expect(add("g", "a")).toBe(record);
    expect(add("x", "b")).toBe(record);
    expect(add("g", "gone")).toBe(record);
  });
});

describe("removeFromAccountGroup", () => {
  // Fails if the component stays listed, or its group's quotas for its
  // type outlive it, or the emptied group stays.
  it("takes a component into the implicit account, with its type's quotas", () => {
    const record = recordWith(withPoolQuota("g", ["a", "q"]));

    const once = removeFromAccountGroup(record, { componentId: "a" });
    expect(groupsOf(once)).toEqual([accountGroup("g", ["q"])]);
    expect(accountGroupOf(once.project.architecture, "a")).toBeUndefined();

    const twice = removeFromAccountGroup(once, { componentId: "q" });
    expect(groupsOf(twice)).toEqual([]);
    expect(removeFromAccountGroup(twice, { componentId: "q" })).toBe(twice);
  });
});

describe("removeAccountGroup", () => {
  // Fails if removing a group removes its components, or another group.
  it("removes a group and its quotas, keeping its components", () => {
    const record = recordWith(
      withPoolQuota("g1", ["a"]),
      accountGroup("g2", ["b"]),
    );

    const next = removeAccountGroup(record, { groupId: "g1" });

    expect(groupsOf(next)).toEqual([accountGroup("g2", ["b"])]);
    expect(next.project.architecture.components).toHaveLength(3);
    expect(removeAccountGroup(next, { groupId: "g1" })).toBe(next);
  });
});

describe("removeComponent and account groups", () => {
  // Fails if removeComponent leaves the component listed in its account
  // group, which would fail the architecture checks and stop a save.
  it("takes a removed component out of its account group", () => {
    const record = recordWith(accountGroup("g", ["a", "b"]));

    const next = removeComponent(record, { componentId: "a" });

    expect(groupsOf(next)).toEqual([accountGroup("g", ["b"])]);
    expectValid(next);
  });

  // Fails if removing a group's last worker pool keeps the pools' quotas,
  // or keeps the group once it's empty.
  it("drops the quotas of its type if it was the last, and the group if it's empty", () => {
    const record = recordWith(withPoolQuota("g", ["a", "q"]));

    const lastPool = removeComponent(record, { componentId: "a" });
    expect(groupsOf(lastPool)).toEqual([accountGroup("g", ["q"])]);
    expectValid(lastPool);

    const empty = removeComponent(lastPool, { componentId: "q" });
    expect(groupsOf(empty)).toEqual([]);
  });
});

describe("the account group commands and a run", () => {
  const start = recordWith(
    withPoolQuota("g1", ["a", "q"]),
    accountGroup("g2", ["b"]),
  );
  const commands: readonly [string, (r: ProjectRecord) => ProjectRecord][] = [
    [
      "makeAccountGroup",
      (r) => makeAccountGroup(r, { groupId: "g", componentId: "a" }),
    ],
    [
      "renameAccountGroup",
      (r) => renameAccountGroup(r, { groupId: "g1", name: "x" }),
    ],
    [
      "addToAccountGroup",
      (r) => addToAccountGroup(r, { groupId: "g2", componentId: "q" }),
    ],
    [
      "removeFromAccountGroup",
      (r) => removeFromAccountGroup(r, { componentId: "b" }),
    ],
    ["removeAccountGroup", (r) => removeAccountGroup(r, { groupId: "g1" })],
    [
      "setAccountQuota",
      (r) =>
        setAccountQuota(r, {
          groupId: "g2",
          type: POOL,
          key: "accountWorkers",
          value: 3,
          registry,
        }),
    ],
  ];

  // Fails if an account group command leaves the architecture, which
  // ADR-0018 compares, as it was, or puts account groups anywhere that
  // isn't compared, so a run on screen would stay current after an edit
  // that changes what it would do.
  it.each(commands)("%s makes a run out of date", (_name, command) => {
    const next = command(start);

    expect(next).not.toBe(start);
    expect(
      runIsCurrent({
        ran: start.project,
        workloadId: "none",
        project: next.project,
      }),
    ).toBe(false);
  });
});
