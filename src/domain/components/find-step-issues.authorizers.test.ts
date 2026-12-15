import { describe, expect, it } from "vitest";
import type { Step } from "../model/project";
import { findRunIssues } from "./find-run-issues";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  COGNITO_AUTHORIZER,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "./testing/authorizer-project";

// The authorizer checks (ADR-0029 decision 5), over the real types that
// can be authorizers: a Lambda function, invoked, and a Cognito user pool,
// checked by the caller.

/** The issues of the workflow "w", whose root is `root`. */
const stepIssues = (root: Step) =>
  findRunIssues(authorizerProject(root), authorizerRegistry()).workflows.get(
    "w",
  );

/** The path to the root's call at `index`. */
const callPath = (index: number) => ["workflows", 0, "root", "calls", index];

describe("findStepIssues: authorizers", () => {
  // Fails if a sound Lambda authorizer is reported: its role, its place, or
  // its cache in the API that calls it.
  it("accepts a Lambda authorizer guarded by the API's cache", () => {
    const cache = { ownerId: "api", ttlSeconds: 120 };
    const root = apiCalling({ ...LAMBDA_AUTHORIZER, cache }, HANDLER);
    expect(stepIssues(root)).toEqual([]);
  });

  // Fails if checkAuthorizerType compares the step's action with the type's
  // `actions` instead of its declared authorizer action, so Cognito's
  // check-token is reported as not an authorizer.
  it("accepts a Cognito authorizer, whose check-token isn't one of its actions", () => {
    expect(stepIssues(apiCalling(COGNITO_AUTHORIZER, HANDLER))).toEqual([]);
  });

  // Fails if acceptsAction stops accepting the authorizer action, so the
  // step's settings go unchecked rather than reported.
  it("checks the request settings of an authorizer step's action", () => {
    const settings = { colour: "red" };
    const step = { ...COGNITO_AUTHORIZER, settings };
    expect(stepIssues(apiCalling(step, HANDLER))).toEqual([
      expect.objectContaining({
        kind: "invalid-request-settings",
        path: [...callPath(0), "settings"],
        action: "check-token",
      }),
    ]);
  });

  // Fails if checkAction accepts an authorizer action on a step without the
  // role (decision 1.4).
  it("reports check-token without the authorizer role as an unknown action", () => {
    const plain: Step = {
      id: "pool-check-token",
      componentId: "pool",
      action: "check-token",
    };
    expect(stepIssues(apiCalling(plain, HANDLER))).toEqual([
      {
        kind: "action-not-accepted",
        path: [...callPath(0), "action"],
        componentId: "pool",
        action: "check-token",
        accepted: ["sign-in", "refresh"],
      },
    ]);
  });

  // Fails if checkAuthorizerPlace stops reporting the role on a workflow's
  // root (rule 1).
  it("reports an authorizer as a workflow's root", () => {
    expect(stepIssues(LAMBDA_AUTHORIZER)).toEqual([
      {
        kind: "authorizer-not-a-call",
        path: ["workflows", 0, "root", "role"],
        componentId: "auth-fn",
        step: "root",
      },
    ]);
  });

  // Fails if async work is treated as a call, so an authorizer on an async
  // root passes (rule 1; ENG-15).
  it("reports an authorizer as async work", () => {
    const enqueue: Step = {
      id: "queue-enqueue",
      componentId: "queue",
      action: "enqueue",
      async: LAMBDA_AUTHORIZER,
    };
    expect(stepIssues(apiCalling(enqueue))).toEqual([
      {
        kind: "authorizer-not-a-call",
        path: [...callPath(0), "async", "role"],
        componentId: "auth-fn",
        step: "async",
      },
    ]);
  });

  // Fails if checkAuthorizerPlace stops reporting an authorizer that isn't
  // its caller's first call (rule 2).
  it("reports an authorizer after its caller's other calls", () => {
    expect(stepIssues(apiCalling(HANDLER, LAMBDA_AUTHORIZER))).toEqual([
      {
        kind: "authorizer-not-first",
        path: [...callPath(1), "role"],
        componentId: "auth-fn",
        callerId: "api",
      },
    ]);
  });

  // Fails if checkAuthorizerType stops reporting a type with no authorizer
  // declaration, or checkAction reports its action too (rule 3).
  it("reports an authorizer whose type can't be one, once", () => {
    const read: Step = {
      id: "table-read",
      componentId: "table",
      action: "read",
      role: "authorizer",
    };
    const handler = { ...HANDLER, calls: [read] };
    expect(stepIssues(apiCalling(handler))).toEqual([
      {
        kind: "not-an-authorizer",
        path: [...callPath(0), "calls", 0, "action"],
        componentId: "table",
        action: "read",
        authorizerAction: undefined,
      },
    ]);
  });

  // Fails if checkAuthorizerType accepts any action on a type that can be
  // an authorizer, such as one of its ordinary actions (rule 3).
  it("reports an authorizer step that doesn't name the declared action", () => {
    const signIn: Step = { ...COGNITO_AUTHORIZER, action: "sign-in" };
    expect(stepIssues(apiCalling(signIn, HANDLER))).toEqual([
      {
        kind: "not-an-authorizer",
        path: [...callPath(0), "action"],
        componentId: "pool",
        action: "sign-in",
        authorizerAction: "check-token",
      },
    ]);
  });

  // Fails if checkAuthorizerType stops reporting a cache on an authorizer
  // the caller checks itself (rule 4).
  it("reports a cache on a Cognito authorizer", () => {
    const cached = { ...COGNITO_AUTHORIZER, cache: { ownerId: "api" } };
    expect(stepIssues(apiCalling(cached, HANDLER))).toEqual([
      {
        kind: "cache-on-checked-authorizer",
        path: [...callPath(0), "cache"],
        componentId: "pool",
      },
    ]);
  });
});
