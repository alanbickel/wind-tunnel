import { describe, expect, it } from "vitest";
import type { Selection } from "../details/selection";
import { makeGroup } from "../edits/group-edits";
import type { ProjectRecord } from "../ports/project-record";
import { awsDescribeSelection } from "../testing/aws-describe-selection";
import { sampleRecord } from "../testing/sample-record";

const describeSelection = awsDescribeSelection();

/** The sample, with API in a group of its own, "Group 1", beside "Backend". */
const twoGroups = makeGroup(sampleRecord, {
  groupId: "front",
  componentId: "api",
});

function describeIn(record: ProjectRecord, selection: Selection) {
  const { project, layout } = record;
  return describeSelection.execute({ project, layout, selection });
}

describe("DescribeSelection of a group", () => {
  // Fails if a member is listed by id, or out of the group's order, or a
  // component already in the group is offered to it again.
  it("lists its components by name, and offers every other one", () => {
    const details = describeIn(sampleRecord, {
      kind: "group",
      groupId: "backend",
    });

    expect(details).toEqual({
      kind: "group",
      groupId: "backend",
      name: "Backend",
      members: [
        { componentId: "fn", name: "Function" },
        { componentId: "table", name: "Table" },
      ],
      candidates: [{ componentId: "api", label: "API" }],
    });
  });

  // Fails if a component in another group is offered without saying
  // which, so adding it would move it out of there unannounced (UX §4).
  it("says which other group a component it offers is in", () => {
    const details = describeIn(twoGroups, {
      kind: "group",
      groupId: "backend",
    });

    expect(details?.kind === "group" && details.candidates).toEqual([
      { componentId: "api", label: "API, in Group 1" },
    ]);
  });

  // Fails if a group the layout doesn't have is described, so the
  // inspector would show a group that's gone.
  it("describes no group the layout doesn't have", () => {
    expect(describeIn(sampleRecord, { kind: "group", groupId: "gone" })).toBe(
      undefined,
    );
  });
});

describe("DescribeSelection of a component's group", () => {
  // Fails if a component's details leave out the group that lists it, or
  // offer that group again in "Add to a group".
  it("names the group it's in, and offers only the others", () => {
    const details = describeIn(twoGroups, {
      kind: "component",
      componentId: "fn",
    });

    expect(details?.kind === "component" && details).toMatchObject({
      group: { groupId: "backend", name: "Backend" },
      otherGroups: [{ groupId: "front", name: "Group 1" }],
      offersNewGroup: true,
    });
  });

  // Fails if New group is offered to a component alone in its group, where
  // making one would change nothing (`makeGroup` leaves it as it is).
  it("offers no new group to a component alone in its group", () => {
    const details = describeIn(twoGroups, {
      kind: "component",
      componentId: "api",
    });

    expect(details?.kind === "component" && details.offersNewGroup).toBe(false);
  });

  // Fails if a component in no group is given one, or isn't offered
  // every group in the layout's order.
  it("offers every group to a component in none", () => {
    const details = describeIn(sampleRecord, {
      kind: "component",
      componentId: "api",
    });

    expect(details?.kind === "component" && details).toMatchObject({
      group: undefined,
      otherGroups: [{ groupId: "backend", name: "Backend" }],
      offersNewGroup: true,
    });
  });
});
