import { describe, expect, it } from "vitest";
import type { GroupHomes } from "../edits/find-group";
import { sampleRecord } from "../testing/sample-record";
import { checkGroupName } from "./group-name";

const { project } = sampleRecord;
const homes: GroupHomes = {
  project: {
    ...project,
    architecture: {
      ...project.architecture,
      accountGroups: [
        { id: "acct", name: "prod", componentIds: ["table"], quotas: {} },
      ],
    },
  },
  layout: {
    nodes: {},
    groups: [
      { id: "auth", name: "auth", componentIds: ["api"] },
      { id: "orders", name: "Orders service", componentIds: ["fn"] },
    ],
  },
};

const TAKEN = {
  status: "fails",
  message:
    "Another group or account already uses this name. Please choose another name.",
};

describe("checkGroupName", () => {
  // Fails if the spaces around a name are kept, or a free name fails.
  it("passes a free name, without the spaces around it", () => {
    expect(
      checkGroupName({ text: "  billing ", homes, groupId: "auth" }),
    ).toEqual({ status: "passes", value: "billing" });
  });

  // Fails if names are compared with case or spaces, so " orders SERVICE"
  // could sit beside "Orders service", or a blank name passes.
  it("fails a blank name, and another group's, ignoring case and spaces", () => {
    const blank = checkGroupName({ text: "  ", homes, groupId: "auth" });
    const taken = checkGroupName({
      text: " orders SERVICE",
      homes,
      groupId: "auth",
    });

    expect(blank).toEqual({
      status: "fails",
      message: "A group needs a name.",
    });
    expect(taken).toEqual(TAKEN);
  });

  // Fails if a visual group's name is checked only against visual groups,
  // or an account's only against accounts, so a group and an account could
  // share "prod".
  it("fails a name that a group of the other kind uses", () => {
    expect(checkGroupName({ text: "PROD ", homes, groupId: "auth" })).toEqual(
      TAKEN,
    );
    expect(checkGroupName({ text: "Auth", homes, groupId: "acct" })).toEqual(
      TAKEN,
    );
  });

  // Fails if a blank account name says "group", which isn't what's named.
  it("says an account needs a name", () => {
    expect(checkGroupName({ text: " ", homes, groupId: "acct" })).toEqual({
      status: "fails",
      message: "An account needs a name.",
    });
  });

  // Fails if a group's own name counts against it, so changing only its
  // case can't be saved.
  it("passes the group's own name in another case", () => {
    expect(checkGroupName({ text: "Auth", homes, groupId: "auth" })).toEqual({
      status: "passes",
      value: "Auth",
    });
    expect(checkGroupName({ text: "Prod", homes, groupId: "acct" })).toEqual({
      status: "passes",
      value: "Prod",
    });
  });
});
