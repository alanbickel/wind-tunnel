import { describe, expect, it } from "vitest";
import type { ProjectRecord } from "../../application/ports/project-record";
import { sampleRecord } from "../../application/testing/sample-record";
import { createAwsComponentRegistry } from "../../domain/components/aws";
import {
  accountGroup,
  accountsProject,
  accountsRegistry as createAccountsRegistry,
} from "../../domain/components/testing/accounts-project";
import type { AccountGroup } from "../../domain/model/project";
import templateA from "../templates/template-a.json";
import { BUNDLED_PROJECTS } from "../templates/testing/bundled-projects";
import { loadProject } from "./load-project";
import { toDocumentIssue, toProjectDocument } from "./project-document-mapper";

const registry = createAwsComponentRegistry();

const load = (input: unknown): ProjectRecord => {
  const result = loadProject(input, registry);
  if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 2));
  return result.record;
};

describe("the project document mapper", () => {
  it("round-trips a record through a document and loadProject unchanged", () => {
    const document = toProjectDocument(sampleRecord);
    expect(load(JSON.parse(JSON.stringify(document)))).toStrictEqual(
      sampleRecord,
    );
  });

  it("writes workload times in seconds", () => {
    const workload = toProjectDocument(sampleRecord).workloads[0];
    expect(workload?.durationSec).toBe(5);
    expect(workload?.profile).toEqual([{ atSec: 0, requestsPerSec: 20 }]);
  });

  // Fails if loading a template, or writing it back out, adds, drops, or
  // changes a field of its JSON.
  it.each(BUNDLED_PROJECTS)(
    "round-trips $id from its JSON unchanged",
    ({ document }) => {
      expect(toProjectDocument(load(document))).toStrictEqual(document);
    },
  );

  // Fails if the schema refuses a step's settings, or either direction of
  // the mapper drops them, in the root or in a nested call.
  it("loads and saves a step's request settings unchanged", () => {
    const [workflow, ...rest] = templateA.workflows;
    if (workflow === undefined) throw new Error("Template A has a workflow");
    const [call, ...calls] = workflow.root.calls;
    if (call === undefined) throw new Error("Its root makes a call");
    const document = {
      ...templateA,
      workflows: [
        {
          ...workflow,
          root: {
            ...workflow.root,
            settings: { payloadKb: 2 },
            calls: [{ ...call, settings: { itemSizeKb: 8 } }, ...calls],
          },
        },
        ...rest,
      ],
    };
    expect(toProjectDocument(load(document))).toStrictEqual(document);
  });

  /** Template A, with each workflow's first call guarded by the cache in its place, owned by the root's component. */
  const withGuards = (...caches: readonly object[]) => {
    const workflows = templateA.workflows.map((workflow, index) => {
      const [call, ...calls] = workflow.root.calls;
      const cache = caches[index];
      if (call === undefined || cache === undefined) return workflow;
      const ownerId = workflow.root.componentId;
      const guarded = { ...call, cache: { ownerId, ...cache } };
      return {
        ...workflow,
        root: { ...workflow.root, calls: [guarded, ...calls] },
      };
    });
    return { ...templateA, workflows };
  };

  // Fails if the schema refuses a step's cache, or either direction of the
  // mapper drops it or a setting in it. A step without one (the templates,
  // above) round-trips without the field.
  it("loads and saves a step's cache unchanged", () => {
    const document = withGuards({ ttlSeconds: 60, hitRatio: 0.9 }, {});
    expect(document.workflows[1]?.root.calls[0]).toHaveProperty("cache");
    expect(toProjectDocument(load(document))).toStrictEqual(document);
  });

  // Fails if the step's cache schema stops being strict, so a key it doesn't know loads.
  it("refuses a step's cache with a key it doesn't know", () => {
    const document = withGuards({ size: 2 });
    expect(loadProject(document, registry).ok).toBe(false);
  });

  // Fails if the schema refuses a step's role, either direction of the
  // mapper drops it, or a step without one gains a `role` key.
  it("loads and saves a step's role unchanged, and adds none to a step without one", () => {
    const [workflow, ...rest] = templateA.workflows;
    if (workflow === undefined) throw new Error("Template A has no workflows");
    const [call, ...calls] = workflow.root.calls;
    if (call === undefined) throw new Error("Its first workflow has no calls");
    const authorizer = { ...call, role: "authorizer" as const };
    const root = { ...workflow.root, calls: [authorizer, ...calls] };
    const document = {
      ...templateA,
      workflows: [{ ...workflow, root }, ...rest],
    };

    const saved = toProjectDocument(load(document));
    expect(saved).toStrictEqual(document);
    expect(saved.workflows[0]?.root.calls?.[0]?.role).toBe("authorizer");
    expect(saved.workflows[0]?.root).not.toHaveProperty("role");
  });

  it("leaves out optional fields the record doesn't have", () => {
    const { id, name, architecture, workflows, workloads } =
      sampleRecord.project;
    const record: ProjectRecord = {
      project: { id, name, architecture, workflows, workloads },
      createdAt: sampleRecord.createdAt,
      updatedAt: sampleRecord.updatedAt,
      layout: sampleRecord.layout,
    };
    const document = toProjectDocument(record);
    expect(Object.keys(document)).not.toContain("description");
    expect(Object.keys(document)).not.toContain("source");
    expect(load(document)).toStrictEqual(record);
  });

  // Fails if the schema requires `layout.groups`, so a project saved
  // before groups doesn't open, if the mapper reads a missing field as
  // anything but no groups, or if it writes `groups: []` back, changing a
  // document that has none.
  it("loads a document without groups as no groups, and saves it without the field", () => {
    const document = toProjectDocument(sampleRecord);
    const { nodes } = document.layout;
    const before = { ...document, layout: { nodes } };

    const record = load(before);

    expect(record.layout.groups).toEqual([]);
    expect(toProjectDocument(record)).toStrictEqual(before);
  });

  describe("account groups", () => {
    const accountsRegistry = createAccountsRegistry();
    const accountsRecord = (groups: AccountGroup[]): ProjectRecord => ({
      ...sampleRecord,
      project: accountsProject(groups),
      layout: { nodes: {}, groups: [] },
    });
    const roundTrip = (record: ProjectRecord) =>
      loadProject(
        JSON.parse(JSON.stringify(toProjectDocument(record))),
        accountsRegistry,
      );

    // Fails if either direction of the mapper drops an account group, its
    // members, or its quotas, or the schema refuses them.
    it("saves and loads an account group with its quotas unchanged", () => {
      const record = accountsRecord([
        {
          ...accountGroup("g1", ["a", "q"]),
          quotas: { "test-worker-pool": { accountWorkers: 7 } },
        },
        accountGroup("g2", ["b"]),
      ]);

      expect(roundTrip(record)).toStrictEqual({ ok: true, record });
    });

    // Fails if the mapper writes `accountGroups: []` or `quotas: {}`, so a
    // project without them saves differently from before, or reads a
    // missing field as anything but none.
    it("writes account groups and quotas only when there's one", () => {
      const none = toProjectDocument(accountsRecord([]));
      const noQuotas = toProjectDocument(
        accountsRecord([accountGroup("g", ["a"])]),
      );

      expect(Object.keys(none.architecture)).not.toContain("accountGroups");
      expect(noQuotas.architecture.accountGroups).toEqual([
        { id: "g", name: "g", componentIds: ["a"] },
      ]);
      expect(
        load(toProjectDocument(sampleRecord)).project.architecture,
      ).toEqual(sampleRecord.project.architecture);
    });

    // Fails if loadProject stops running the account quota checks, so a
    // document could open with a quota no save would accept.
    it("refuses a document whose quota its type's schema refuses", () => {
      const record = accountsRecord([
        {
          ...accountGroup("g", ["a"]),
          quotas: { "test-worker-pool": { accountWorkers: -1 } },
        },
      ]);

      const result = roundTrip(record);

      expect(result.ok).toBe(false);
    });

    // Fails if findGroupIdClashes stops comparing the two kinds' IDs, so
    // one selection by ID could mean either group.
    it("refuses a visual group with an account group's ID", () => {
      const record: ProjectRecord = {
        ...accountsRecord([accountGroup("g", ["a"])]),
        layout: {
          nodes: {},
          groups: [{ id: "g", name: "Picture", componentIds: ["b"] }],
        },
      };

      expect(roundTrip(record)).toEqual({
        ok: false,
        issues: [
          {
            path: ["layout", "groups", 0, "id"],
            message: 'Group ID "g" is used by an account group too.',
          },
        ],
      });
    });
  });

  // Fails if the schema accepts a group with no components, which the
  // commands never leave and the canvas couldn't draw a boundary for.
  it("refuses a group with no components", () => {
    const document = toProjectDocument(sampleRecord);
    const empty = { id: "g", name: "Empty", componentIds: [] };
    const result = loadProject(
      { ...document, layout: { ...document.layout, groups: [empty] } },
      registry,
    );

    expect(result.ok).toBe(false);
  });

  // Fails if an issue's path keeps the domain's field name, which the
  // document doesn't have.
  it("puts an issue in a renamed field at the document's field name", () => {
    const issue = {
      path: ["workloads", 0, "profile", 1, "atMs"],
      message: "m",
    };
    expect(toDocumentIssue(issue)).toEqual({
      path: ["workloads", 0, "profile", 1, "atSec"],
      message: "m",
    });
  });
});
