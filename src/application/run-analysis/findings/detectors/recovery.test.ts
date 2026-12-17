import { beforeAll, describe, expect, it } from "vitest";
import { createFindingsCatalog } from "../catalog/create-findings-catalog";
import { authorizerThrottleRun } from "../testing/authorizer-throttle-run";
import type { RunSoFar } from "../../run-so-far";
import { failedRequestsDetector } from "./failed-requests";

describe("recovery under a Lambda authorizer", () => {
  let run: RunSoFar;
  beforeAll(() => {
    run = authorizerThrottleRun("none");
  });

  // Fails if the peak after the failures is put at the cause's component,
  // the API, rather than at policies, whose limit refused (#457).
  it("names the refusing component's limit as the one that peaked after", () => {
    const failed = failedRequestsDetector(createFindingsCatalog())
      .detect(run)
      .find((f) => f.key.reason === "authorizer-failed (policies: throttled)");
    const peaks = (failed?.reasons ?? []).filter(
      (r) => r.kind === "limit-peaked-after",
    );
    expect(peaks).toEqual([
      expect.objectContaining({
        componentId: "policies",
        limitName: "isAuthorizedWithTokenRate",
      }),
    ]);
  });
});
