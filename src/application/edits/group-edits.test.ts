import { describe, expect, it } from "vitest";
import type { Group, ProjectRecord } from "../ports/project-record";
import { runIsCurrent } from "../run-analysis/run-freshness";
import { sampleRecord } from "../testing/sample-record";
import { recordEdit, undoEdit, NO_EDITS } from "./edit-history";
import {
  addToGroup,
  groupOf,
  makeGroup,
  moveGroup,
  removeFromGroup,
  removeGroup,
  renameGroup,
} from "./group-edits";

// The sample's layout has one group, "Backend", holding fn and table; api
// is in none.

/** A deep copy, to check later that a command left its input alone. */
function copyOf(record: ProjectRecord): ProjectRecord {
  return JSON.parse(JSON.stringify(record)) as ProjectRecord;
}

/** The sample with these groups instead of its own. */
function withGroups(...groups: Group[]): ProjectRecord {
  return { ...sampleRecord, layout: { ...sampleRecord.layout, groups } };
}

const [backend] = sampleRecord.layout.groups;
if (backend === undefined) throw new Error("the sample has a group");
const auth: Group = { id: "auth", name: "auth", componentIds: ["api"] };

describe("makeGroup", () => {
  // Fails if the new group isn't named "Group 1", doesn't hold only the
  // component, isn't added after the others, or the command changes its
  // input or the project.
  it("makes a group of one component, named Group 1", () => {
    const before = copyOf(sampleRecord);

    const next = makeGroup(sampleRecord, { groupId: "g", componentId: "api" });

    expect(next.layout.groups).toEqual([
      backend,
      { id: "g", name: "Group 1", componentIds: ["api"] },
    ]);
    expect(next.project).toBe(sampleRecord.project);
    expect(sampleRecord).toEqual(before);
  });

  // Fails if the name is compared with case or spaces, picking a "Group 1"
  // that clashes with " group 1 ", or skips past a free lower number.
  it("takes the first free Group N, ignoring case and spaces", () => {
    const taken = withGroups(
      { id: "a", name: " group 1 ", componentIds: ["fn"] },
      { id: "c", name: "Group 3", componentIds: ["table"] },
    );

    const next = makeGroup(taken, { groupId: "g", componentId: "api" });

    expect(groupOf(next.layout, "api")?.name).toBe("Group 2");
  });

  // Fails if the component stays in its old group as well, so it's in two.
  it("takes the component out of its group", () => {
    const next = makeGroup(sampleRecord, { groupId: "g", componentId: "fn" });

    expect(next.layout.groups.map((g) => g.componentIds)).toEqual([
      ["table"],
      ["fn"],
    ]);
  });

  // Fails if a component alone in its group gets a new group, which would
  // rename the user's group to "Group 1" and record an undo step for it.
  it("returns the same record for a component alone in its group", () => {
    const record = withGroups(auth);

    expect(makeGroup(record, { groupId: "g", componentId: "api" })).toBe(
      record,
    );
  });

  // Fails if a group is made for a component the project doesn't have,
  // listing an id the canvas can't draw.
  it("returns the same record for a component the project doesn't have", () => {
    expect(makeGroup(sampleRecord, { groupId: "g", componentId: "gone" })).toBe(
      sampleRecord,
    );
  });
});

describe("renameGroup", () => {
  // Fails if the rename doesn't change the name, changes another group, or
  // changes the group's components.
  it("renames the group and nothing else", () => {
    const next = renameGroup(withGroups(backend, auth), {
      groupId: "auth",
      name: "identity",
    });

    expect(next.layout.groups).toEqual([
      backend,
      { ...auth, name: "identity" },
    ]);
  });

  // Fails if a rename to the same name, or of a missing group, returns a
  // new record, which would save an undo step that did nothing.
  it("returns the same record when nothing changes", () => {
    expect(
      renameGroup(sampleRecord, { groupId: "backend", name: "Backend" }),
    ).toBe(sampleRecord);
    expect(renameGroup(sampleRecord, { groupId: "gone", name: "x" })).toBe(
      sampleRecord,
    );
  });
});

describe("addToGroup", () => {
  // Fails if the component isn't added at the end of the list.
  it("adds a component in no group to the end of the group's list", () => {
    const next = addToGroup(sampleRecord, {
      groupId: "backend",
      componentId: "api",
    });

    expect(next.layout.groups).toEqual([
      { ...backend, componentIds: ["fn", "table", "api"] },
    ]);
  });

  // Fails if a move between groups leaves the component in both, or keeps
  // its old group once it's empty.
  it("moves a component from its group, removing the group if empty", () => {
    const next = addToGroup(withGroups(auth, backend), {
      groupId: "backend",
      componentId: "api",
    });

    expect(next.layout.groups).toEqual([
      { ...backend, componentIds: ["fn", "table", "api"] },
    ]);
  });

  // Fails if a move between groups drops a group that still has another
  // component.
  it("keeps the group it left when that group has others", () => {
    const next = addToGroup(withGroups(backend, auth), {
      groupId: "auth",
      componentId: "fn",
    });

    expect(next.layout.groups).toEqual([
      { ...backend, componentIds: ["table"] },
      { ...auth, componentIds: ["api", "fn"] },
    ]);
  });

  // Fails if an add that changes nothing returns a new record, or adds a
  // component twice or one the project doesn't have.
  it("returns the same record when nothing changes", () => {
    const already = { groupId: "backend", componentId: "fn" };
    const noGroup = { groupId: "gone", componentId: "api" };
    const noComponent = { groupId: "backend", componentId: "gone" };

    expect(addToGroup(sampleRecord, already)).toBe(sampleRecord);
    expect(addToGroup(sampleRecord, noGroup)).toBe(sampleRecord);
    expect(addToGroup(sampleRecord, noComponent)).toBe(sampleRecord);
  });
});

