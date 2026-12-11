import { describe, expect, it } from "vitest";
import { sampleRecord } from "../testing/sample-record";
import { accountDetails, defaultAccountDetails } from "./account-details";
import { componentAccounts } from "./group-details";
import { selectionOnArchitecture } from "./selection-on-architecture";

const { project } = sampleRecord;
const architecture = (
  accountGroups: typeof project.architecture.accountGroups,
) => ({
  ...project,
  architecture: { ...project.architecture, accountGroups },
});
const prod = {
  id: "acct",
  name: "prod",
  componentIds: ["fn", "api"],
  quotas: {},
};
const ids = project.architecture.components.map((c) => c.id);

describe("accountDetails", () => {
  // Fails if the members aren't in the account's own order, or lose their names.
  it("lists the account's components by name, in its order", () => {
    const details = accountDetails(architecture([prod]), prod);

    expect(details).toMatchObject({
      kind: "account",
      groupId: "acct",
      name: "prod",
    });
    expect(details.members.map((m) => m.componentId)).toEqual(["fn", "api"]);
    expect(details.members.every((m) => m.name !== "")).toBe(true);
  });

  // Fails if Add a component offers one already in the account, isn't in
  // project order, or doesn't say which other account a candidate is in.
  it("offers every other component, in project order, saying its account", () => {
    const staging = {
      ...prod,
      id: "stg",
      name: "staging",
      componentIds: ["fn"],
    };
    const apiOnly = { ...prod, componentIds: ["api"] };

    const { candidates } = accountDetails(
      architecture([apiOnly, staging]),
      apiOnly,
    );

    expect(candidates).toEqual([
      { componentId: "fn", label: "Function, in staging" },
      { componentId: "table", label: "Table" },
    ]);
  });
});

describe("defaultAccountDetails", () => {
  // Fails if the default account lists a component that's in an account, or
  // misses one that isn't, or doesn't use project order.
  it("lists the components in no account, in project order", () => {
    const { members } = defaultAccountDetails(architecture([prod]));

    expect(members.map((m) => m.componentId)).toEqual(["table"]);
  });

  // Fails if, with no accounts, the default account doesn't hold everything.
  it("holds every component when there are no accounts", () => {
    const { members } = defaultAccountDetails(architecture([]));

    expect(members.map((m) => m.componentId)).toEqual(ids);
  });

  // Fails if the default account is dropped when every component is in an account.
  it("is empty, not absent, when every component is in an account", () => {
    const all = { ...prod, componentIds: ids };

    expect(defaultAccountDetails(architecture([all])).members).toEqual([]);
  });
});

describe("componentAccounts", () => {
  const staging = {
    id: "stg",
    name: "staging",
    componentIds: ["table"],
    quotas: {},
  };
  const { architecture: both } = architecture([staging, prod]);

  // Fails if a box's account is missing or wrong, the menu's accounts leave
  // out its own or aren't in the architecture's order, or New account is
  // offered for a box alone in its account, where it would change nothing.
  it("names its account, lists every account, and offers New account unless it's alone", () => {
    const names = [
      { groupId: "stg", name: "staging" },
      { groupId: "acct", name: "prod" },
    ];

    expect(componentAccounts(both, "fn")).toEqual({
      account: { groupId: "acct", name: "prod" },
      accounts: names,
      offersNewAccount: true,
    });
    expect(componentAccounts(both, "table")).toEqual({
      account: { groupId: "stg", name: "staging" },
      accounts: names,
      offersNewAccount: false,
    });
  });

  // Fails if a box in no account isn't in the default account, or can't make one.
  it("puts a box in no account in the default account, offering New account", () => {
    const { architecture: one } = architecture([prod]);

    expect(componentAccounts(one, "table")).toEqual({
      account: undefined,
      accounts: [{ groupId: "acct", name: "prod" }],
      offersNewAccount: true,
    });
  });
});

describe("selectionOnArchitecture for the default account", () => {
  // Fails if the default account marks a boundary or a component that's in an account.
  it("rings the boxes in no account, and no group", () => {
    const { ringed } = selectionOnArchitecture(architecture([prod]), {
      kind: "default-account",
    });

    expect(ringed.componentIds).toEqual(["table"]);
    expect(ringed.groupIds).toEqual([]);
  });
});
