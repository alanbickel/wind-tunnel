import { describe, expect, it } from "vitest";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  HANDLER,
  IS_AUTHORIZED_WITH_TOKEN,
  LAMBDA_AUTHORIZER,
} from "../../domain/components/testing/authorizer-project";
import type { Step } from "../../domain/model/project";
import type { ProjectRecord } from "../ports/project-record";
import { sampleRecord } from "../testing/sample-record";
import {
  addAuthorizer,
  makeAuthorizer,
  makeOrdinaryCall,
} from "./workflow-edits";

// The fixture's api (API Gateway) holds caches; auth-fn (Lambda) is an
// invoked authorizer; pool (Cognito) is checked by its caller. Its edges
// run from api to auth-fn, pool, handler and queue, from handler to table,
// and from auth-fn to policies and inner-auth.

const registry = authorizerRegistry();

/** A record whose only workflow, "w", has `root`. */
const recordWith = (root: Step): ProjectRecord => ({
  ...sampleRecord,
  project: authorizerProject(root),
});

/** The workflow's root's calls, from the record a command returned. */
const rootCalls = (record: ProjectRecord): readonly Step[] =>
  record.project.workflows[0]?.root.calls ?? [];

/** `auth-fn · invoke` as an ordinary call, with everything a step can hold. */
const AUTH_FN_CALL: Step = {
  id: "auth-fn-invoke",
  componentId: "auth-fn",
  action: "invoke",
  settings: { anything: 1 },
  calls: [IS_AUTHORIZED_WITH_TOKEN],
  async: { id: "later", componentId: "table", action: "read" },
};

describe("addAuthorizer", () => {
  const add = (record: ProjectRecord, stepId: string, componentId: string) =>
    addAuthorizer(record, {
      workflowId: "w",
      stepId,
      callId: "new",
      componentId,
      registry,
    });

  // Fails if the step goes last, loses the role, takes an action of its
  // own rather than the type's, or isn't guarded by the caller's cache.
  it("adds an invoked authorizer first, guarded by its caching caller's cache", () => {
    const next = add(recordWith(apiCalling(HANDLER)), "api-invoke", "auth-fn");

    expect(rootCalls(next)).toEqual([
      {
        id: "new",
        componentId: "auth-fn",
        action: "invoke",
        role: "authorizer",
        cache: { ownerId: "api" },
      },
      HANDLER,
    ]);
  });

  // Fails if a checkedByCaller authorizer gets a cache, or its action isn't
  // the one its type declares (Cognito's isn't one of its actions).
  it("guards no checked-by-caller authorizer, and takes its type's action", () => {
    const next = add(recordWith(apiCalling(HANDLER)), "api-invoke", "pool");

    expect(rootCalls(next)[0]).toEqual({
      id: "new",
      componentId: "pool",
      action: "check-token",
      role: "authorizer",
    });
  });

  // Fails if a caller whose type holds no caches is named as the owner.
  it("guards no authorizer whose caller can't cache", () => {
    const authFn: Step = { ...AUTH_FN_CALL, calls: undefined };
    const next = add(
      recordWith(apiCalling(authFn)),
      "auth-fn-invoke",
      "inner-auth",
    );

    expect(rootCalls(next)[0]?.calls).toEqual([
      {
        id: "new",
        componentId: "inner-auth",
        action: "invoke",
        role: "authorizer",
      },
    ]);
  });

  // Fails if the command adds a step along an edge that isn't there, or to a
  // type that declares no authorizer.
  it.each([
    ["no edge from the caller", "handler-invoke", "pool"],
    ["a type that can't authorize", "handler-invoke", "table"],
    ["a step the workflow doesn't have", "nowhere", "auth-fn"],
  ])("returns the record as it was for %s", (_, stepId, componentId) => {
    const record = recordWith(apiCalling(HANDLER));

    expect(add(record, stepId, componentId)).toBe(record);
  });
});

describe("makeAuthorizer", () => {
  const make = (record: ProjectRecord, stepId: string) =>
    makeAuthorizer(record, { workflowId: "w", stepId, registry });

  // Fails if the step stays where it was, loses its calls, async work or
  // settings (a rebuild that doesn't name them), or gets no role or guard.
  it("moves a later call first with the role and the guard, keeping the rest", () => {
    const next = make(
      recordWith(apiCalling(HANDLER, AUTH_FN_CALL)),
      "auth-fn-invoke",
    );

    expect(rootCalls(next)).toEqual([
      { ...AUTH_FN_CALL, role: "authorizer", cache: { ownerId: "api" } },
      HANDLER,
    ]);
  });

  // Fails if a guard the step has is replaced, losing its settings.
  it("keeps a cache the step already has", () => {
    const cache = { ownerId: "api", ttlSeconds: 60, hitRatio: 0.9 };
    const authFn: Step = { ...AUTH_FN_CALL, cache };
    const next = make(
      recordWith(apiCalling(authFn, HANDLER)),
      "auth-fn-invoke",
    );

    expect(rootCalls(next)[0]).toEqual({ ...authFn, role: "authorizer" });
  });

  // Fails if the command rebuilds a step that's already the authorizer
  // (an undo step that changes nothing), or gives the role to a step that
  // isn't a call or whose type declares no authorizer.
  it.each([
    ["an authorizer that's already first", "auth-fn-invoke"],
    ["the root, which isn't a call", "api-invoke"],
    ["a type that can't authorize", "table-read"],
  ])("returns the record as it was for %s", (_, stepId) => {
    const record = recordWith(apiCalling(LAMBDA_AUTHORIZER, HANDLER));

    expect(make(record, stepId)).toBe(record);
  });
});

describe("makeOrdinaryCall", () => {
  const ordinary = (record: ProjectRecord, stepId: string) =>
    makeOrdinaryCall(record, { workflowId: "w", stepId });

  // Fails if either field stays, or the rebuild drops calls, async work or
  // settings, or moves the step.
  it("clears the role and the cache, and keeps the rest where it was", () => {
    const authorizer: Step = {
      ...AUTH_FN_CALL,
      role: "authorizer",
      cache: { ownerId: "api", ttlSeconds: 60 },
    };
    const next = ordinary(
      recordWith(apiCalling(authorizer, HANDLER)),
      "auth-fn-invoke",
    );

    expect(rootCalls(next)).toEqual([AUTH_FN_CALL, HANDLER]);
  });

  // Fails if a step that's already ordinary is rebuilt, which the screen
  // would record as an undo step that changes nothing.
  it("returns the record as it was for a step with neither", () => {
    const record = recordWith(apiCalling(AUTH_FN_CALL, HANDLER));

    expect(ordinary(record, "auth-fn-invoke")).toBe(record);
  });
});
