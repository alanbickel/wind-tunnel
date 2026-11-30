import { describe, expect, it } from "vitest";
import type { ProjectRecord } from "../ports/project-record";
import { sampleRecord } from "../testing/sample-record";
import {
  addToGroupName,
  makeGroupName,
  moveGroupName,
  removeFromGroupName,
  removeGroupName,
  renameGroupName,
} from "./group-step-names";

// The sample's "Backend" group holds Function (fn) and Table; API is in none.

const withAuth: ProjectRecord = {
  ...sampleRecord,
  layout: {
    ...sampleRecord.layout,
    groups: [
      ...sampleRecord.layout.groups,
      { id: "auth", name: "auth", componentIds: ["api"] },
    ],
  },
};

describe("the group commands' undo names", () => {
  // Fails if a name uses an id where the screen shows a name, or a
  // command's name stops saying what it did.
  it("names each command in the screen's words", () => {
    const backend = { groupId: "backend" };

    expect(
      makeGroupName(sampleRecord, { groupId: "g", componentId: "api" }),
    ).toBe("Group API");
    expect(renameGroupName(sampleRecord, { ...backend, name: "core" })).toBe(
      "Rename Backend to core",
    );
    expect(removeFromGroupName(sampleRecord, { componentId: "fn" })).toBe(
      "Remove Function from Backend",
    );
    expect(removeGroupName(sampleRecord, backend)).toBe("Remove Backend");
    expect(
      moveGroupName(sampleRecord, { ...backend, offset: { x: 1, y: 0 } }),
    ).toBe("Move Backend");
  });

  // Fails if adding a component that leaves another group doesn't name
  // both groups (UX design §4), or one in no group is called a move.
  it("calls an add from another group a move, naming both", () => {
    expect(
      addToGroupName(sampleRecord, { groupId: "backend", componentId: "api" }),
    ).toBe("Add API to Backend");
    expect(
      addToGroupName(withAuth, { groupId: "auth", componentId: "fn" }),
    ).toBe("Move Function from Backend to auth");
  });
});
