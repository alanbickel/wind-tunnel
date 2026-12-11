import { describe, expect, it } from "vitest";
import { removeComponent } from "../edits/component-edits";
import { makeGroup, removeFromGroup, removeGroup } from "../edits/group-edits";
import { sampleRecord } from "../testing/sample-record";
import {
  addedToGroupText,
  goneGroupsText,
  removedFromGroupText,
  removedGroupText,
} from "./group-text";

/** The sample, with API in a group of its own, "Group 1", beside "Backend". */
const twoGroups = makeGroup(sampleRecord, {
  groupId: "front",
  componentId: "api",
});

describe("group edit announcements", () => {
  // Fails if an announcement names an id, or a move doesn't name the
  // group the component left (UX §4, §10).
  it("names the component and its groups", () => {
    expect(removedFromGroupText(sampleRecord, { componentId: "fn" })).toBe(
      "Removed Function from Backend.",
    );
    expect(
      addedToGroupText(sampleRecord, {
        groupId: "backend",
        componentId: "api",
      }),
    ).toBe("Added API to Backend.");
    expect(
      addedToGroupText(twoGroups, { groupId: "backend", componentId: "api" }),
    ).toBe("Moved API from Group 1 to Backend.");
    expect(removedGroupText(sampleRecord, { groupId: "backend" })).toBe(
      "Removed group Backend.",
    );
  });

  // Fails if a group an edit left empty isn't said to be gone, or one
  // that's still there is.
  it("says which groups an edit left empty, and only those", () => {
    const fnAlone = removeFromGroup(sampleRecord, { componentId: "table" });
    const emptied = removeComponent(fnAlone, { componentId: "fn" });
    const notEmptied = removeComponent(sampleRecord, { componentId: "fn" });

    const groups = (record: typeof sampleRecord) => record.layout.groups;

    expect(
      goneGroupsText({ before: groups(fnAlone), after: groups(emptied) }),
    ).toBe(" Backend is gone: it had no other boxes.");
    expect(
      goneGroupsText({
        before: groups(sampleRecord),
        after: groups(notEmptied),
      }),
    ).toBe("");
    expect(
      goneGroupsText({
        before: groups(sampleRecord),
        after: groups(removeGroup(sampleRecord, { groupId: "nope" })),
      }),
    ).toBe("");
  });
});
