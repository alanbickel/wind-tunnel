import { describe, expect, it } from "vitest";
import { boxNameOf, groupNameOf } from "./accessible-names";
import type { DiagramNode } from "./diagram-model";

const BOX: DiagramNode = {
  id: "a",
  label: "fn-authorizer",
  caption: "Lambda",
  icon: "lambda",
  position: { x: 0, y: 0 },
};

describe("boxNameOf", () => {
  // Fails if a box in no group says anything beyond its name and type.
  it("is the name and type for a box in no group or account", () => {
    expect(boxNameOf(BOX)).toBe("fn-authorizer, Lambda");
  });

  // Fails if the account is said before the visual group, or without "account".
  it("names the visual group, then the account", () => {
    expect(
      boxNameOf({ ...BOX, groupLabel: "auth", accountLabel: "prod" }),
    ).toBe("fn-authorizer, Lambda, in auth, in account prod");
  });

  // Fails if a box in the default account of a project with accounts isn't told so.
  it("says a box in no account is in the default account", () => {
    expect(boxNameOf({ ...BOX, inDefaultAccount: true })).toBe(
      "fn-authorizer, Lambda, in the default account",
    );
  });

  // Fails if the default account is mentioned for a project with no accounts.
  it("says nothing of accounts when the box isn't flagged", () => {
    expect(boxNameOf({ ...BOX, inDefaultAccount: false })).toBe(
      "fn-authorizer, Lambda",
    );
  });
});

describe("groupNameOf", () => {
  // Fails if an account's tab stop is called a group.
  it("calls an account an account, and a visual group a group", () => {
    expect(
      groupNameOf({ label: "prod", kind: "account", memberCount: 3 }),
    ).toBe("prod, account of 3 components");
    expect(groupNameOf({ label: "auth", kind: "visual", memberCount: 1 })).toBe(
      "auth, group of 1 component",
    );
  });
});
