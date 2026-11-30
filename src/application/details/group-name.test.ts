import { describe, expect, it } from "vitest";
import type { Layout } from "../ports/project-record";
import { checkGroupName } from "./group-name";

const layout: Layout = {
  nodes: {},
  groups: [
    { id: "auth", name: "auth", componentIds: ["api"] },
    { id: "orders", name: "Orders service", componentIds: ["fn"] },
  ],
};

describe("checkGroupName", () => {
  // Fails if the spaces around a name are kept, or a free name fails.
  it("passes a free name, without the spaces around it", () => {
    expect(
      checkGroupName({ text: "  billing ", layout, groupId: "auth" }),
    ).toEqual({ status: "passes", value: "billing" });
  });

  // Fails if names are compared with case or spaces, so " orders SERVICE"
  // could sit beside "Orders service", or a blank name passes.
  it("fails a blank name, and another group's, ignoring case and spaces", () => {
    const blank = checkGroupName({ text: "  ", layout, groupId: "auth" });
    const taken = checkGroupName({
      text: " orders SERVICE",
      layout,
      groupId: "auth",
    });

    expect(blank).toEqual({
      status: "fails",
      message: "A group needs a name.",
    });
    expect(taken).toEqual({
      status: "fails",
      message:
        "Another group already uses this name. Please choose another name.",
    });
  });

  // Fails if a group's own name counts against it, so changing only its
  // case can't be saved.
  it("passes the group's own name in another case", () => {
    expect(checkGroupName({ text: "Auth", layout, groupId: "auth" })).toEqual({
      status: "passes",
      value: "Auth",
    });
  });
});
