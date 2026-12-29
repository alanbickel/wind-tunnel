import { describe, expect, it } from "vitest";
import type {
  Component,
  Edge,
  Project,
  Step,
} from "../../domain/model/project";
import { selectionOnArchitecture } from "./selection-on-architecture";

function component(id: string): Component {
  return { id, type: "lambda", name: id, config: {} };
}

function edge(from: string, to: string): Edge {
  return {
    id: `${from}-${to}`,
    from,
    to,
    latencyMs: 1,
    timeoutMs: 1000,
    retry: { maxAttempts: 1, backoff: "none", baseDelayMs: 0 },
  };
}

// Template B's "Create order", with a read that has no edge to it, and a
// component and an edge no step uses.
const createOrder: Step = {
  id: "api-step",
  componentId: "api",
  action: "invoke",
  calls: [
    {
      id: "fn-step",
      componentId: "fn",
      action: "invoke",
      calls: [
        {
          id: "queue-step",
          componentId: "queue",
          action: "enqueue",
          async: {
            id: "writer-step",
            componentId: "writer",
            action: "invoke",
            calls: [{ id: "db-step", componentId: "db", action: "write" }],
          },
        },
        { id: "cache-step", componentId: "cache", action: "read" },
      ],
    },
  ],
};

const project: Project = {
  id: "p",
  name: "p",
  architecture: {
    components: ["api", "fn", "queue", "writer", "db", "cache", "spare"].map(
      component,
    ),
    // fn-db comes before writer-db, so an edge found by its callee alone
    // is the wrong one.
    edges: [
      edge("api", "fn"),
      edge("fn", "queue"),
      edge("fn", "db"),
      edge("queue", "writer"),
      edge("writer", "db"),
    ],
    accountGroups: [],
  },
  workflows: [{ id: "create", name: "Create order", root: createOrder }],
  workloads: [],
};

const NONE = { componentIds: [], edgeIds: [], groupIds: [] };

const PATH = {
  componentIds: ["api", "fn", "queue", "writer", "db", "cache"],
  edgeIds: ["api-fn", "fn-queue", "queue-writer", "writer-db"],
  groupIds: [],
};

