import { describe, expect, it } from "vitest";
import {
  dynamoDbDefinition,
  lambdaDefinition,
} from "../../domain/components/aws";
import type { Component } from "../../domain/model/project";
import type { ProjectRecord } from "../ports/project-record";
import { sampleRecord } from "../testing/sample-record";
import {
  addComponent,
  removeComponent,
  renameComponent,
  resetComponentSetting,
  setComponentSetting,
} from "./component-edits";

/** The sample's component with `id`, in `record`. */
function componentIn(record: ProjectRecord, id: string): Component {
  const component = record.project.architecture.components.find(
    (c) => c.id === id,
  );
  if (component === undefined) throw new Error(`no component "${id}"`);
  return component;
}

/** A deep copy, to check later that a command left its input alone. */
function copyOf(record: ProjectRecord): ProjectRecord {
  return JSON.parse(JSON.stringify(record)) as ProjectRecord;
}

/** The sample, with a Lambda of each name added, ids `l1`, `l2`, …. */
function withLambdas(names: readonly string[]): ProjectRecord {
  const { project } = sampleRecord;
  const { architecture } = project;
  const lambdas = names.map((name, i) => ({
    id: `l${String(i + 1)}`,
    type: "lambda",
    name,
    config: lambdaDefinition.defaultConfig,
  }));
  const components = [...architecture.components, ...lambdas];
  return {
    ...sampleRecord,
    project: { ...project, architecture: { ...architecture, components } },
  };
}

