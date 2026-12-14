import { describe, expect, it } from "vitest";
import type { LimitUse } from "../../domain/metrics/metrics-snapshot";
import { IMPLICIT_ACCOUNT_ID } from "../../domain/model/project";
import { sampleRecord } from "../testing/sample-record";
import { sampleSnapshot } from "../testing/sample-snapshots";
import { limitPeaks } from "./limit-peaks";

const { project } = sampleRecord;

const concurrency = (peak: number): LimitUse => ({
  kind: "concurrency",
  name: "concurrency",
  whenFull: { kind: "refuse", reason: "throttled" },
  limit: 10,
  current: 0,
  peak,
  refused: 0,
});

/** A bucket of 100 refilling at 50 per second. */
const requestRate = (
  peak: number,
  takenPerSec: number,
  refused = 0,
): LimitUse => ({
  kind: "rate",
  name: "requestRate",
  whenFull: { kind: "refuse", reason: "throttled" },
  limit: 100,
  current: 0,
  peak,
  ratePerSec: 50,
  takenPerSec,
  refused,
});

// Every peak comes first: fn holds 4 of 10, then 2. api's bucket is drawn
// down by 90 while taking 70 per second, then by 30 while taking 40.
const snapshots = [
  sampleSnapshot({
    second: 1,
    api: { limits: [requestRate(90, 70)] },
    fn: { limits: [concurrency(4)] },
  }),
  sampleSnapshot({
    second: 2,
    api: { limits: [requestRate(30, 40)] },
    fn: { limits: [concurrency(2)] },
  }),
];

describe("limitPeaks", () => {
  // Fails if the peak or the busiest flow is the latest second's rather than
  // the highest, if the rows leave architecture order, or if a row drops
  // what the limit does when it's full.
  it("gives each limit its highest peak so far, in architecture order", () => {
    expect(limitPeaks({ project, workloadId: "steady", snapshots })).toEqual([
      {
        id: "api requestRate",
        owner: { kind: "component", componentId: "api" },
        ownerLabel: "API",
        name: "requestRate",
        kind: "rate",
        whenFull: { kind: "refuse", reason: "throttled" },
        limit: 100,
        peak: 90,
        peakShare: 0.9,
        exhausted: false,
        flow: { ratePerSec: 50, busiestTakenPerSec: 70 },
      },
      {
        id: "fn concurrency",
        owner: { kind: "component", componentId: "fn" },
        ownerLabel: "Function",
        name: "concurrency",
        kind: "concurrency",
        whenFull: { kind: "refuse", reason: "throttled" },
        limit: 10,
        peak: 4,
        peakShare: 0.4,
        exhausted: false,
        flow: undefined,
      },
    ]);
  });

  // Fails if `exhausted` reads the bucket's level, or `peakShare` = 1,
  // rather than whether it refused a request in any second (#314): it
  // refused a large one with 60 tokens left, then was drawn to half a token
  // left without refusing any.
  it("marks a bucket exhausted if it refused a request in any second", () => {
    const peaksOf = (...uses: LimitUse[]) =>
      limitPeaks({
        project,
        workloadId: "steady",
        snapshots: uses.map((use, index) =>
          sampleSnapshot({ second: index + 1, api: { limits: [use] } }),
        ),
      })[0];
    const lowest = requestRate(99.5, 0);
    expect(peaksOf(lowest)).toMatchObject({ exhausted: false });
    expect(peaksOf(requestRate(40, 0, 1), lowest)).toMatchObject({
      peakShare: 0.995,
      exhausted: true,
    });
  });

  // Fails if a limit of 0 divides by zero instead of leaving the share out.
  it("leaves out the share of a limit of 0", () => {
    const zero = { ...concurrency(0), limit: 0 };
    const [row] = limitPeaks({
      project,
      workloadId: "steady",
      snapshots: [sampleSnapshot({ second: 1, fn: { limits: [zero] } })],
    });
    expect(row).toMatchObject({ peak: 0, peakShare: undefined });
  });

  // Fails if an account's limits are left out, are labelled with anything
  // but "the default account" for the implicit one or the group's name
  // otherwise, or take another account's or type's peak.
  it("lists an account's shared limits after the components', labelled by account", () => {
    const account = (accountId: string, peak: number) => ({
      [accountId]: {
        limits: [{ ...concurrency(peak), type: "lambda", memberIds: ["fn"] }],
      },
    });
    const grouped = {
      ...project,
      architecture: {
        ...project.architecture,
        accountGroups: [
          { id: "prod", name: "Prod", componentIds: ["fn"], quotas: {} },
        ],
      },
    };
    const run = {
      project: grouped,
      workloadId: "steady",
      snapshots: [3, 7, 5].map((peak, index) =>
        sampleSnapshot({
          second: index + 1,
          accounts: {
            ...account(IMPLICIT_ACCOUNT_ID, peak),
            ...account("prod", peak + 1),
          },
        }),
      ),
    };
    const peaks = limitPeaks(run).map((p) => [p.id, p.ownerLabel, p.peak]);
    expect(peaks).toEqual([
      [`${IMPLICIT_ACCOUNT_ID} lambda concurrency`, "the default account", 7],
      ["prod lambda concurrency", "Prod", 8],
    ]);
    expect(limitPeaks(run)[0]?.owner).toEqual({
      kind: "account",
      accountId: IMPLICIT_ACCOUNT_ID,
      type: "lambda",
    });
  });

  // Fails if it reads limits from a snapshot that isn't there.
  it("is empty before the first snapshot", () => {
    expect(
      limitPeaks({ project, workloadId: "steady", snapshots: [] }),
    ).toEqual([]);
  });
});
