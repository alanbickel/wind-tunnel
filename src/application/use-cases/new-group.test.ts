import { describe, expect, it } from "vitest";
import { SequentialIds } from "../testing/sequential-ids";
import { NewGroup } from "./new-group";

describe("NewGroup", () => {
  // Fails if two calls give the same id, the id doesn't come from the
  // IdGenerator port, or the component isn't passed on.
  it("gives a new id each time, with the component", () => {
    const newGroup = new NewGroup({ ids: new SequentialIds("group") });

    expect(newGroup.execute({ componentId: "fn" })).toEqual({
      groupId: "group-1",
      componentId: "fn",
    });
    expect(newGroup.execute({ componentId: "fn" }).groupId).toBe("group-2");
  });
});