describe("removeFromGroup", () => {
  // Fails if the component stays listed, the group goes while it still
  // has a component, or the component's point moves.
  it("takes the component out and keeps the group if others are left", () => {
    const next = removeFromGroup(sampleRecord, { componentId: "fn" });

    expect(next.layout.groups).toEqual([
      { ...backend, componentIds: ["table"] },
    ]);
    expect(next.layout.nodes).toBe(sampleRecord.layout.nodes);
  });

  // Fails if taking out the last component leaves an empty group.
  it("removes the group with its last component", () => {
    const next = removeFromGroup(withGroups(backend, auth), {
      componentId: "api",
    });

    expect(next.layout.groups).toEqual([backend]);
  });

  // Fails if one undo doesn't bring back both the component's place in the
  // group and the group itself, as one step.
  it("is undone in one step, group and all", () => {
    const before = withGroups(backend, auth);
    const after = removeFromGroup(before, { componentId: "api" });
    const history = recordEdit(NO_EDITS, {
      description: "Remove API from auth",
      before,
      after,
    });

    expect(undoEdit(history)?.to.layout.groups).toEqual([backend, auth]);
  });

  // Fails if removing a component in no group returns a new record.
  it("returns the same record for a component in no group", () => {
    expect(removeFromGroup(sampleRecord, { componentId: "api" })).toBe(
      sampleRecord,
    );
  });
});

describe("removeGroup", () => {
  // Fails if removing a group removes another, or moves or removes its
  // components.
  it("removes the group and leaves its components where they are", () => {
    const next = removeGroup(withGroups(backend, auth), { groupId: "backend" });

    expect(next.layout.groups).toEqual([auth]);
    expect(next.layout.nodes).toBe(sampleRecord.layout.nodes);
    expect(next.project).toBe(sampleRecord.project);
  });

  // Fails if removing a missing group returns a new record.
  it("returns the same record for a group that isn't there", () => {
    expect(removeGroup(sampleRecord, { groupId: "gone" })).toBe(sampleRecord);
  });
});

describe("moveGroup", () => {
  // Fails if a component in the group isn't moved by the offset, one
  // outside it is, or the command changes its input.
  it("moves every component in the group by the offset", () => {
    const before = copyOf(sampleRecord);

    const next = moveGroup(sampleRecord, {
      groupId: "backend",
      offset: { x: 10, y: -20 },
    });

    expect(next.layout.nodes).toEqual({
      api: { x: 0, y: 0 },
      fn: { x: 260, y: -20 },
      table: { x: 510, y: -20 },
    });
    expect(sampleRecord).toEqual(before);
  });

  // Fails if a component the layout doesn't place is given a point, which
  // would take it out of the diagram's spare row at a made-up place.
  it("leaves a component the layout doesn't place unplaced", () => {
    const { table, ...nodes } = sampleRecord.layout.nodes;
    const unplaced = {
      ...sampleRecord,
      layout: { ...sampleRecord.layout, nodes },
    };

    const next = moveGroup(unplaced, {
      groupId: "backend",
      offset: { x: 5, y: 5 },
    });

    expect(table).toBeDefined();
    expect(next.layout.nodes).toEqual({
      api: { x: 0, y: 0 },
      fn: { x: 255, y: 5 },
    });
  });

  // Fails if a move that changes nothing returns a new record, which
  // would save an undo step that did nothing.
  it("returns the same record when nothing moves", () => {
    const zero = { groupId: "backend", offset: { x: 0, y: 0 } };
    const gone = { groupId: "gone", offset: { x: 1, y: 1 } };
    const nonePlaced: ProjectRecord = {
      ...sampleRecord,
      layout: { ...sampleRecord.layout, nodes: {} },
    };

    expect(moveGroup(sampleRecord, zero)).toBe(sampleRecord);
    expect(moveGroup(sampleRecord, gone)).toBe(sampleRecord);
    expect(
      moveGroup(nonePlaced, { groupId: "backend", offset: { x: 1, y: 1 } }),
    ).toBe(nonePlaced);
  });
});

describe("the group commands and a run", () => {
  const commands: readonly [string, (r: ProjectRecord) => ProjectRecord][] = [
    ["makeGroup", (r) => makeGroup(r, { groupId: "g", componentId: "api" })],
    ["renameGroup", (r) => renameGroup(r, { groupId: "backend", name: "x" })],
    [
      "addToGroup",
      (r) => addToGroup(r, { groupId: "backend", componentId: "api" }),
    ],
    ["removeFromGroup", (r) => removeFromGroup(r, { componentId: "fn" })],
    ["removeGroup", (r) => removeGroup(r, { groupId: "backend" })],
    [
      "moveGroup",
      (r) => moveGroup(r, { groupId: "backend", offset: { x: 1, y: 1 } }),
    ],
  ];

  // Fails if a group command changes the project, which ADR-0018 compares,
  // so a run on screen would go out of date for a picture-only edit.
  it.each(commands)("%s leaves a run current", (_name, command) => {
    const next = command(sampleRecord);

    expect(next).not.toBe(sampleRecord);
    expect(
      runIsCurrent({
        ran: sampleRecord.project,
        workloadId: "steady",
        project: next.project,
      }),
    ).toBe(true);
  });
});
