import { describe, expect, it } from "vitest";
import type { Step, StepCache } from "../model/project";
import { ComponentRegistryMap } from "./component-registry-map";
import { findRunIssues } from "./find-run-issues";
import {
  frontCalling,
  itemStoreProject,
  itemStoreRegistry,
  storeRead,
} from "./testing/item-store-project";
import {
  messageQueueDefinition,
  workerPoolDefinition,
} from "./testing/fake-definitions";
import { createRoot, queuedProject } from "./testing/queued-project";

// The request settings checks (ADR-0024 decision 4) and the cache checks
// (ADR-0028 decisions 1 and 3). The other step checks are tested through
// `findRunIssues` in its own test file.

/** The issues of the workflow "w", whose root is `root`. */
const stepIssues = (root: Step) =>
  findRunIssues(itemStoreProject(root), itemStoreRegistry()).workflows.get("w");

/** The path to `store-read`, the first call of the root. */
const READ_PATH = ["workflows", 0, "root", "calls", 0];

describe("findStepIssues: request settings", () => {
  // Fails if a step's valid settings, or its absence of them, are reported.
  it("accepts settings that fit, and a step that sets none", () => {
    expect(stepIssues(frontCalling(storeRead({ itemSizeKb: 40 })))).toEqual([]);
    expect(stepIssues(frontCalling(storeRead()))).toEqual([]);
  });

  // Fails if checkSettings stops reporting a value the schema rejects, or its path into the settings.
  it("reports a value out of range, with the path to the setting", () => {
    const [issue, ...rest] =
      stepIssues(frontCalling(storeRead({ itemSizeKb: 401 }))) ?? [];
    expect(rest).toEqual([]);
    expect(issue).toEqual({
      kind: "invalid-request-settings",
      path: [...READ_PATH, "settings", "itemSizeKb"],
      settingPath: ["itemSizeKb"],
      componentId: "store",
      action: "read",
      message: expect.stringContaining("400") as string,
    });
  });

  // Fails if the action's schema stops being strict, so an unknown key passes.
  it("reports a key the action doesn't take, at the settings", () => {
    const issues = stepIssues(frontCalling(storeRead({ colour: "red" })));
    expect(issues?.map((i) => [i.kind, i.path])).toEqual([
      ["invalid-request-settings", [...READ_PATH, "settings"]],
    ]);
  });

  // Fails if settings on an action with no schema aren't checked, e.g. if checkSettings is skipped when the type declares none for the action.
  it("reports settings on an action that takes none", () => {
    const write: Step = {
      id: "store-write",
      componentId: "store",
      action: "write",
      settings: { itemSizeKb: 4 },
    };
    const issues = stepIssues(frontCalling(write));
    expect(issues?.map((i) => [i.kind, i.path])).toEqual([
      ["invalid-request-settings", [...READ_PATH, "settings"]],
    ]);
  });

  // Fails if settings are checked when the action isn't accepted, adding a second issue to the step.
  it("doesn't check settings on an action the type doesn't accept", () => {
    const invoke: Step = { ...storeRead({ colour: "red" }), action: "invoke" };
    const issues = stepIssues(frontCalling(invoke));
    expect(issues?.map((i) => i.kind)).toEqual(["action-not-accepted"]);
  });

  // Fails if a step whose component is gone gets more than its
  // unknown-component issue, e.g. if checkTarget went on past it.
  it("gives a step whose component is gone only its unknown-component issue", () => {
    const ghost: Step = { ...storeRead({ colour: "red" }), componentId: "x" };
    const issues = stepIssues(frontCalling(ghost));
    expect(issues?.map((i) => i.kind)).toEqual(["unknown-component"]);
  });
});

/** `store · read`, guarded by `cache`. */
const guardedRead = (cache: StepCache): Step => ({ ...storeRead(), cache });

/** The kind and path of each issue of the workflow whose root is `root`. */
const kindsAndPaths = (root: Step) =>
  stepIssues(root)?.map((issue) => [issue.kind, issue.path]);

