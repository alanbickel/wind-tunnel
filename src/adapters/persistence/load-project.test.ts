import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../domain/components/aws";
import { loadProject } from "./load-project";

const registry = createAwsComponentRegistry();

/** A small valid document: api -> fn -> queue, with async work on fn. */
function document(): Record<string, unknown> {
  return {
    schemaVersion: 5,
    id: "p1",
    name: "Orders",
    description: "A test project",
    createdAt: "2026-10-14T12:00:00Z",
    updatedAt: "2026-10-14T12:30:00.000+02:00",
    source: { templateId: "template-a", templateVersion: 1 },
    architecture: {
      components: [
        {
          id: "api",
          type: "api-gateway",
          name: "API",
          config: { overhead: { kind: "constant", valueMs: 10 } },
        },
        {
          id: "fn",
          type: "lambda",
          name: "Function",
          config: {
            coldStart: { kind: "constant", valueMs: 300 },
            idleTimeoutSec: 600,
            computeTime: { kind: "constant", valueMs: 20 },
          },
        },
        {
          id: "queue",
          type: "sqs",
          name: "Queue",
          config: {
            consumerMaxConcurrency: 2,
            sendLatency: { kind: "constant", valueMs: 5 },
          },
        },
      ],
      edges: [edge("api", "fn"), edge("fn", "queue"), edge("queue", "fn")],
    },
    workflows: [
      {
        id: "create",
        name: "Create order",
        root: {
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
                  id: "queue-enqueue",
                  componentId: "queue",
                  action: "enqueue",
                  async: {
                    id: "fn-invoke-2",
                    componentId: "fn",
                    action: "invoke",
                  },
                },
              ],
            },
          ],
        },
      },
    ],
    workloads: [
      {
        id: "steady",
        name: "Steady",
        durationSec: 60,
        seed: 42,
        mix: [{ workflowId: "create", weight: 1 }],
        profile: [{ atSec: 0, requestsPerSec: 50 }],
      },
    ],
    layout: { nodes: { api: { x: 0, y: 0 }, fn: { x: 200, y: 0 } } },
  };
}

function edge(from: string, to: string) {
  return {
    id: `${from}->${to}`,
    from,
    to,
    latencyMs: 1,
    timeoutMs: 1_000,
    retry: { maxAttempts: 1, backoff: "none", baseDelayMs: 0 },
  };
}

/** Sets `value` at `path` inside `target`; the parents must exist. */
function set(target: unknown, path: (string | number)[], value: unknown) {
  let node = target as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) {
    node = node[key] as Record<string | number, unknown>;
  }
  const last = path[path.length - 1];
  if (last === undefined) throw new Error("empty path");
  node[last] = value;
}

const issuesFor = (input: unknown) => {
  const result = loadProject(input, registry);
  return result.ok ? [] : result.issues;
};

