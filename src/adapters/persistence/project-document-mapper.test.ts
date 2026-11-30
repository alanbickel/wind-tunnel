import { describe, expect, it } from "vitest";
import type { ProjectRecord } from "../../application/ports/project-record";
import { sampleRecord } from "../../application/testing/sample-record";
import { createAwsComponentRegistry } from "../../domain/components/aws";
import templateA from "../templates/template-a.json";
import templateB from "../templates/template-b.json";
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

  it.each([
    ["template-a", templateA],
    ["template-b", templateB],
  ])("round-trips %s from its JSON unchanged", (_id, template) => {
    expect(toProjectDocument(load(template))).toStrictEqual(template);
  });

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
