// @vitest-environment jsdom
import {
  cleanup,
  render as renderPlain,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { UseCasesProvider } from "../app/UseCasesProvider";
import { fakeUseCases } from "../app/testing/fake-use-cases";
import { sampleRecord } from "../../application/testing/sample-record";
import { sampleSnapshot } from "../../application/testing/sample-snapshots";
import type {
  AccountMetrics,
  LimitUse,
} from "../../domain/metrics/metrics-snapshot";
import { RunTotals } from "./RunTotals";

const { project } = sampleRecord;

/** Renders with the use cases that name a component type. */
function render(ui: ReactNode) {
  return renderPlain(
    <UseCasesProvider useCases={fakeUseCases()}>{ui}</UseCasesProvider>,
  );
}

const concurrency = (peak: number): LimitUse => ({
  kind: "concurrency",
  name: "concurrency",
  whenFull: { kind: "refuse", reason: "throttled" },
  limit: 10,
  current: 0,
  peak,
  refused: 0,
});

/** A bucket of 5,000 refilling at 10,000 per second. */
const requestRate = (
  peak: number,
  takenPerSec: number,
  refused = 0,
): LimitUse => ({
  kind: "rate",
  name: "requestRate",
  whenFull: { kind: "refuse", reason: "throttled" },
  limit: 5_000,
  current: 0,
  peak,
  ratePerSec: 10_000,
  takenPerSec,
  refused,
});

/** Each body row of the limits table as its cells' text. */
function limitRows(): string[][] {
  const table = screen.getByRole("table", {
    name: "Limits (run peaks)",
  });
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      [...row.querySelectorAll("th, td")].map((cell) => cell.textContent),
    );
}

describe("RunTotals", () => {
  afterEach(cleanup);

  // Fails if the table shows the latest second's peak or flow instead of
  // the highest, drops a limit, or leaves out what a rate's numbers count.
  it("shows each limit's highest use so far against the limit", () => {
    const snapshots = [
      sampleSnapshot({
        second: 1,
        api: { limits: [requestRate(1_250, 2_076)] },
        fn: { limits: [concurrency(10)] },
      }),
      sampleSnapshot({
        second: 2,
        api: { limits: [requestRate(400, 900)] },
        fn: { limits: [concurrency(3)] },
      }),
    ];
    render(<RunTotals run={{ project, workloadId: "steady", snapshots }} />);
    expect(limitRows()).toEqual([
      [
        "API requestRate, tokens drawn",
        "1,250",
        "5,000",
        "25%",
        "–",
        "2,076 of 10,000 per s",
      ],
      ["Function concurrency", "10", "10", "100%", "Yes", "–"],
    ]);
  });

  // Fails if the table leaves out the limits components share with their
  // account (Lambda's rows vanish), or doesn't call the implicit account
  // "the default account" and a group by its name.
  it("shows an account's shared limits, labelled by account", () => {
    const shared = (peak: number): AccountMetrics => ({
      limits: [
        { ...concurrency(peak), limit: 1_000, type: "lambda", memberIds: [] },
        { ...requestRate(peak, 9), type: "lambda", memberIds: [] },
      ],
    });
    const snapshots = [
      sampleSnapshot({
        second: 1,
        accounts: {
          // The value of the domain's `IMPLICIT_ACCOUNT_ID`, which ui/ may not import.
          "implicit-account": shared(116),
          prod: shared(8),
        },
      }),
    ];
    const grouped = {
      ...project,
      architecture: {
        ...project.architecture,
        accountGroups: [
          { id: "prod", name: "Prod", componentIds: ["fn"], quotas: {} },
        ],
      },
    };
    render(
      <RunTotals run={{ project: grouped, workloadId: "steady", snapshots }} />,
    );
    expect(limitRows().map(([label, peak]) => [label, peak])).toEqual([
      ["Default account · Lambda concurrency", "116"],
      ["Default account · Lambda requestRate, tokens drawn", "116"],
      ["Prod · Lambda concurrency", "8"],
      ["Prod · Lambda requestRate, tokens drawn", "8"],
    ]);
  });

  // Fails if Peak % rounds to nearest (995 of 1,000 would read 100%), or
  // Exhausted reads Peak % rather than each kind's rule: a bucket that
  // refused a request is out, at 99%.
  it("shows 100% only when all of a limit was used, and when it ran out", () => {
    const pool = { ...concurrency(995), limit: 1_000 };
    const snapshots = [
      sampleSnapshot({
        second: 1,
        api: { limits: [requestRate(4_999.5, 0, 1)] },
        fn: { limits: [pool] },
      }),
    ];
    render(<RunTotals run={{ project, workloadId: "steady", snapshots }} />);
    expect(limitRows().map((row) => row.slice(3, 5))).toEqual([
      ["99%", "Yes"],
      ["99%", "–"],
    ]);
  });

  // Fails if a table loses its heading as its name, its info control, or
  // the info control is named for something other than its table.
  it("names each table by its heading, with an info control beside it", () => {
    const snapshots = [
      sampleSnapshot({ second: 1, fn: { limits: [concurrency(3)] } }),
    ];
    render(<RunTotals run={{ project, workloadId: "steady", snapshots }} />);
    const tables = screen.getAllByRole("table");
    const controls = screen.getAllByRole("button");
    expect(
      tables.map((table) => table.getAttribute("aria-labelledby")),
    ).toEqual(
      [
        "Requests (run totals)",
        "Components (run totals)",
        "Limits (run peaks)",
      ].map((name) => screen.getByRole("heading", { name }).id),
    );
    expect(
      controls.map((control) => control.getAttribute("aria-label")),
    ).toEqual(["About Requests", "About Components", "About Limits"]);
  });

  // Fails if a sum that says how the totals reconcile goes missing, or
  // moves behind the info control, out of sight.
  it.each([
    "Started = succeeded + failed + in progress.",
    "Arrivals = succeeded + failed + rejected + unfinished.",
  ])("keeps the sum %s on screen", (sum) => {
    render(
      <RunTotals
        run={{
          project,
          workloadId: "steady",
          snapshots: [sampleSnapshot({ second: 1 })],
        }}
      />,
    );
    expect(screen.getByText(sum).closest("[hidden]")).toBeNull();
  });

  // Fails if the table is drawn, empty, before any snapshot has a limit.
  it("leaves the limits table out until a snapshot reports a limit", () => {
    render(
      <RunTotals
        run={{
          project,
          workloadId: "steady",
          snapshots: [sampleSnapshot({ second: 1 })],
        }}
      />,
    );
    expect(
      screen.queryByRole("table", { name: "Limits (run peaks)" }),
    ).toBeNull();
  });
});
