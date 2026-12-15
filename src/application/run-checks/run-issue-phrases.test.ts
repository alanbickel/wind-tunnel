import { describe, expect, it } from "vitest";
import type { StepIssue, WorkloadIssue } from "../../domain/model/run-issue";
import {
  stepIssueOnStep,
  stepIssueText,
  workloadIssueText,
  type RunIssueNames,
} from "./run-issue-phrases";

const names: RunIssueNames = {
  component: (id) => `<${id}>`,
  workflow: (id) => `[${id}]`,
  account: (id) => `<account ${id}>`,
  typeName: (type) => `<${type}>`,
};

const STEP_ISSUES: readonly (readonly [StepIssue, string])[] = [
  [
    { kind: "unknown-component", path: [], componentId: "db" },
    "[a] calls a component that isn't in the architecture any more.",
  ],
  [
    { kind: "missing-edge", path: [], fromId: "api", toId: "db" },
    "[a] calls <db> from <api>, which has no edge to it.",
  ],
  [
    {
      kind: "action-not-accepted",
      path: [],
      componentId: "q",
      action: "read",
      accepted: ["enqueue"],
    },
    '[a] asks <q> to "read", but it accepts only "enqueue".',
  ],
  [
    { kind: "async-not-on-enqueue", path: [], action: "invoke" },
    '[a] gives async work to a "invoke" step; only "enqueue" steps can have it.',
  ],
  [
    { kind: "async-not-delivered", path: [], componentId: "fn" },
    "[a] gives <fn> async work to deliver, but only queue-like components can deliver it.",
  ],
  [
    {
      kind: "invalid-request-settings",
      path: [],
      settingPath: ["itemSizeKb"],
      componentId: "db",
      action: "read",
      message: "Too big: expected number to be <=400",
    },
    '[a] gives <db> an invalid itemSizeKb for "read" (Too big: expected number to be <=400).',
  ],
  [
    {
      kind: "invalid-request-settings",
      path: [],
      settingPath: [],
      componentId: "db",
      action: "write",
      message: 'Unrecognized key: "colour"',
    },
    '[a] gives <db> invalid request settings for "write" (Unrecognized key: "colour").',
  ],
  [
    {
      kind: "cache-owner-without-caches",
      path: [],
      ownerId: "db",
      ownerExists: true,
    },
    "[a] guards a call with a cache in <db>, which holds no caches.",
  ],
  [
    {
      kind: "cache-owner-without-caches",
      path: [],
      ownerId: "gone",
      ownerExists: false,
    },
    "[a] guards a call with a cache in a component that isn't in the architecture any more.",
  ],
  [
    {
      kind: "cache-on-uncalled-step",
      path: [],
      componentId: "api",
      step: "root",
    },
    "[a] guards the first step on <api> with a cache, but only a call can be cached.",
  ],
  [
    {
      kind: "cache-on-uncalled-step",
      path: [],
      componentId: "fn",
      step: "async",
    },
    "[a] guards async work on <fn> with a cache, but only a call can be cached.",
  ],
  [
    {
      kind: "invalid-cache-settings",
      path: [],
      settingPath: ["hitRatio"],
      ownerId: "api",
      message: "Too big: expected number to be <1",
    },
    "[a] gives the cache in <api> an invalid hitRatio (Too big: expected number to be <1).",
  ],
  [
    {
      kind: "invalid-cache-settings",
      path: [],
      settingPath: [],
      ownerId: "api",
      message: 'Unrecognized key: "size"',
    },
    '[a] gives the cache in <api> invalid cache settings (Unrecognized key: "size").',
  ],
  [
    {
      kind: "cache-on-checked-authorizer",
      path: [],
      componentId: "pool",
    },
    "[a] guards the authorizer <pool> with a cache, but the caller checks requests against it without calling it, so there's nothing to cache: remove the cache.",
  ],
  [
    {
      kind: "authorizer-not-a-call",
      path: [],
      componentId: "fn",
      step: "root",
    },
    "[a] makes the first step on <fn> an authorizer, but only a call can authorize its caller: make it the first call of the component it authorizes.",
  ],
  [
    {
      kind: "authorizer-not-a-call",
      path: [],
      componentId: "fn",
      step: "async",
    },
    "[a] makes async work on <fn> an authorizer, but only a call can authorize its caller: make it the first call of the component it authorizes.",
  ],
  [
    {
      kind: "authorizer-not-first",
      path: [],
      componentId: "fn",
      callerId: "api",
    },
    "[a] calls <fn> as an authorizer after <api>'s other calls: make it <api>'s first call, so nothing runs before the request is authorized.",
  ],
  [
    {
      kind: "not-an-authorizer",
      path: [],
      componentId: "db",
      action: "read",
      authorizerAction: undefined,
    },
    "[a] makes <db> an authorizer, but it can't be one: call a component that can, such as a Lambda function or a Cognito user pool.",
  ],
  [
    {
      kind: "not-an-authorizer",
      path: [],
      componentId: "pool",
      action: "sign-in",
      authorizerAction: "check-token",
    },
    '[a] asks <pool> to authorize with "sign-in", but it authorizes with "check-token": change the step\'s action.',
  ],
];

