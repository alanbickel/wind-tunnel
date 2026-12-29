import { describe, expect, it } from "vitest";
import {
  cachedProject,
  cachedRegistry,
} from "../../domain/components/testing/cached-project";
import type { Step, StepCache } from "../../domain/model/project";
import type { ProjectRecord } from "../ports/project-record";
import { sampleRecord } from "../testing/sample-record";
import { findStep } from "./step-search";
import {
  addStepCache,
  removeStepCache,
  setCacheSetting,
  type CacheSettingChange,
} from "./step-cache-edits";

// The cached project: the worker pool `pool` calls the step "guarded"
// (workflow "main") through its cache, then "after-call" without one. The
// pool's type has a TTL from 0 to 3,600 s, 300 s by default; a hit ratio
// is from 0 to below 1, 0 by default.

const registry = cachedRegistry;

/** A record whose guarded step has this cache, and these other fields. */
function recordWith(
  cache: Omit<StepCache, "ownerId">,
  extra: Partial<Step> = {},
): ProjectRecord {
  const project = cachedProject({ cache });
  const [workflow] = project.workflows;
  const calls = workflow?.root.calls ?? [];
  const [guarded, ...rest] = calls;
  if (workflow === undefined || guarded === undefined)
    throw new Error("fixture");
  const root = { ...workflow.root, calls: [{ ...guarded, ...extra }, ...rest] };
  return {
    ...sampleRecord,
    project: { ...project, workflows: [{ ...workflow, root }] },
  };
}

/** The same record with the guarded step's cache taken off. */
function unguarded(): ProjectRecord {
  const record = recordWith({});
  const bare: Step = { id: "guarded", componentId: "store", action: "read" };
  const [workflow] = record.project.workflows;
  if (workflow === undefined) throw new Error("fixture");
  const calls = (workflow.root.calls ?? []).map((c) =>
    c.id === "guarded" ? bare : c,
  );
  return {
    ...record,
    project: {
      ...record.project,
      workflows: [{ ...workflow, root: { ...workflow.root, calls } }],
    },
  };
}

/** A step of the record's workflow "main", by id. */
function stepOf(record: ProjectRecord, stepId: string): Step {
  const [workflow] = record.project.workflows;
  const step = workflow && findStep(workflow, stepId);
  if (step === undefined) throw new Error(`no step ${stepId}`);
  return step;
}

/** `setCacheSetting` on the guarded step. */
function set(
  record: ProjectRecord,
  change: Omit<CacheSettingChange, "workflowId" | "stepId">,
): ProjectRecord {
  return setCacheSetting(record, {
    workflowId: "main",
    stepId: "guarded",
    registry,
    ...change,
  });
}

const ON_GUARDED = { workflowId: "main", stepId: "guarded" };

describe("addStepCache", () => {
  // Fails if the guard isn't added with just its owner (settings would be
  // stored that the step didn't set), or the input record is changed.
  it("adds a cache with only its owner", () => {
    const before = unguarded();

    const after = addStepCache(before, { ...ON_GUARDED, ownerId: "pool" });

    expect(stepOf(after, "guarded").cache).toEqual({ ownerId: "pool" });
    expect(stepOf(before, "guarded")).not.toHaveProperty("cache");
  });

  // Fails if a step that's guarded already is given a new cache, which
  // would drop its settings, or a step that isn't there changes anything.
  it("returns the record as it was for a guarded step or a missing one", () => {
    const guarded = recordWith({ hitRatio: 0.5 });
    expect(addStepCache(guarded, { ...ON_GUARDED, ownerId: "x" })).toBe(
      guarded,
    );
    expect(
      addStepCache(guarded, {
        workflowId: "main",
        stepId: "nope",
        ownerId: "x",
      }),
    ).toBe(guarded);
  });
});

describe("removeStepCache", () => {
  // Fails if the cache stays, its settings stay under another name, or the
  // step loses a field it keeps (role, settings, calls, async).
  it("drops the cache and keeps every other field", () => {
    const extra: Partial<Step> = {
      role: "authorizer",
      settings: { itemSizeKb: 8 },
      calls: [{ id: "c", componentId: "after", action: "write" }],
    };
    const before = recordWith({ ttlSeconds: 60, hitRatio: 0.5 }, extra);

    const after = removeStepCache(before, ON_GUARDED);

    expect(stepOf(after, "guarded")).toStrictEqual({
      id: "guarded",
      componentId: "store",
      action: "read",
      ...extra,
    });
  });

  // Fails if a step with no cache makes a new record, which would add an
  // undo step for nothing.
  it("returns the record as it was when there's no cache", () => {
    const bare = unguarded();
    expect(removeStepCache(bare, ON_GUARDED)).toBe(bare);
    expect(removeStepCache(bare, { ...ON_GUARDED, stepId: "nope" })).toBe(bare);
  });
});

