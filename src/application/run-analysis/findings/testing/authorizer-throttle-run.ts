import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  HANDLER,
  IS_AUTHORIZED_WITH_TOKEN,
  LAMBDA_AUTHORIZER,
} from "../../../../domain/components/testing/authorizer-project";
import { simulateWithMetrics } from "../../../../domain/metrics/metrics-collector";
import type { Edge, Project } from "../../../../domain/model/project";
import type { RunSoFar } from "../../run-so-far";

/** How the authorizer Lambda calls `policies`. */
export type PoliciesRetry = "none" | "aws-sdk-standard";

/**
 * A run in which `policies` throttles under a Lambda authorizer: for its
 * first 6 s the API sends 12 requests a second through `auth-fn`, which
 * calls `IsAuthorizedWithToken` on a policy store that allows 5 a second,
 * so the API fails requests as `authorizer-failed (policies: throttled)`.
 * Then the load drops to 2 a second and the failures stop. With the AWS
 * SDK's standard retries on `auth-fn → policies`, some refusals are
 * retried and served.
 */
export function authorizerThrottleRun(retry: PoliciesRetry): RunSoFar {
  const project = withPoliciesRetry(throttledProject(), retry);
  const { snapshots } = simulateWithMetrics({
    project,
    workloadId: "load",
    registry: authorizerRegistry(),
  });
  return { project, workloadId: "load", snapshots };
}

function throttledProject(): Project {
  const project = authorizerProject(
    apiCalling(
      { ...LAMBDA_AUTHORIZER, calls: [IS_AUTHORIZED_WITH_TOKEN] },
      HANDLER,
    ),
    { configs: { policies: { isAuthorizedWithTokenPerSec: 5 } } },
  );
  return {
    ...project,
    workloads: project.workloads.map((w) => ({
      ...w,
      profile: [
        { atMs: 0, requestsPerSec: 12 },
        { atMs: 6_000, requestsPerSec: 12 },
        { atMs: 6_001, requestsPerSec: 2 },
      ],
    })),
  };
}

function withPoliciesRetry(project: Project, retry: PoliciesRetry): Project {
  if (retry === "none") return project;
  const retried = (e: Edge): Edge =>
    e.id === "auth-fn->policies"
      ? { ...e, retry: { preset: "aws-sdk-standard" } }
      : e;
  const { architecture } = project;
  return {
    ...project,
    architecture: { ...architecture, edges: architecture.edges.map(retried) },
  };
}
