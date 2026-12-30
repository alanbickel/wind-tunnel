import { describe, expect, it } from "vitest";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  COGNITO_AUTHORIZER,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../domain/components/testing/authorizer-project";
import type { Project, Step } from "../../domain/model/project";
import { callNumbersOf, type CallNumbersContext } from "./call-numbers";

const registry = authorizerRegistry();

const edge = (from: string, to: string) => ({
  id: `${from}-${to}`,
  from,
  to,
  latencyMs: 1,
  timeoutMs: 1000,
  retry: { maxAttempts: 1, backoff: "none" as const, baseDelayMs: 0 },
});

// api calls fn; fn calls cache, then queue (which delivers to writer), then
// cache again; writer calls db. So the calls, in order: api-fn 1, fn-cache 2,
// fn-queue 3, queue-writer 4 (async), writer-db 5, fn-cache 6 (the queue's
// async work finishes its tree before fn's next call).
const root: Step = {
  id: "s-api",
  componentId: "api",
  action: "invoke",
  calls: [
    {
      id: "s-fn",
      componentId: "fn",
      action: "invoke",
      calls: [
        { id: "s-cache", componentId: "cache", action: "read" },
        {
          id: "s-queue",
          componentId: "queue",
          action: "enqueue",
          async: {
            id: "s-writer",
            componentId: "writer",
            action: "invoke",
            calls: [{ id: "s-db", componentId: "db", action: "write" }],
          },
        },
        { id: "s-cache-2", componentId: "cache", action: "read" },
      ],
    },
  ],
};

const project: Project = {
  id: "p",
  name: "p",
  architecture: {
    components: ["api", "fn", "cache", "queue", "writer", "db"].map((id) => ({
      id,
      type: "lambda",
      name: id,
      config: {},
    })),
    edges: [
      edge("api", "fn"),
      edge("fn", "cache"),
      edge("fn", "queue"),
      edge("queue", "writer"),
      edge("writer", "db"),
    ],
    accountGroups: [],
  },
  workflows: [{ id: "w", name: "w", root }],
  workloads: [],
};

const plain = (number: number, problem = false) => ({
  number,
  authorizer: false,
  cache: undefined,
  problem,
});

const context: CallNumbersContext = { project, registry };
const WORKFLOW = { kind: "workflow", workflowId: "w" } as const;

describe("callNumbersOf", () => {
  // Fails if the numbers aren't in the order the requests make the calls
  // (depth first, async work after the step's calls), skip the root, or
  // leave an edge several calls share with one number only, or mark a call
  // with no issue (these steps' actions are Lambda's, which the cache, the
  // queue, and the table don't accept: calls 2, 3, 5 and 6 have issues, 1 and 4
  // don't) or miss one that has an issue.
  it("numbers a workflow's calls in order and lists each of a shared edge's", () => {
    expect(callNumbersOf(context, WORKFLOW)).toEqual([
      { edgeId: "api-fn", calls: [plain(1)] },
      { edgeId: "fn-cache", calls: [plain(2, true), plain(6, true)] },
      { edgeId: "fn-queue", calls: [plain(3, true)] },
      { edgeId: "queue-writer", calls: [plain(4)] },
      { edgeId: "writer-db", calls: [plain(5, true)] },
    ]);
  });

  // Fails if a step's selection loses its workflow's numbers.
  it("keeps the numbers while one of the workflow's steps is selected", () => {
    expect(
      callNumbersOf(context, { kind: "step", workflowId: "w", stepId: "s-db" }),
    ).toEqual(callNumbersOf(context, WORKFLOW));
  });

  // Fails if any other selection, or none, or a workflow the project doesn't
  // have, shows numbers.
  it("numbers nothing for any other selection", () => {
    expect(callNumbersOf(context, undefined)).toEqual([]);
    expect(
      callNumbersOf(context, { kind: "component", componentId: "fn" }),
    ).toEqual([]);
    expect(
      callNumbersOf(context, { kind: "workflow", workflowId: "gone" }),
    ).toEqual([]);
  });
});

/** The marks on the calls of one edge of the authorizer project's workflow "w". */
function marksOnEdge(root: Step, edgeId: string) {
  const authorizing = authorizerProject(root);
  const numbered = callNumbersOf({ project: authorizing, registry }, WORKFLOW);
  return numbered.find((n) => n.edgeId === edgeId)?.calls;
}

describe("callNumbersOf marks", () => {
  // Fails if an authorizer's call number lacks its shield or the cache's word
  // for its chip, or another call's number gets either.
  it("marks an invoked authorizer's call, and no other", () => {
    const guarded = {
      ...LAMBDA_AUTHORIZER,
      cache: { ownerId: "api", ttlSeconds: 120, hitRatio: 0.9 },
    };
    const root = apiCalling(guarded, HANDLER);
    expect(marksOnEdge(root, "api->auth-fn")).toEqual([
      {
        number: 1,
        authorizer: true,
        cache: "cache 120 s",
        problem: false,
      },
    ]);
    expect(marksOnEdge(root, "api->handler")).toEqual([plain(2)]);
  });

  // Fails if an authorizer with no cache is given a chip.
  it("gives an authorizer with no cache the shield only", () => {
    const root = apiCalling(LAMBDA_AUTHORIZER, HANDLER);
    expect(marksOnEdge(root, "api->auth-fn")).toEqual([
      { number: 1, authorizer: true, cache: undefined, problem: false },
    ]);
  });

  // Fails if a step its caller checks is given a cache chip, which a
  // Cognito-style authorizer never has.
  it("gives an authorizer its caller checks the shield only", () => {
    const root = apiCalling(COGNITO_AUTHORIZER, HANDLER);
    expect(marksOnEdge(root, "api->pool")).toEqual([
      { number: 1, authorizer: true, cache: undefined, problem: false },
    ]);
  });

  // Fails if an edge two calls share loses a call's own marks: the authorizer
  // and the ordinary call on the same arrow keep theirs apart.
  it("keeps each call's marks on an edge they share", () => {
    const again: Step = {
      id: "auth-again",
      componentId: "auth-fn",
      action: "invoke",
    };
    const root = apiCalling(LAMBDA_AUTHORIZER, again);
    expect(marksOnEdge(root, "api->auth-fn")).toEqual([
      { number: 1, authorizer: true, cache: undefined, problem: false },
      plain(2),
    ]);
  });
});
