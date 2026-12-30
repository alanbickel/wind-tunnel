import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../domain/components/aws";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  COGNITO_AUTHORIZER,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../domain/components/testing/authorizer-project";
import {
  frontCalling,
  itemStoreProject,
  itemStoreRegistry,
  storeRead,
} from "../../domain/components/testing/item-store-project";
import type { Project, Step } from "../../domain/model/project";
import { removeComponent } from "../edits/component-edits";
import { sampleRecord } from "../testing/sample-record";
import {
  workflowRunChecks,
  type WorkflowRunCheck,
} from "./workflow-run-checks";

const registry = createAwsComponentRegistry();
const checkOf = (project: Project) =>
  workflowRunChecks({ project, registry }).get("read");

/** A check's step issues as sentences, by step ID. */
const sentencesOf = (check: WorkflowRunCheck | undefined) =>
  [...(check?.onSteps ?? [])].map(([id, said]) => [
    id,
    said.map(({ sentence }) => sentence),
  ]);

const REMOVED =
  "This step calls a component that isn't in the architecture any more.";

/** The sample, with the table's read given async work that calls the function back. */
function withAsyncOnRead(): Project {
  const [read] = sampleRecord.project.workflows;
  if (read === undefined) throw new Error("The sample has a workflow");
  const root: Step = {
    id: "api-invoke",
    componentId: "api",
    action: "invoke",
    calls: [
      {
        id: "fn-invoke",
        componentId: "fn",
        action: "invoke",
        calls: [
          {
            id: "table-read",
            componentId: "table",
            action: "read",
            async: { id: "fn-again", componentId: "fn", action: "invoke" },
          },
        ],
      },
    ],
  };
  return { ...sampleRecord.project, workflows: [{ ...read, root }] };
}

describe("workflowRunChecks", () => {
  // Fails if a sound workflow gets a count, or a step gets an issue.
  it("says nothing about a workflow that can run", () => {
    const check = checkOf(sampleRecord.project);

    expect(check?.problems).toBeUndefined();
    expect(check?.onSteps.size).toBe(0);
  });

  // Fails if a removed component's issue isn't on the step that calls it,
  // or the step after a removed caller gets a second issue that its
  // caller's already explains.
  it("puts a removed component's issue on the step that calls it", () => {
    const withoutTable = removeComponent(sampleRecord, {
      componentId: "table",
    });
    const withoutFn = removeComponent(sampleRecord, { componentId: "fn" });

    const table = checkOf(withoutTable.project);
    const fn = checkOf(withoutFn.project);

    expect(table?.problems).toBe("1 problem");
    expect(sentencesOf(table)).toEqual([["table-read", [REMOVED]]]);
    expect(fn?.problems).toBe("1 problem");
    expect(sentencesOf(fn)).toEqual([["fn-invoke", [REMOVED]]]);
  });

  // Fails if a step's issue loses its kind, or the kind isn't the issue's
  // own: each issue carries its kind beside its sentence, in order.
  it("gives each step issue its kind beside its sentence", () => {
    const withoutTable = removeComponent(sampleRecord, {
      componentId: "table",
    });

    expect(checkOf(withoutTable.project)?.onSteps.get("table-read")).toEqual([
      { kind: "unknown-component", sentence: REMOVED },
    ]);
    expect(
      checkOf(withAsyncOnRead())
        ?.onSteps.get("table-read")
        ?.map(({ kind }) => kind),
    ).toEqual(["async-not-delivered", "async-not-on-enqueue"]);
  });

  // Fails if an issue about a step's own async work lands on the async
  // work's first step, or the async step's missing edge lands on the step
  // that holds it (both their paths end in "async"), or the count is one
  // per step instead of one per issue: two of the three issues share a step.
  it("tells a step's async issues from its async work's", () => {
    const check = checkOf(withAsyncOnRead());

    expect(check?.problems).toBe("3 problems");
    expect(sentencesOf(check)).toEqual([
      [
        "table-read",
        [
          "This step gives Table async work to deliver, but only queue-like components can deliver it.",
          'This step gives async work to a "read" step; only "enqueue" steps can have it.',
        ],
      ],
      [
        "fn-again",
        ["This step calls Function from Table, which has no edge to it."],
      ],
    ]);
  });

  // Fails if request settings issues don't reach the step's outline: if
  // STEP_PATHS gives them a path to no step, or the count leaves them out.
  it("puts each request settings issue on the step that sets them", () => {
    const root = frontCalling(storeRead({ itemSizeKb: 0, colour: "red" }));
    const check = workflowRunChecks({
      project: itemStoreProject(root),
      registry: itemStoreRegistry(),
    }).get("w");

    expect(check?.problems).toBe("2 problems");
    expect([...(check?.onSteps.keys() ?? [])]).toEqual(["store-read"]);
    expect(sentencesOf(check)[0]?.[1]).toEqual([
      expect.stringMatching(
        /^This step gives store an invalid itemSizeKb for "read"/,
      ),
      expect.stringMatching(
        /^This step gives store invalid request settings for "read"/,
      ),
    ]);
  });

  // Fails if a cache issue doesn't reach the outline of the step it's on,
  // the guarded call or the root: if STEP_PATHS gives any of the three
  // kinds a path to no step, or the count leaves one out.
  it("puts each cache issue on the step the cache is on", () => {
    const cache = { ownerId: "front", hitRatio: 1 };
    const guarded = { ...storeRead(), cache };
    const root = { ...frontCalling(guarded), cache: { ownerId: "store" } };
    const check = workflowRunChecks({
      project: itemStoreProject(root),
      registry: itemStoreRegistry(),
    }).get("w");

    expect(check?.problems).toBe("3 problems");
    expect(sentencesOf(check)).toEqual([
      [
        "front-invoke",
        [
          "This step guards the first step on front with a cache, but only a call can be cached.",
          "This step guards a call with a cache in store, which holds no caches.",
        ],
      ],
      [
        "store-read",
        [
          expect.stringMatching(
            /^This step gives the cache in front an invalid hitRatio/,
          ),
        ],
      ],
    ]);
  });

  // Fails if an authorizer issue doesn't reach the outline of the step it's
  // on: if STEP_PATHS gives any of the four kinds a path to no step, or to
  // the wrong one.
  it("puts each authorizer issue on the authorizer step", () => {
    const tableRead: Step = {
      id: "table-read",
      componentId: "table",
      action: "read",
      role: "authorizer",
    };
    const handler: Step = { ...HANDLER, calls: [tableRead] };
    const cognito = { ...COGNITO_AUTHORIZER, cache: { ownerId: "api" } };
    const enqueue: Step = {
      id: "queue-enqueue",
      componentId: "queue",
      action: "enqueue",
      async: LAMBDA_AUTHORIZER,
    };
    const project = authorizerProject(apiCalling(handler, cognito, enqueue));
    const check = workflowRunChecks({
      project,
      registry: authorizerRegistry(),
    }).get("w");

    expect(check?.problems).toBe("4 problems");
    expect(
      [...(check?.onSteps ?? [])].map(([id, said]) => [id, said.length]),
    ).toEqual([
      ["table-read", 1],
      ["pool-check-token", 2],
      ["auth-fn-invoke", 1],
    ]);
  });
});
