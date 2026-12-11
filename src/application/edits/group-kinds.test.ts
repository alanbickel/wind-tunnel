import { describe, expect, it } from "vitest";
import type { ProjectRecord } from "../ports/project-record";
import { sampleRecord } from "../testing/sample-record";
import {
  addToAccountGroup,
  makeAccountGroup,
  removeAccountGroup,
  removeFromAccountGroup,
  renameAccountGroup,
} from "./account-group-edits";
import {
  addToGroup,
  makeGroup,
  moveGroup,
  removeFromGroup,
  removeGroup,
  renameGroup,
} from "./group-edits";

// The two kinds of group are separate (ADR-0026): visual groups live in
// the record's layout, accounts in the architecture. The sample's layout
// has Backend (Function, Table); this adds the accounts prod (Function,
// Table) and staging (API), so every command below changes something.

const record: ProjectRecord = {
  ...sampleRecord,
  project: {
    ...sampleRecord.project,
    architecture: {
      ...sampleRecord.project.architecture,
      accountGroups: [
        { id: "prod", name: "prod", componentIds: ["fn", "table"], quotas: {} },
        { id: "staging", name: "staging", componentIds: ["api"], quotas: {} },
      ],
    },
  },
};

type Command = (record: ProjectRecord) => ProjectRecord;

const VISUAL_EDITS: [string, Command][] = [
  ["makeGroup", (r) => makeGroup(r, { groupId: "g", componentId: "fn" })],
  ["renameGroup", (r) => renameGroup(r, { groupId: "backend", name: "core" })],
  [
    "addToGroup",
    (r) => addToGroup(r, { groupId: "backend", componentId: "api" }),
  ],
  ["removeFromGroup", (r) => removeFromGroup(r, { componentId: "fn" })],
  ["removeGroup", (r) => removeGroup(r, { groupId: "backend" })],
  [
    "moveGroup",
    (r) => moveGroup(r, { groupId: "backend", offset: { x: 5, y: 0 } }),
  ],
];

const ACCOUNT_EDITS: [string, Command][] = [
  [
    "makeAccountGroup",
    (r) => makeAccountGroup(r, { groupId: "a", componentId: "fn" }),
  ],
  [
    "renameAccountGroup",
    (r) => renameAccountGroup(r, { groupId: "prod", name: "live" }),
  ],
  [
    "addToAccountGroup",
    (r) => addToAccountGroup(r, { groupId: "prod", componentId: "api" }),
  ],
  [
    "removeFromAccountGroup",
    (r) => removeFromAccountGroup(r, { componentId: "api" }),
  ],
  ["removeAccountGroup", (r) => removeAccountGroup(r, { groupId: "prod" })],
];

describe("visual groups and accounts", () => {
  // Fails if a visual group command reaches into the architecture's
  // accounts, so a layout edit would make a run out of date.
  it.each(VISUAL_EDITS)("%s changes no account", (_, command) => {
    const after = command(record);

    expect(after).not.toBe(record);
    expect(after.project.architecture.accountGroups).toBe(
      record.project.architecture.accountGroups,
    );
  });

  // Fails if an account command reaches into the layout's visual groups.
  it.each(ACCOUNT_EDITS)("%s changes no visual group", (_, command) => {
    const after = command(record);

    expect(after).not.toBe(record);
    expect(after.layout.groups).toBe(record.layout.groups);
  });
});