const WORKLOAD_ISSUES: readonly (readonly [WorkloadIssue, string])[] = [
  [{ kind: "empty-mix", path: [] }, "The mix has no workflows."],
  [
    { kind: "unknown-workflow", path: [], workflowId: "gett" },
    'The mix names a workflow that isn\'t in the project: "gett".',
  ],
  [
    { kind: "repeated-workflow", path: [], workflowId: "get" },
    "The mix names [get] more than once.",
  ],
  [
    { kind: "weight-not-positive", path: [], workflowId: "get", weight: 0 },
    "The mix gives [get] a weight of 0; weights must be positive.",
  ],
  [{ kind: "empty-profile", path: [] }, "The profile has no points."],
  [
    {
      kind: "profile-time-not-increasing",
      path: [],
      atMs: 5_000,
      previousAtMs: 10_000,
    },
    "The profile's times must increase; 5 s comes after 10 s.",
  ],
  [
    { kind: "negative-rate", path: [], atMs: 0, requestsPerSec: -5 },
    "The profile's rate at 0 s is -5 requests per second; rates can't be negative.",
  ],
];

describe("run issue phrases", () => {
  // Fails if a step issue's phrase changes, or names a component by ID.
  it.each(STEP_ISSUES)("words %o", (issue, text) => {
    expect(stepIssueText({ issue, workflowIds: ["a"] }, names)).toBe(text);
  });

  // Fails if a step's own outline line words an issue with a workflow, an
  // ID, or a plural verb, rather than as UX §2.4 step 5 has it.
  it("words an issue on its step with the step as the subject", () => {
    const removed: StepIssue = {
      kind: "unknown-component",
      path: [],
      componentId: "db",
    };
    const noEdge: StepIssue = {
      kind: "missing-edge",
      path: [],
      fromId: "api",
      toId: "db",
    };

    expect(stepIssueOnStep(removed, names)).toBe(
      "This step calls a component that isn't in the architecture any more.",
    );
    expect(stepIssueOnStep(noEdge, names)).toBe(
      "This step calls <db> from <api>, which has no edge to it.",
    );
  });

  // Fails if a workload issue's phrase changes.
  it.each(WORKLOAD_ISSUES)("words %o", (issue, text) => {
    expect(workloadIssueText(issue, names)).toBe(text);
  });

  // Fails if the verb doesn't agree with several workflows, or the list
  // loses its "and".
  it("names several workflows as one subject", () => {
    const issue: StepIssue = {
      kind: "unknown-component",
      path: [],
      componentId: "db",
    };
    expect(stepIssueText({ issue, workflowIds: ["a", "b"] }, names)).toBe(
      "[a] and [b] call a component that isn't in the architecture any more.",
    );
    expect(stepIssueText({ issue, workflowIds: ["a", "b", "c"] }, names)).toBe(
      "[a], [b], and [c] call a component that isn't in the architecture any more.",
    );
  });
});
