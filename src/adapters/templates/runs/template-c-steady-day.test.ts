import { describe } from "vitest";
import { describeFindings } from "../testing/describe-findings";
import { describeRejectionReasons } from "../testing/describe-rejection-reasons";
import { describeSteadyDayC } from "../scenarios/auth-path.suite";
import { TEMPLATE_C_STEADY_DAY } from "../findings/findings-cases";
import { READING_SEED, projectC } from "../testing/scenario-runs";
import { useRun } from "../testing/use-run";

// Template C's steady day, the cache off, on the reading seed only: at 200
// requests a second against the policy store's 200, whether a second
// throttles is down to chance, and the model's known fidelity gaps make the
// other seeds' counts unreliable (MVP design §7).

describe(`Template C, steady day, seed ${String(READING_SEED)}`, () => {
  const run = useRun({
    project: projectC,
    workloadId: "steady-day",
    seed: READING_SEED,
  });
  describeSteadyDayC(run);
  describeFindings(run, TEMPLATE_C_STEADY_DAY);
  describeRejectionReasons(run, { rejectedAs: ["policy-store: throttled"] });
});
