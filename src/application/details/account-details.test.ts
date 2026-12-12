import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../domain/components/aws";
import { sampleRecord } from "../testing/sample-record";
import { accountLimitLines, catalogContext } from "./account-quotas";
import { createFieldCatalog } from "./create-field-catalog";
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
const context = catalogContext(
  createAwsComponentRegistry(),
  createFieldCatalog(),
);

describe("accountDetails", () => {
  // Fails if the members aren't in the account's own order, or lose their names.
  it("lists the account's components by name, in its order", () => {
    const details = accountDetails(
      { project: architecture([prod]), group: prod },
      context,
    );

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
      { project: architecture([apiOnly, staging]), group: apiOnly },
      context,
    );

    expect(candidates).toEqual([
      { componentId: "fn", label: "Function, in staging" },
      { componentId: "table", label: "Table" },
    ]);
  });

  // Fails if the sections aren't in the order each type's first member
  // joined, miss a type's count, or list a type with no account limits.
  it("has a Quotas section for each type with account limits, in the order its first member joined", () => {
    const group = { ...prod, componentIds: ["table", "fn", "api"] };
    const { quotaSections } = accountDetails(
      { project: architecture([group]), group },
      context,
    );

    expect(quotaSections.map((s) => s.heading)).toEqual([
      "Lambda · 1 function",
      "API Gateway · 1 API",
    ]);
    expect(quotaSections[1]?.lines.map((l) => l.key)).toEqual([
      "ratePerSec",
      "burst",
    ]);
  });

  // Fails if a stored quota isn't shown, or an unset one isn't marked as the default.
  it("shows a stored quota and marks an unset one as the default", () => {
    const stored = { ...prod, quotas: { "api-gateway": { burst: 100 } } };
    const [, api] = accountDetails(
      { project: architecture([stored]), group: stored },
      context,
    ).quotaSections;

    expect(api?.lines.map((l) => [l.key, l.valueText, l.isDefault])).toEqual([
      ["ratePerSec", "10,000/s", true],
      ["burst", "100", false],
    ]);
    expect(api?.lines[1]?.defaultText).toBe("5,000");
  });

  // Fails if a type's section stays after its last member leaves.
  it("has no section for a type the account has no member of", () => {
    const apiOnly = { ...prod, componentIds: ["api"] };

    const { quotaSections } = accountDetails(
      { project: architecture([apiOnly]), group: apiOnly },
      context,
    );

    expect(quotaSections.map((s) => s.type)).toEqual(["api-gateway"]);
  });
});

describe("defaultAccountDetails", () => {
  // Fails if the default account lists a component that's in an account, or
  // misses one that isn't, or doesn't use project order.
  it("lists the components in no account, in project order", () => {
    const { members } = defaultAccountDetails(architecture([prod]), context);

    expect(members.map((m) => m.componentId)).toEqual(["table"]);
  });

  // Fails if the default account shows a quota at other than AWS's default,
  // or a section for a type it has no member of.
  it("shows quotas at AWS's defaults, for the types it has members of", () => {
    const { quotaSections } = defaultAccountDetails(
      architecture([{ ...prod, componentIds: ["api"] }]),
      context,
    );

    expect(quotaSections.map((s) => s.heading)).toEqual([
      "Lambda · 1 function",
    ]);
    expect(quotaSections[0]?.lines.every((l) => l.isDefault)).toBe(true);
  });

  // Fails if, with no accounts, the default account doesn't hold everything.
  it("holds every component when there are no accounts", () => {
    const { members } = defaultAccountDetails(architecture([]), context);

    expect(members.map((m) => m.componentId)).toEqual(ids);
  });

  // Fails if the default account is dropped when every component is in an account.
  it("is empty, not absent, when every component is in an account", () => {
    const all = { ...prod, componentIds: ids };

    const details = defaultAccountDetails(architecture([all]), context);

    expect(details.members).toEqual([]);
    expect(details.quotaSections).toEqual([]);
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

describe("accountLimitLines", () => {
  const registry = createAwsComponentRegistry();
  const fields = createFieldCatalog();
  const typeContext = (type: string) =>
    ({
      typeOf: () => registry.get(type),
      fieldsOf: () => fields.get(type),
    }) as const;

  // Fails if a box in a named account doesn't say which account shares the
  // quota, or shows the default instead of the account's own value.
  it("says a box in an account shares the quota there, at its value", () => {
    const lines = accountLimitLines(
      {
        type: "lambda",
        account: { groupId: "acct", name: "prod" },
        quotas: { lambda: { concurrency: 50 } },
      },
      typeContext("lambda"),
    );

    expect(lines.map((l) => l.text)).toEqual([
      "Concurrency 50 · shared in prod",
    ]);
    expect(lines[0]?.account).toEqual({ groupId: "acct", name: "prod" });
  });

  // Fails if a box in the default account names an account, or one of
  // API Gateway's two quotas is left out.
  it("has a line for each quota, with no account in the default account", () => {
    const lines = accountLimitLines(
      { type: "api-gateway", account: undefined, quotas: {} },
      typeContext("api-gateway"),
    );

    expect(lines.map((l) => l.text)).toEqual([
      "Request rate 10,000/s",
      "Burst 5,000",
    ]);
    expect(lines.every((l) => l.account === undefined)).toBe(true);
  });

  // Fails if a type without account limits gets an Account limits section.
  it("has none for a type without account limits", () => {
    expect(
      accountLimitLines(
        { type: "dynamodb", account: undefined, quotas: {} },
        typeContext("dynamodb"),
      ),
    ).toEqual([]);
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
