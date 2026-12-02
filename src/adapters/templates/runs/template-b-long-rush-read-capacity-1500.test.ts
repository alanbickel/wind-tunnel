import { describe } from "vitest";
import { READ_CAPACITY_1500 } from "../findings/findings-cases";
import { describeFindings } from "../testing/describe-findings";
import { describeRejectionReasons } from "../testing/describe-rejection-reasons";
import {
  withReadUnitsPerSec,
  withStrongReads,
} from "../testing/rejection-runs";
import { READING_SEED, projectB } from "../testing/scenario-runs";
import { useRun } from "../testing/use-run";

// findings.md §1.7: Template B's long rush with orders-read's read capacity
// cut to 1,500 units a second, and its reads strongly consistent, a unit
// each, so the read bucket drains and throttles. It's the only run whose
// rejections come from a token bucket, and many of them are retried, as the
// AWS SDK would: while reads wait to retry, fn-api's concurrency runs out.

describe("Template B, long rush, read capacity 1,500", () => {
  const run = useRun({
    project: withStrongReads(withReadUnitsPerSec(projectB, 1500)),
    workloadId: "long-rush",
    seed: READING_SEED,
  });
  describeFindings(run, READ_CAPACITY_1500);
  describeRejectionReasons(run, {
    // fn-writer shares fn-api's account, so it's throttled once fn-api's
    // reads fill the account's pool (#379).
    rejectedAs: [
      "orders-read: throttled",
      "fn-api: throttled",
      "fn-writer: throttled",
    ],
    sharedPoolRejecters: ["fn-api", "fn-writer"],
  });
});