describe("findStepIssues: caches", () => {
  // Fails if a guard whose owner holds caches, with settings that fit, is reported.
  it("accepts a call guarded by a component that holds caches", () => {
    const fits = { ownerId: "front", ttlSeconds: 3600, hitRatio: 0.99 };
    expect(stepIssues(frontCalling(guardedRead(fits)))).toEqual([]);
    expect(stepIssues(frontCalling(guardedRead({ ownerId: "front" })))).toEqual(
      [],
    );
  });

  // Fails if checkCacheOwner stops reporting an owner whose type declares no caches.
  it("reports an owner whose type holds no caches, at the owner", () => {
    const root = frontCalling(guardedRead({ ownerId: "store", hitRatio: 2 }));
    expect(stepIssues(root)).toEqual([
      {
        kind: "cache-owner-without-caches",
        path: [...READ_PATH, "cache", "ownerId"],
        ownerId: "store",
        ownerExists: true,
      },
    ]);
  });

  // Fails if checkCacheOwner stops reporting an owner that isn't in the architecture.
  it("reports an owner that isn't in the architecture", () => {
    const root = frontCalling(guardedRead({ ownerId: "gone" }));
    expect(stepIssues(root)).toEqual([
      {
        kind: "cache-owner-without-caches",
        path: [...READ_PATH, "cache", "ownerId"],
        ownerId: "gone",
        ownerExists: false,
      },
    ]);
  });

  // Fails if checkCache stops reporting a cache on a workflow's root, which isn't a call.
  it("reports a cache on a workflow's root", () => {
    const root = { ...frontCalling(storeRead()), cache: { ownerId: "front" } };
    expect(stepIssues(root)).toEqual([
      {
        kind: "cache-on-uncalled-step",
        path: ["workflows", 0, "root", "cache"],
        componentId: "front",
        step: "root",
      },
    ]);
  });

  // Fails if async work is treated as a call, so its cache passes, or a guarded enqueue call is reported.
  it("reports a cache on async work, but not on the enqueue call", () => {
    const registry = new ComponentRegistryMap()
      .register(workerPoolDefinition)
      .register(messageQueueDefinition);
    const cache = { ownerId: "front" };
    const [enqueue] = createRoot.calls ?? [];
    if (enqueue?.async === undefined) throw new Error("create enqueues");
    const guarded = { ...enqueue, cache, async: { ...enqueue.async, cache } };
    const project = queuedProject();
    const root = { ...createRoot, calls: [guarded] };
    const workflows = [{ id: "w", name: "W", root }];
    const issues = findRunIssues({ ...project, workflows }, registry);
    expect(issues.workflows.get("w")).toEqual([
      {
        kind: "cache-on-uncalled-step",
        path: ["workflows", 0, "root", "calls", 0, "async", "cache"],
        componentId: "consumer",
        step: "async",
      },
    ]);
  });

  // Fails if checkCacheOwner stops reporting a hit ratio or TTL out of range, or their paths into the cache.
  it.each([
    ["hitRatio", { hitRatio: 1 }],
    ["hitRatio", { hitRatio: -0.1 }],
    ["ttlSeconds", { ttlSeconds: 3601 }],
    ["ttlSeconds", { ttlSeconds: -1 }],
  ])("reports a %s out of range: %o", (setting, settings) => {
    const root = frontCalling(guardedRead({ ownerId: "front", ...settings }));
    expect(stepIssues(root)).toEqual([
      {
        kind: "invalid-cache-settings",
        path: [...READ_PATH, "cache", setting],
        settingPath: [setting],
        ownerId: "front",
        message: expect.any(String) as string,
      },
    ]);
  });

  // Fails if the cache settings schema stops being strict, so an unknown key passes.
  it("reports a key the cache doesn't take, at the cache", () => {
    const cache = { ownerId: "front", size: 3 } as StepCache;
    expect(kindsAndPaths(frontCalling(guardedRead(cache)))).toEqual([
      ["invalid-cache-settings", [...READ_PATH, "cache"]],
    ]);
  });
});
