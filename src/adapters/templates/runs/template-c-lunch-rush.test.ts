import { describe } from "vitest";
import { describeTotalsReconcile } from "../../cli/report-reconciles.suite";
import { describeRunAnalysisReconciles } from "../run-analysis-reconciles.suite";
import { describeSendsMatchRun } from "../workload-sends.suite";
import { describeFindings } from "../testing/describe-findings";
import { describeRejectionReasons } from "../testing/describe-rejection-reasons";
import { describeLunchRushC } from "../scenarios/auth-path.suite";
import { TEMPLATE_C_LUNCH_RUSH } from "../findings/findings-cases";
import { READING_SEED, SEEDS, projectC } from "../testing/scenario-runs";
import { useRun } from "../testing/use-run";

// Template C's lunch rush, as shipped: the authorizer's cache off, so every
// request asks Verified Permissions.

describe.each(SEEDS)("Template C, lunch rush, seed %i", (seed) => {
  const run = useRun({ project: projectC, workloadId: "lunch-rush", seed });
  describeLunchRushC(run);
  if (seed !== READING_SEED) return;
  describeFindings(run, TEMPLATE_C_LUNCH_RUSH);
  describeRejectionReasons(run, { rejectedAs: ["policy-store: throttled"] });
  describeTotalsReconcile(run);
  describeRunAnalysisReconciles(run);
  describeSendsMatchRun(run);
});
