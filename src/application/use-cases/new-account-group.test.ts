import { describe, expect, it } from "vitest";
import { SequentialIds } from "../testing/sequential-ids";
import { NewAccountGroup } from "./new-account-group";

describe("NewAccountGroup", () => {
  // Fails if two calls give the same id, the id doesn't come from the
  // IdGenerator port, or the component isn't passed on.
  it("gives a new id each time, with the component", () => {
    const newAccountGroup = new NewAccountGroup({
      ids: new SequentialIds("account"),
    });

    expect(newAccountGroup.execute({ componentId: "fn" })).toEqual({
      groupId: "account-1",
      componentId: "fn",
    });
    expect(newAccountGroup.execute({ componentId: "fn" }).groupId).toBe(
      "account-2",
    );
  });
});