describe("component edit commands", () => {
  // Fails if setComponentSetting changes the record it's given, drops the
  // component's other settings, or touches another component.
  it("sets one setting, and leaves the input unchanged", () => {
    const before = copyOf(sampleRecord);

    const next = setComponentSetting(sampleRecord, {
      componentId: "table",
      key: "burstSec",
      value: 60,
    });

    expect(componentIn(next, "table").config).toEqual({
      ...dynamoDbDefinition.defaultConfig,
      burstSec: 60,
    });
    expect(componentIn(next, "fn")).toBe(componentIn(sampleRecord, "fn"));
    expect(sampleRecord).toEqual(before);
  });

  // Fails if renameComponent changes the id (steps and edges would lose
  // it), the config, or the input record.
  it("renames a component, and nothing else", () => {
    const before = copyOf(sampleRecord);

    const next = renameComponent(sampleRecord, {
      componentId: "table",
      name: "orders",
    });

    expect(componentIn(next, "table")).toEqual({
      ...componentIn(sampleRecord, "table"),
      name: "orders",
    });
    expect(next.project.workflows).toBe(sampleRecord.project.workflows);
    expect(next.project.architecture.edges).toBe(
      sampleRecord.project.architecture.edges,
    );
    expect(sampleRecord).toEqual(before);
  });

  // Fails if reset takes a value other than the type's defaultConfig's,
  // or changes its input.
  it("resets a setting to its type's default", () => {
    const changed = setComponentSetting(sampleRecord, {
      componentId: "table",
      key: "latency",
      value: { kind: "constant", valueMs: 3 },
    });
    const before = copyOf(changed);

    const next = resetComponentSetting(changed, {
      componentId: "table",
      key: "latency",
      defaultConfig: dynamoDbDefinition.defaultConfig,
    });

    expect(componentIn(next, "table").config["latency"]).toEqual(
      dynamoDbDefinition.defaultConfig.latency,
    );
    expect(changed).toEqual(before);
  });

  // Fails if clearing an optional setting (which has no default) stores a
  // value, such as undefined, instead of dropping its key, or changes its
  // input or the component's other settings.
  it("drops a setting that has no default, such as a reservation", () => {
    const reserved = setComponentSetting(sampleRecord, {
      componentId: "fn",
      key: "reservedConcurrency",
      value: 100,
    });
    const before = copyOf(reserved);

    const next = resetComponentSetting(reserved, {
      componentId: "fn",
      key: "reservedConcurrency",
      defaultConfig: lambdaDefinition.defaultConfig,
    });

    const { config } = componentIn(next, "fn");
    expect(Object.hasOwn(config, "reservedConcurrency")).toBe(false);
    expect(config["idleTimeoutSec"]).toBe(
      componentIn(reserved, "fn").config["idleTimeoutSec"],
    );
    expect(reserved).toEqual(before);
  });

  // Fails if addComponent takes another type's defaults, ignores the id
  // it's given, names the component other than by the lowest free number,
  // or changes its input.
  it("adds a component with its type's defaults and the next free name", () => {
    const withTwo = withLambdas(["lambda-1", "lambda-3"]);
    const before = copyOf(withTwo);

    const next = addComponent(withTwo, {
      componentId: "id-7",
      type: "lambda",
      defaultConfig: lambdaDefinition.defaultConfig,
    });

    expect(componentIn(next, "id-7")).toEqual({
      id: "id-7",
      type: "lambda",
      name: "lambda-2",
      config: lambdaDefinition.defaultConfig,
    });
    expect(withTwo).toEqual(before);
  });

  // Fails if the free number is counted across every type, not the new
  // component's own: names need only be unique within a type, so a Lambda
  // named "dynamodb-1" leaves that name free for a table.
  it("numbers a type's names apart from other types'", () => {
    const next = addComponent(withLambdas(["dynamodb-1"]), {
      componentId: "b",
      type: "dynamodb",
      defaultConfig: dynamoDbDefinition.defaultConfig,
    });

    expect(componentIn(next, "b").name).toBe("dynamodb-1");
  });

  // Fails if removeComponent keeps an edge to or from the component, keeps
  // its layout position, touches a workflow step, or changes its input.
  it("removes a component, its edges, and its place, and no steps", () => {
    const before = copyOf(sampleRecord);

    const next = removeComponent(sampleRecord, { componentId: "fn" });

    expect(next.project.architecture.components.map((c) => c.id)).toEqual([
      "api",
      "table",
    ]);
    expect(next.project.architecture.edges).toEqual([]);
    expect(Object.keys(next.layout.nodes)).toEqual(["api", "table"]);
    expect(next.project.workflows).toBe(sampleRecord.project.workflows);
    expect(next.project.workloads).toBe(sampleRecord.project.workloads);
    expect(sampleRecord).toEqual(before);
  });

  // Fails if removeComponent keeps a cache the removed component held,
  // drops a guard another component holds or the step that calls the
  // removed one, or rebuilds a workflow it holds no guard in (ADR-0028 1.3).
  it("drops only the guards the removed component holds, from every workflow", () => {
    const [read] = sampleRecord.project.workflows;
    if (read === undefined) throw new Error("The sample has a workflow");
    const byApi = { ownerId: "api", hitRatio: 0.5 };
    const tableRead = { id: "table-read", componentId: "table" } as const;
    const guarded = {
      id: "fn-invoke",
      componentId: "fn",
      action: "invoke",
      cache: byApi,
      calls: [{ ...tableRead, action: "read", cache: { ownerId: "fn" } }],
    } as const;
    const root = { ...read.root, calls: [guarded] };
    const plain = { ...read, id: "plain" };
    const project = {
      ...sampleRecord.project,
      workflows: [{ ...read, root }, plain],
    };

    const next = removeComponent(
      { ...sampleRecord, project },
      {
        componentId: "fn",
      },
    );

    const [after, plainAfter] = next.project.workflows;
    expect(after?.root.calls).toEqual([
      { ...guarded, calls: [{ ...tableRead, action: "read" }] },
    ]);
    expect(plainAfter).toBe(plain);
  });

  // Fails if removeComponent leaves the component listed in its group, or
  // drops the group while another component is still in it.
  it("takes a removed component out of its group, keeping the group", () => {
    const next = removeComponent(sampleRecord, { componentId: "fn" });

    expect(next.layout.groups).toEqual([
      { id: "backend", name: "Backend", componentIds: ["table"] },
    ]);
  });

  // Fails if removing a group's last component leaves the group behind,
  // empty, listing nothing, or removes a group it wasn't in.
  it("removes a group with the last component in it", () => {
    const withAuth: ProjectRecord = {
      ...sampleRecord,
      layout: {
        ...sampleRecord.layout,
        groups: [
          ...sampleRecord.layout.groups,
          { id: "auth", name: "auth", componentIds: ["api"] },
        ],
      },
    };

    const next = removeComponent(withAuth, { componentId: "api" });

    expect(next.layout.groups).toEqual(sampleRecord.layout.groups);
  });

  // Fails if a command for a missing component or default throws or
  // makes a new record, which would save a change that changed nothing.
  it("returns the record itself when there's nothing to change", () => {
    expect(removeComponent(sampleRecord, { componentId: "gone" })).toBe(
      sampleRecord,
    );
    expect(
      setComponentSetting(sampleRecord, {
        componentId: "gone",
        key: "burstSec",
        value: 1,
      }),
    ).toBe(sampleRecord);
    expect(
      resetComponentSetting(sampleRecord, {
        componentId: "table",
        key: "nothing",
        defaultConfig: dynamoDbDefinition.defaultConfig,
      }),
    ).toBe(sampleRecord);
  });
});