describe("setCacheSetting", () => {
  // Fails if a value isn't stored, the other setting is dropped, the owner
  // is lost, or the input record is changed.
  it("stores the value beside the other setting and the owner", () => {
    const before = recordWith({ hitRatio: 0.5 });
    const copy = JSON.stringify(before);

    const after = set(before, { key: "ttlSeconds", value: 60 });

    expect(stepOf(after, "guarded").cache).toEqual({
      ownerId: "pool",
      hitRatio: 0.5,
      ttlSeconds: 60,
    });
    expect(JSON.stringify(before)).toBe(copy);
  });

  // Fails if a default is stored (the cache wouldn't follow the type's
  // default), or the cache loses its owner when no setting is left.
  it("stores nothing for the default, and keeps the owner when none is left", () => {
    const both = recordWith({ ttlSeconds: 60, hitRatio: 0.5 });

    const one = set(both, { key: "ttlSeconds", value: 300 });
    expect(stepOf(one, "guarded").cache).toEqual({
      ownerId: "pool",
      hitRatio: 0.5,
    });

    const none = set(one, { key: "hitRatio", value: 0 });
    expect(stepOf(none, "guarded").cache).toEqual({ ownerId: "pool" });
  });

  // Fails if setting a cache setting changes the step's role, calls, async
  // work, or request settings.
  it("leaves the step's other fields as they were", () => {
    const extra: Partial<Step> = {
      role: "authorizer",
      settings: { itemSizeKb: 8 },
      calls: [{ id: "c", componentId: "after", action: "write" }],
    };
    const before = recordWith({}, extra);

    const after = set(before, { key: "hitRatio", value: 0.9 });

    expect(stepOf(after, "guarded")).toMatchObject(extra);
    expect(stepOf(after, "guarded").cache).toEqual({
      ownerId: "pool",
      hitRatio: 0.9,
    });
  });

  // Fails if a value the owner's cache schema refuses is stored: a TTL over
  // the owner's 3,600 s, a hit ratio below 0 or of 1 or more, or a wrong kind.
  it.each([
    ["a TTL over the maximum", "ttlSeconds", 3601],
    ["a negative TTL", "ttlSeconds", -1],
    ["a hit ratio below 0", "hitRatio", -0.1],
    ["a hit ratio of 1", "hitRatio", 1],
    ["a hit ratio above 1", "hitRatio", 1.5],
    ["not a number", "hitRatio", "half"],
  ] as const)(
    "refuses %s, returning the record as it was",
    (_n, key, value) => {
      const before = recordWith({ hitRatio: 0.5 });

      expect(set(before, { key, value })).toBe(before);
    },
  );

  // Fails if a step with no cache, or one that's gone, is given one by a
  // setting, or a cache whose owner is gone is changed.
  it("changes nothing without a cache, a step, or an owner", () => {
    const bare = unguarded();
    expect(set(bare, { key: "hitRatio", value: 0.5 })).toBe(bare);

    const guarded = recordWith({});
    expect(
      setCacheSetting(guarded, {
        workflowId: "main",
        stepId: "nope",
        key: "hitRatio",
        value: 0.5,
        registry,
      }),
    ).toBe(guarded);

    const orphan = recordWith({}, { cache: { ownerId: "nowhere" } });
    expect(set(orphan, { key: "hitRatio", value: 0.5 })).toBe(orphan);
  });

  // Fails if a setting stored wrong elsewhere blocks fixing this one.
  it("lets one setting change while another is stored wrong", () => {
    const before = recordWith({ hitRatio: 2 });

    const after = set(before, { key: "ttlSeconds", value: 60 });

    expect(stepOf(after, "guarded").cache).toEqual({
      ownerId: "pool",
      hitRatio: 2,
      ttlSeconds: 60,
    });
  });

  // Fails if setting what the cache already has makes a new record, which
  // would save, and add an undo step, for nothing.
  it("returns the record as it was when nothing changes", () => {
    const set60 = recordWith({ ttlSeconds: 60 });
    expect(set(set60, { key: "ttlSeconds", value: 60 })).toBe(set60);

    const unset = recordWith({});
    expect(set(unset, { key: "ttlSeconds", value: 300 })).toBe(unset);
  });
});
