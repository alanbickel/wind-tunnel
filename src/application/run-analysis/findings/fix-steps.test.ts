import { describe, expect, it } from "vitest";
import type { Project, Step, Workflow } from "../../../domain/model/project";
import { sampleFinding } from "../../testing/sample-findings";
import { apiGatewayAdvice } from "./catalog/api-gateway-advice";
import { verifiedPermissionsAdvice } from "./catalog/verified-permissions-advice";
import type { FailedByWorkflowStatement } from "./detectors/failed-requests-phrases";
import type { Fix } from "./finding";
import { findingKey } from "./finding-key";
import { stepsAboutFix } from "./fix-steps";

/** A workflow whose API step calls an authorizer step, guarded when `cached`. */
function workflow(id: string, cached: boolean): Workflow {
  const authorizer: Step = {
    id: `${id}-auth`,
    componentId: "auth-fn",
    action: "invoke",
    role: "authorizer",
    ...(cached ? { cache: { ownerId: "api", ttlSeconds: 120 } } : {}),
    calls: [{ id: `${id}-store`, componentId: "store", action: "read" }],
  };
  return {
    id,
    name: `Workflow ${id}`,
    root: {
      id: `${id}-api`,
      componentId: "api",
      action: "invoke",
      calls: [authorizer],
    },
  };
}

const project: Project = {
  id: "p",
  name: "p",
  architecture: { components: [], edges: [], accountGroups: [] },
  workflows: [
    workflow("get", true),
    workflow("create", true),
    workflow("list", false),
  ],
  workloads: [],
};

/** API Gateway's fixes for a failed authorizer: the cache, then the concurrency. */
function apiGatewayFix(index: number): Fix {
  const fix = apiGatewayAdvice.reasons["authorizer-failed"]?.fixes[index];
  if (fix === undefined) throw new Error(`No fix ${String(index)}`);
  return fix;
}

const CACHE_FIX = apiGatewayFix(0);

/** A finding keyed to the component, whose failed requests ran the workflows. */
function findingAt(componentId: string, workflowIds: readonly string[]) {
  const byWorkflow: FailedByWorkflowStatement = {
    kind: "failed-by-workflow",
    workflows: workflowIds.map((workflowId) => ({ workflowId, failed: 1 })),
    failed: workflowIds.length,
    answered: 10,
  };
  return sampleFinding({
    key: findingKey({ kind: "failed-requests", componentId }),
    reasons: workflowIds.length === 0 ? [] : [byWorkflow],
  });
}

const stepsAbout = (fix: Fix, ...findings: ReturnType<typeof findingAt>[]) =>
  stepsAboutFix({ project, fix, findings }).map((s) => s.stepId);

describe("stepsAboutFix", () => {
  // Fails if the links name an authorizer step of a workflow the finding's
  // failed requests didn't run, or one without a cache, or leave out one
  // that has both, or label a step other than by its workflow.
  it("names the guarded authorizer steps of the workflows that failed", () => {
    expect(stepsAbout(CACHE_FIX, findingAt("api", ["get", "list"]))).toEqual([
      "get-auth",
    ]);
    expect(
      stepsAboutFix({
        project,
        fix: CACHE_FIX,
        findings: [findingAt("api", ["get", "create"])],
      }),
    ).toEqual([
      { workflowId: "get", stepId: "get-auth", label: "Workflow get's" },
      {
        workflowId: "create",
        stepId: "create-auth",
        label: "Workflow create's",
      },
    ]);
  });

  // Fails if a finding at the component the authorizer calls, which names no
  // workflow, finds no steps, or the same step from two findings is listed twice.
  it("finds the steps above a finding's component, each once", () => {
    expect(stepsAbout(CACHE_FIX, findingAt("store", []))).toEqual([
      "get-auth",
      "create-auth",
    ]);
    expect(
      stepsAbout(
        CACHE_FIX,
        findingAt("api", ["get"]),
        findingAt("store", ["get"]),
      ),
    ).toEqual(["get-auth"]);
  });

  // Fails if a fix that isn't about a setting gets links, or the cache fix
  // of Verified Permissions isn't about the authorizer's cache.
  it("gives no steps to a fix without an `about`, and both cache fixes the same", () => {
    const concurrency = apiGatewayFix(1);
    expect(stepsAbout(concurrency, findingAt("api", ["get"]))).toEqual([]);
    expect(concurrency.about).toBeUndefined();
    const cacheDecisions = Object.values(verifiedPermissionsAdvice.limits)
      .flatMap((l) => l.fixes)
      .find((f) => f.about !== undefined);
    expect(cacheDecisions?.about).toBe("authorizer-cache");
    expect(CACHE_FIX.about).toBe("authorizer-cache");
  });
});
