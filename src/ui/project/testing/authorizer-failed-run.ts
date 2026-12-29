import { sampleRecord } from "../../../application/testing/sample-record";
import { sampleSnapshot } from "../../../application/testing/sample-snapshots";
import type { Project, Step } from "../../../domain/model/project";

/**
 * The sample project with an authorizer step on the function, which reads
 * the table, ahead of the handler's call to the function, and a cache on
 * that step: the API's authorizer fails when the table throttles it.
 */
export function withAuthorizer(): Project {
  const project = sampleRecord.project;
  const authorizer: Step = {
    id: "auth",
    componentId: "fn",
    action: "invoke",
    role: "authorizer",
    cache: { ownerId: "api", ttlSeconds: 60 },
    calls: [{ id: "auth-read", componentId: "table", action: "read" }],
  };
  const handler: Step = { id: "handler", componentId: "fn", action: "invoke" };
  return {
    ...project,
    workflows: project.workflows.map((w) => ({
      ...w,
      root: { ...w.root, calls: [authorizer, handler] },
    })),
  };
}

/** A second in which the API fails a read because its authorizer was refused by the table. */
export function authorizerFailedSecond(second: number) {
  return sampleSnapshot({
    second,
    read: {
      started: 1,
      failed: 1,
      failures: { "api: authorizer-failed (table: throttled)": 1 },
    },
    table: { arrivals: 1, rejected: 1 },
  });
}
