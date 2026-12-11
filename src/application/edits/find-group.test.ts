import { describe, expect, it } from "vitest";
import type { ProjectRecord } from "../ports/project-record";
import { sampleRecord } from "../testing/sample-record";
import { findGroup } from "./find-group";
import { addToGroup, moveGroup, removeGroup, renameGroup } from "./group-edits";

const ACCOUNT = { id: "acct", name: "prod", componentIds: ["api"], quotas: {} };

// The sample's layout has one visual group, "backend"; this adds an account.
const record: ProjectRecord = {
  ...sampleRecord,
  project: {
    ...sampleRecord.project,
    architecture: {
      ...sampleRecord.project.architecture,
      accountGroups: [ACCOUNT],
    },
  },
};

describe("findGroup", () => {
  // Fails if the lookup searches only the layout, or only the architecture.
  it("finds an id in either home, saying which", () => {
    expect(findGroup(record, "backend")).toMatchObject({
      kind: "visual",
      group: { name: "Backend" },
    });
    expect(findGroup(record, "acct")).toEqual({
      kind: "account",
      group: ACCOUNT,
    });
  });

  // Fails if an unknown id finds something.
  it("finds nothing for an id neither home has", () => {
    expect(findGroup(record, "nope")).toBeUndefined();
  });
});

describe("visual-group commands given an account's id", () => {
  // Fails if a visual-group command starts resolving an account's id, which
  // would let it rename, move, or remove an account through the layout.
  it.each([
    ["rename", () => renameGroup(record, { groupId: "acct", name: "x" })],
    [
      "add",
      () => addToGroup(record, { groupId: "acct", componentId: "table" }),
    ],
    ["remove", () => removeGroup(record, { groupId: "acct" })],
    [
      "move",
      () => moveGroup(record, { groupId: "acct", offset: { x: 5, y: 5 } }),
    ],
  ])("change nothing on %s", (_name, run) => {
    expect(run()).toBe(record);
  });
});
