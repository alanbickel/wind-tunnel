import { describe } from "vitest";
import { describeTotalsReconcile } from "../../cli/report-reconciles.suite";
import { describeRunAnalysisReconciles } from "../run-analysis-reconciles.suite";
import { describeFindings } from "../testing/describe-findings";
import { describeRejectionReasons } from "../testing/describe-rejection-reasons";
import { describeLunchRushCCached } from "../scenarios/auth-path.suite";
import { TEMPLATE_C_LUNCH_RUSH_CACHE_ON } from "../findings/findings-cases";
import { withAuthorizerCacheTtl } from "../testing/rejection-runs";
import { READING_SEED, SEEDS, projectC } from "../testing/scenario-runs";
import { useRun } from "../testing/use-run";

// Template C's lunch rush with the authorizer's cache on, at the 120 s TTL
// of the authorizer Verified Permissions sets up: the template's fix.

const cached = withAuthorizerCacheTtl(projectC, 120);

describe.each(SEEDS)("Template C, lunch rush, cache on, seed %i", (seed) => {
  const run = useRun({ project: cached, workloadId: "lunch-rush", seed });
  describeLunchRushCCached(run);
  if (seed !== READING_SEED) return;
  describeFindings(run, TEMPLATE_C_LUNCH_RUSH_CACHE_ON);
  describeRejectionReasons(run, { rejectedAs: [] });
  describeTotalsReconcile(run);
  describeRunAnalysisReconciles(run);
});