describe("loadProject", () => {
  it("maps a valid document to a record, keeping document-only fields out of the domain", () => {
    const result = loadProject(document(), registry);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const { project } = result.record;
    expect(Object.keys(project).sort()).toEqual([
      "architecture",
      "description",
      "id",
      "name",
      "workflows",
      "workloads",
    ]);
    expect(project.workflows[0]?.root.calls?.[0]?.calls?.[0]).toEqual({
      id: "queue-enqueue",
      componentId: "queue",
      action: "enqueue",
      async: { id: "fn-invoke-2", componentId: "fn", action: "invoke" },
    });
    expect(result.record.layout.nodes["fn"]).toEqual({ x: 200, y: 0 });
    expect(result.record.source).toEqual({
      templateId: "template-a",
      templateVersion: 1,
    });
  });

  it("converts workload times from the document's seconds to milliseconds", () => {
    const doc = document();
    set(
      doc,
      ["workloads", 0, "profile"],
      [
        { atSec: 0, requestsPerSec: 50 },
        { atSec: 1.5, requestsPerSec: 80 },
      ],
    );
    const result = loadProject(doc, registry);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const workload = result.record.project.workloads[0];
    expect(workload?.durationMs).toBe(60_000);
    expect(workload?.profile).toEqual([
      { atMs: 0, requestsPerSec: 50 },
      { atMs: 1_500, requestsPerSec: 80 },
    ]);
  });

  // Fails if the build reads a version it has no schema for, or the message
  // stops naming the version it reads.
  it("refuses an unknown schema version, or something that isn't a project", () => {
    const newer = document();
    newer["schemaVersion"] = 6;
    expect(issuesFor(newer)).toEqual([
      {
        path: ["schemaVersion"],
        message:
          "Unsupported schema version 6; this version of Wind Tunnel reads versions 2 to 5.",
      },
    ]);
    expect(issuesFor("hello")[0]?.message).toMatch(/no schemaVersion/);
  });

  // Fails if a migration from version 1 is added, or CURRENT_SCHEMA_VERSION
  // goes back to 1: version 1 was dropped, not migrated (ADR-0020).
  it("refuses a version 1 document as unsupported, naming versions 2 to 5", () => {
    const v1 = document();
    v1["schemaVersion"] = 1;
    expect(issuesFor(v1)).toEqual([
      {
        path: ["schemaVersion"],
        message:
          "Unsupported schema version 1; this version of Wind Tunnel reads versions 2 to 5.",
      },
    ]);
  });

  // Fails if loadProject stops migrating, or the migration stops dropping
  // Lambda's concurrency (ADR-0027 decision 7).
  it("opens a version 2 document, dropping its Lambda's concurrency", () => {
    const v2 = document();
    v2["schemaVersion"] = 2;
    set(v2, ["architecture", "components", 1, "config", "concurrency"], 50);
    const loaded = loadProject(v2, registry);
    if (!loaded.ok) throw new Error("expected the document to load");
    const config = loaded.record.project.architecture.components[1]?.config;
    expect(config).not.toHaveProperty("concurrency");
  });

  // Fails if loadProject stops migrating, or the migration stops dropping
  // API Gateway's rate and burst, which the schema would then refuse.
  it("opens a version 3 document, dropping its API Gateway's rate and burst", () => {
    const v3 = document();
    v3["schemaVersion"] = 3;
    set(v3, ["architecture", "components", 0, "config", "ratePerSec"], 100);
    set(v3, ["architecture", "components", 0, "config", "burst"], 10);
    const loaded = loadProject(v3, registry);
    if (!loaded.ok) throw new Error("expected the document to load");
    expect(loaded.record.project.architecture.components[0]?.config).toEqual({
      overhead: { kind: "constant", valueMs: 10 },
    });
  });

  // Fails if loadProject stops migrating, or the migration stops dropping
  // Cognito's rate, which the schema would then refuse.
  it("opens a version 4 document, dropping its Cognito pool's rate", () => {
    const v4 = document();
    v4["schemaVersion"] = 4;
    const architecture = v4["architecture"] as { components: unknown[] };
    architecture.components.push({
      id: "pool",
      type: "cognito",
      name: "Users",
      config: {
        userAuthenticationPerSec: 50,
        signInLatency: { kind: "constant", valueMs: 200 },
        refreshLatency: { kind: "constant", valueMs: 100 },
      },
    });
    const loaded = loadProject(v4, registry);
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.issues));
    const pool = loaded.record.project.architecture.components.find(
      (c) => c.id === "pool",
    );
    expect(pool?.config).not.toHaveProperty("userAuthenticationPerSec");
  });

  // Fails if the v2 step schema makes `id` optional.
  it("refuses a step with no ID, at the step", () => {
    const doc = document();
    const path = ["workflows", 0, "root", "calls", 0, "calls", 0, "async"];
    set(doc, [...path, "id"], undefined);
    expect(issuesFor(doc).map((i) => i.path)).toEqual([[...path, "id"]]);
  });

  // Fails if loadProject stops checking step IDs are unique: here the
  // async step takes the root's ID.
  it("refuses two steps that share an ID, naming it", () => {
    const doc = document();
    const path = ["workflows", 0, "root", "calls", 0, "calls", 0, "async"];
    set(doc, [...path, "id"], "api-invoke");
    expect(issuesFor(doc)).toEqual([
      { path: [...path, "id"], message: 'Duplicate step ID "api-invoke".' },
    ]);
  });

  it("reports every shape problem with its path", () => {
    const doc = document();
    set(doc, ["architecture", "edges", 0, "timeoutMs"], 0);
    set(doc, ["workloads", 0, "seed"], -1);
    set(doc, ["createdAt"], "yesterday");
    expect(issuesFor(doc).map((i) => i.path)).toEqual([
      ["createdAt"],
      ["architecture", "edges", 0, "timeoutMs"],
      ["workloads", 0, "seed"],
    ]);
  });

  // Fails if the edge schema accepts only a custom policy, drops the
  // preset's maxAttempts, or lets the preset carry a custom policy's
  // fields (ADR-0025 decision 4).
  it("loads an edge's retries as a custom policy or the AWS SDK standard preset", () => {
    const preset = { preset: "aws-sdk-standard", maxAttempts: 5 };
    const doc = document();
    set(doc, ["architecture", "edges", 1, "retry"], preset);
    const result = loadProject(doc, registry);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const [custom, withPreset] = result.record.project.architecture.edges;
    expect(custom?.retry).toEqual(edge("a", "b").retry);
    expect(withPreset?.retry).toEqual(preset);

    set(doc, ["architecture", "edges", 1, "retry"], {
      ...preset,
      baseDelayMs: 25,
    });
    expect(issuesFor(doc)[0]?.path).toEqual([
      "architecture",
      "edges",
      1,
      "retry",
    ]);
  });

  it("rejects unknown keys, so typos in templates are caught", () => {
    const doc = document();
    set(doc, ["architecture", "edges", 1, "latencyMS"], 5);
    const issues = issuesFor(doc);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path).toEqual(["architecture", "edges", 1]);
    expect(issues[0]?.message).toMatch(/latencyMS/);
  });

  // Fails if the schema's step actions stop following StepAction: say, a
  // hand-written list without Cognito's sign-in and refresh.
  it("loads Cognito's sign-in and refresh steps", () => {
    const doc = document();
    const architecture = doc["architecture"] as {
      components: unknown[];
      edges: unknown[];
    };
    architecture.components.push({
      id: "pool",
      type: "cognito",
      name: "Users",
      config: {
        signInLatency: { kind: "constant", valueMs: 200 },
        refreshLatency: { kind: "constant", valueMs: 100 },
      },
    });
    architecture.edges.push(edge("fn", "pool"));
    set(
      doc,
      ["workflows", 0, "root", "calls", 0, "calls"],
      [
        { id: "pool-sign-in", componentId: "pool", action: "sign-in" },
        { id: "pool-refresh", componentId: "pool", action: "refresh" },
      ],
    );
    const result = loadProject(doc, registry);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const fn = result.record.project.workflows[0]?.root.calls?.[0];
    expect(fn?.calls?.map((step) => step.action)).toEqual([
      "sign-in",
      "refresh",
    ]);
  });

  // Fails if the schema's step actions stop following StepAction: say, a
  // hand-written list without Verified Permissions' two actions.
  it("loads Verified Permissions' authorization steps", () => {
    const doc = document();
    const architecture = doc["architecture"] as {
      components: unknown[];
      edges: unknown[];
    };
    architecture.components.push({
      id: "store",
      type: "verified-permissions",
      name: "Policies",
      config: {
        isAuthorizedPerSec: 200,
        isAuthorizedWithTokenPerSec: 200,
        isAuthorizedLatency: { kind: "constant", valueMs: 10 },
        isAuthorizedWithTokenLatency: { kind: "constant", valueMs: 12 },
      },
    });
    architecture.edges.push(edge("fn", "store"));
    set(
      doc,
      ["workflows", 0, "root", "calls", 0, "calls"],
      [
        { id: "store-check", componentId: "store", action: "is-authorized" },
        {
          id: "store-token",
          componentId: "store",
          action: "is-authorized-with-token",
        },
      ],
    );
    const result = loadProject(doc, registry);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const fn = result.record.project.workflows[0]?.root.calls?.[0];
    expect(fn?.calls?.map((step) => step.action)).toEqual([
      "is-authorized",
      "is-authorized-with-token",
    ]);
  });

  it("checks nested steps", () => {
    const doc = document();
    set(
      doc,
      ["workflows", 0, "root", "calls", 0, "calls", 0, "async", "action"],
      "delete",
    );
    expect(issuesFor(doc).map((i) => i.path)).toEqual([
      ["workflows", 0, "root", "calls", 0, "calls", 0, "async", "action"],
    ]);
  });

  // Fails if loadProject stops checking the architecture's own rules.
  it("then checks the architecture's rules", () => {
    const doc = document();
    set(doc, ["architecture", "edges", 2, "to"], "ghost");
    expect(issuesFor(doc)).toEqual([
      {
        path: ["architecture", "edges", 2, "to"],
        message: 'Edge "queue->fn" refers to unknown component "ghost".',
      },
    ]);
  });

  // Fails if loadProject refuses run issues again: a step with no edge to
  // follow stops a run, not opening (ADR-0019).
  it("opens a document whose workflow has a run issue", () => {
    const doc = document();
    const architecture = doc["architecture"] as { edges: unknown[] };
    architecture.edges.splice(2, 1); // queue -> fn
    expect(loadProject(doc, registry)).toMatchObject({ ok: true });
  });

  it("then checks each component's type and config", () => {
    const doc = document();
    set(doc, ["architecture", "components", 1, "config", "idleTimeoutSec"], -5);
    expect(issuesFor(doc).map((i) => i.path)).toEqual([
      ["architecture", "components", 1, "config", "idleTimeoutSec"],
    ]);
  });
});