describe("selectionOnArchitecture", () => {
  // Fails if a finding rings nothing, rings a component other than its
  // key's, or marks a path, or rings a component the project no longer has.
  it("rings a finding's component, if the project has it, and no path", () => {
    const keyAt = (componentId: string) => ({
      kind: "finding" as const,
      key: { kind: "k", componentId, reason: undefined, limitName: undefined },
      accounts: { accountIds: [], memberIds: [] },
    });

    expect(selectionOnArchitecture(project, keyAt("db"))).toEqual({
      ringed: { componentIds: ["db"], edgeIds: [], groupIds: [] },
      path: NONE,
    });
    expect(selectionOnArchitecture(project, keyAt("gone")).ringed).toEqual(
      NONE,
    );
  });

  // Fails if a failed authorizer's finding leaves out the component that
  // refused it, the arrows of the authorizer step down to it (the call to
  // the authorizer, and the one below it), or marks the arrows of a call
  // that isn't the authorizer step, or of another component's authorizer.
  it("rings a failed authorizer's refusing component, and the arrows between it and the caller", () => {
    const authorized: Project = {
      ...project,
      architecture: {
        ...project.architecture,
        components: ["api", "auth-fn", "store", "fn"].map(component),
        edges: [
          edge("api", "auth-fn"),
          edge("auth-fn", "store"),
          edge("api", "fn"),
        ],
      },
      workflows: [
        {
          id: "get",
          name: "Get order",
          root: {
            id: "api-step",
            componentId: "api",
            action: "invoke",
            calls: [
              {
                id: "auth-step",
                componentId: "auth-fn",
                action: "invoke",
                role: "authorizer",
                calls: [
                  { id: "store-step", componentId: "store", action: "read" },
                ],
              },
              { id: "fn-step", componentId: "fn", action: "invoke" },
            ],
          },
        },
      ],
    };
    const failed = (componentId: string, beganAt: string) => ({
      kind: "finding" as const,
      key: { kind: "k", componentId, reason: undefined, limitName: undefined },
      accounts: { accountIds: [], memberIds: [] },
      beganAt,
    });

    expect(
      selectionOnArchitecture(authorized, failed("api", "store")).ringed,
    ).toEqual({
      componentIds: ["api", "store"],
      edgeIds: ["api-auth-fn", "auth-fn-store"],
      groupIds: [],
    });
    expect(
      selectionOnArchitecture(authorized, failed("api", "auth-fn")).ringed
        .edgeIds,
    ).toEqual(["api-auth-fn"]);
    expect(
      selectionOnArchitecture(authorized, failed("fn", "store")).ringed.edgeIds,
    ).toEqual([]);
  });

  // Fails if a finding at an account's limit leaves out the account's group
  // or the members it names, marks the default account (which has no
  // boundary), or marks a group the project no longer has.
  it("rings a finding's account group and members, if the project has them", () => {
    const withGroup: Project = {
      ...project,
      architecture: {
        ...project.architecture,
        accountGroups: [
          { id: "prod", name: "prod", componentIds: ["fn"], quotas: {} },
        ],
      },
    };
    const at = (accountId: string) => ({
      kind: "finding" as const,
      key: {
        kind: "k",
        componentId: "fn",
        reason: undefined,
        limitName: undefined,
      },
      accounts: { accountIds: [accountId], memberIds: ["fn", "writer"] },
    });

    expect(selectionOnArchitecture(withGroup, at("prod")).ringed).toEqual({
      componentIds: ["fn", "writer"],
      edgeIds: [],
      groupIds: ["prod"],
    });
    expect(
      selectionOnArchitecture(withGroup, at("implicit-account")).ringed,
    ).toEqual({ componentIds: ["fn", "writer"], edgeIds: [], groupIds: [] });
    expect(
      selectionOnArchitecture(project, at("prod")).ringed.groupIds,
    ).toEqual([]);
  });

  // Fails if the path leaves out async work or a call's own calls, takes in
  // a component or an edge no step uses (spare, fn-db), or rings anything.
  it("highlights exactly the components and edges a workflow uses", () => {
    const shown = selectionOnArchitecture(project, {
      kind: "workflow",
      workflowId: "create",
    });

    expect(shown).toEqual({ ringed: NONE, path: PATH });
  });

  // Fails if a step rings its caller's component, or the edge its call
  // arrives on isn't found from the caller's component, as for async work
  // the queue's, or the step loses its workflow's path.
  it.each([
    ["fn-step", "fn", "api-fn"],
    ["writer-step", "writer", "queue-writer"],
    ["db-step", "db", "writer-db"],
  ])(
    "rings step %s's component and the edge it arrives on",
    (stepId, id, edgeId) => {
      const shown = selectionOnArchitecture(project, {
        kind: "step",
        workflowId: "create",
        stepId,
      });

      expect(shown).toEqual({
        ringed: { componentIds: [id], edgeIds: [edgeId], groupIds: [] },
        path: PATH,
      });
    },
  );

  // Fails if the root step, which the user calls, rings an edge.
  it("rings only the root step's component", () => {
    const shown = selectionOnArchitecture(project, {
      kind: "step",
      workflowId: "create",
      stepId: "api-step",
    });

    expect(shown.ringed).toEqual({
      componentIds: ["api"],
      edgeIds: [],
      groupIds: [],
    });
  });

  // Fails if a call with no edge to it rings some other edge out of its
  // caller's component (fn-queue, which the enqueue uses, not this read).
  it("rings no edge for a call that has none", () => {
    const shown = selectionOnArchitecture(project, {
      kind: "step",
      workflowId: "create",
      stepId: "cache-step",
    });

    expect(shown.ringed).toEqual({
      componentIds: ["cache"],
      edgeIds: [],
      groupIds: [],
    });
  });

  // Fails if a workflow the project doesn't have, or a step its workflow
  // doesn't have, still shows the workflow's path or rings its component.
  it("shows nothing for a workflow or a step the project doesn't have", () => {
    const nothing = { ringed: NONE, path: NONE };

    expect(
      selectionOnArchitecture(project, { kind: "workflow", workflowId: "x" }),
    ).toEqual(nothing);
    expect(
      selectionOnArchitecture(project, {
        kind: "step",
        workflowId: "create",
        stepId: "x",
      }),
    ).toEqual(nothing);
  });

  // Fails if a component's or an edge's selection stops ringing it, or
  // shows a path.
  it("rings a selected component or edge, with no path", () => {
    expect(
      selectionOnArchitecture(project, {
        kind: "component",
        componentId: "db",
      }),
    ).toEqual({
      ringed: { componentIds: ["db"], edgeIds: [], groupIds: [] },
      path: NONE,
    });
    expect(
      selectionOnArchitecture(project, { kind: "edge", edgeId: "fn-db" }),
    ).toEqual({
      ringed: { componentIds: [], edgeIds: ["fn-db"], groupIds: [] },
      path: NONE,
    });
  });

  // Fails if a group's selection marks no group, rings any box or arrow of
  // its own, or shows a path.
  it("marks a selected group, and rings none of its boxes", () => {
    expect(
      selectionOnArchitecture(project, { kind: "group", groupId: "backend" }),
    ).toEqual({
      ringed: { componentIds: [], edgeIds: [], groupIds: ["backend"] },
      path: NONE,
    });
  });
});
