import { describe, expect, it } from "vitest";
import type { ProjectRecord } from "../../application/ports/project-record";
import type { ComponentStatus } from "../../application/run-analysis/component-status";
import { sampleRecord } from "../../application/testing/sample-record";
import { diagramOf, type DiagramOfOptions } from "./diagram-of";

function withLayout(nodes: ProjectRecord["layout"]["nodes"]): ProjectRecord {
  return { ...sampleRecord, layout: { ...sampleRecord.layout, nodes } };
}

const NAMES: Readonly<Record<string, string>> = {
  "api-gateway": "API Gateway",
  lambda: "Lambda",
  dynamodb: "DynamoDB",
};
const options: DiagramOfOptions = {
  displayNameOf: (type) => NAMES[type] ?? type,
};

describe("diagramOf", () => {
  it("makes a node per component, named, typed in words with its icon, where the layout puts it", () => {
    expect(diagramOf(sampleRecord, options).nodes).toEqual([
      {
        id: "api",
        label: "API",
        caption: "API Gateway",
        icon: "api-gateway",
        position: { x: 0, y: 0 },
      },
      {
        id: "fn",
        label: "Function",
        caption: "Lambda",
        icon: "lambda",
        position: { x: 250, y: 0 },
        groupLabel: "Backend",
      },
      {
        id: "table",
        label: "Table",
        caption: "DynamoDB",
        icon: "dynamodb",
        position: { x: 500, y: 0 },
        groupLabel: "Backend",
      },
    ]);
  });

  // Fails if a box in two groups isn't named for the first, the one it's
  // tabbed under, or a box in none gets a group name.
  it("names the first group that holds a box, and none for a box in no group", () => {
    const compute = { id: "g1", name: "Compute", componentIds: ["fn"] };
    const everything = {
      id: "g2",
      name: "Everything",
      componentIds: ["api", "fn", "table"],
    };
    const record = {
      ...sampleRecord,
      layout: { ...sampleRecord.layout, groups: [compute] },
    };
    const both = {
      ...record,
      layout: { ...record.layout, groups: [compute, everything] },
    };

    expect(diagramOf(both, options).nodes.map((n) => n.groupLabel)).toEqual([
      "Everything",
      "Compute",
      "Everything",
    ]);
    expect(diagramOf(record, options).nodes.map((n) => n.groupLabel)).toEqual([
      undefined,
      "Compute",
      undefined,
    ]);
  });

  it("makes an arrow per edge, from its caller to its callee", () => {
    expect(diagramOf(sampleRecord, options).edges).toEqual([
      { id: "api-fn", source: "api", target: "fn" },
      { id: "fn-table", source: "fn", target: "table" },
    ]);
  });

  // Fails if a group's name, members, or order is changed or dropped on the way.
  it("makes a visual group per layout group, in the layout's order", () => {
    const groups = [
      { id: "g2", name: "Data", componentIds: ["table"] },
      { id: "g1", name: "Compute", componentIds: ["api", "fn"] },
    ];
    const record = {
      ...sampleRecord,
      layout: { ...sampleRecord.layout, groups },
    };

    expect(diagramOf(record, options).groups).toEqual([
      { id: "g2", label: "Data", kind: "visual", nodeIds: ["table"] },
      { id: "g1", label: "Compute", kind: "visual", nodeIds: ["api", "fn"] },
    ]);
  });

  // Fails if groups are invented for a layout that has none.
  it("makes no groups for a layout without any", () => {
    const record = {
      ...sampleRecord,
      layout: { ...sampleRecord.layout, groups: [] },
    };

    expect(diagramOf(record, options).groups).toEqual([]);
  });

  it("puts a component the layout misses in a row below the placed ones", () => {
    const record = withLayout({ api: { x: 0, y: 0 }, fn: { x: 250, y: 100 } });

    const table = diagramOf(record, options).nodes.find(
      (node) => node.id === "table",
    );

    // The only unplaced one, so the first column; 150 px below the lowest (y = 100).
    expect(table?.position).toEqual({ x: 0, y: 250 });
  });

  it("numbers the spare row's columns among the unplaced components only", () => {
    const record = withLayout({ fn: { x: 250, y: 0 } });

    const positions = diagramOf(record, options).nodes.map((n) => [
      n.id,
      n.position,
    ]);

    expect(positions).toEqual([
      ["api", { x: 0, y: 150 }],
      ["fn", { x: 250, y: 0 }],
      ["table", { x: 250, y: 150 }],
    ]);
  });

  it("starts the spare row at the top when nothing is placed", () => {
    const positions = diagramOf(withLayout({}), options).nodes.map(
      (n) => n.position,
    );

    expect(positions).toEqual([
      { x: 0, y: 0 },
      { x: 250, y: 0 },
      { x: 500, y: 0 },
    ]);
  });

  // Fails if a status is attached to the wrong component, if the word isn't
  // the shared one, or if a component the run never saw (added since) gets a
  // badge.
  it("gives each component its status, and none to one the run didn't see", () => {
    const badges = {
      statuses: new Map<string, ComponentStatus>([
        ["api", "ok"],
        ["fn", "refused"],
      ]),
      accounts: new Map<string, ComponentStatus>(),
      outOfDate: false,
    };

    const statuses = diagramOf(sampleRecord, { ...options, badges }).nodes.map(
      (node) => [node.id, node.status],
    );

    expect(statuses).toEqual([
      ["api", { kind: "ok", word: "ok", outOfDate: false }],
      ["fn", { kind: "refused", word: "refused", outOfDate: false }],
      ["table", undefined],
    ]);
  });

  // Fails if the out-of-date flag doesn't reach each badge.
  it("marks every badge out of date when the run is", () => {
    const badges = {
      statuses: new Map<string, ComponentStatus>([["api", "waited"]]),
      accounts: new Map<string, ComponentStatus>(),
      outOfDate: true,
    };

    const api = diagramOf(sampleRecord, { ...options, badges }).nodes[0];

    expect(api?.status).toEqual({
      kind: "waited",
      word: "waited",
      outOfDate: true,
    });
  });

  // Fails if a diagram with no run draws badges.
  it("gives no component a status with no run", () => {
    const statuses = diagramOf(sampleRecord, options).nodes.map(
      (n) => n.status,
    );

    expect(statuses).toEqual([undefined, undefined, undefined]);
  });

  describe("accounts", () => {
    const prod = {
      id: "acct",
      name: "prod",
      componentIds: ["api", "fn"],
      quotas: {},
    };
    const withAccount: ProjectRecord = {
      ...sampleRecord,
      project: {
        ...sampleRecord.project,
        architecture: {
          ...sampleRecord.project.architecture,
          accountGroups: [prod],
        },
      },
    };

    // Fails if an account isn't drawn as a group of the account kind, after the visual groups, with its members.
    it("makes an account group per account group, after the visual groups", () => {
      const { groups } = diagramOf(withAccount, options);

      expect(groups.map((g) => [g.id, g.label, g.kind, g.nodeIds])).toEqual([
        ["backend", "Backend", "visual", ["fn", "table"]],
        ["acct", "prod", "account", ["api", "fn"]],
      ]);
    });

    // Fails if a box doesn't say its account, or one in none doesn't say the default account once there is an account.
    it("names the account of each box, and the default account for a box in none", () => {
      const nodes = diagramOf(withAccount, options).nodes;

      expect(nodes.map((n) => [n.accountLabel, n.inDefaultAccount])).toEqual([
        ["prod", undefined],
        ["prod", undefined],
        [undefined, true],
      ]);
    });

    // Fails if an account's band lacks its badge, draws it solid for an
    // out-of-date run, or draws one for an account with no status.
    it("gives an account with a status its badge, hollow when the run is out of date", () => {
      const accounts = new Map<string, ComponentStatus>([["acct", "refused"]]);
      const badges = (outOfDate: boolean) => ({
        statuses: new Map<string, ComponentStatus>(),
        accounts,
        outOfDate,
      });
      const statusOf = (outOfDate: boolean) =>
        diagramOf(withAccount, { ...options, badges: badges(outOfDate) })
          .groups.filter((g) => g.kind === "account")
          .map((g) => g.status);

      expect(statusOf(false)).toEqual([
        { kind: "refused", word: "refused", outOfDate: false },
      ]);
      expect(statusOf(true)).toEqual([
        { kind: "refused", word: "refused", outOfDate: true },
      ]);
      expect(
        diagramOf(withAccount, options).groups.map((g) => g.status),
      ).toEqual([undefined, undefined]);
    });

    // Fails if a project with no accounts says "default account" on its boxes.
    it("says nothing of the default account while there are no accounts", () => {
      const nodes = diagramOf(sampleRecord, options).nodes;

      expect(nodes.map((n) => n.inDefaultAccount)).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    });
  });
});
