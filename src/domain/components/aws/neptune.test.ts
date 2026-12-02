import { describe, expect, it } from "vitest";
import { SeededRandom } from "../../random/seeded-random";
import { checkComponentContract } from "../check-component-contract";
import type { RequestSettings } from "../component-behavior";
import { limitValues } from "../testing/limit-values";
import { neptuneDefinition } from "./neptune";

const LINE = 8_192;

const build = (queryThreads: number) =>
  neptuneDefinition.build<string>(
    { queryThreads },
    { random: new SeededRandom(1) },
  );

/** A read's settings, parsed as the registry parses them. */
function readSettings(settings: RequestSettings = {}): RequestSettings {
  const schema = neptuneDefinition.requestSettings?.read;
  if (schema === undefined) throw new Error("No settings for read");
  return schema.parse(settings);
}

const constantMs = (valueMs: number) => ({
  queryTime: { kind: "constant", valueMs },
});

describe("neptuneDefinition", () => {
  // Fails if build or the defaults make Neptune reject with a reason missing
  // from its rejectionReasons.
  it("passes the component contract", () => {
    expect(checkComponentContract(neptuneDefinition).violations).toEqual([]);
  });

  // Fails if the line stops being a queue, so the 1-thread run never reports
  // a queued request (stats.queued is 0).
  it("passes the component contract while its threads are full", () => {
    const report = checkComponentContract(neptuneDefinition, {
      config: { queryThreads: 1 },
    });
    expect(report.violations).toEqual([]);
    expect(report.stats.queued).toBeGreaterThan(0);
  });

  // Fails if the threads, the line's size, or the refusal's reason change.
  it("serves queryThreads at once, queues 8,192, and refuses the next as throttled", () => {
    const db = build(2);
    const kinds: string[] = [];
    for (let i = 0; i < 2 + LINE + 1; i++) {
      const [effect] = db.arrive({
        request: `q${String(i)}`,
        action: i % 2 === 0 ? "read" : "write",
        settings: readSettings(constantMs(5)),
        nowMs: 0,
      });
      kinds.push(effect?.kind ?? "none");
    }
    expect(kinds.slice(0, 2)).toEqual(["started", "started"]);
    expect(kinds.slice(2, 2 + LINE).every((k) => k === "queued")).toBe(true);
    expect(kinds[2 + LINE]).toBe("rejected");
    expect([db.inProgress, db.queueDepth]).toEqual([2, LINE]);
    expect(limitValues(db)).toEqual([
      {
        kind: "concurrency",
        name: "queryThreads",
        whenFull: { kind: "wait", holds: undefined },
        limit: 2,
        inUse: 2,
        // A full line refuses with throttled, but that isn't this limit's refusal.
        refused: 0,
      },
    ]);
    expect(
      db.arrive({
        request: "late",
        action: "read",
        settings: readSettings(),
        nowMs: 0,
      }),
    ).toEqual([{ kind: "rejected", request: "late", reason: "throttled" }]);
  });

  // Fails if the line isn't first in, first out, or a waiting query loses
  // the time its own step gave it.
  it("starts waiting queries in order, each for its own step's time", () => {
    const db = build(1);
    const send = (request: string, valueMs: number) =>
      db.arrive({
        request,
        action: "read",
        settings: readSettings(constantMs(valueMs)),
        nowMs: 0,
      });
    expect(send("a", 5)).toEqual([
      { kind: "started", request: "a", serviceMs: 5 },
    ]);
    send("b", 30);
    send("c", 70);
    expect(db.finish({ request: "a", nowMs: 5 })).toEqual([
      { kind: "started", request: "b", serviceMs: 30 },
    ]);
    expect(db.finish({ request: "b", nowMs: 35 })).toEqual([
      { kind: "started", request: "c", serviceMs: 70 },
    ]);
    expect(db.finish({ request: "c", nowMs: 105 })).toEqual([]);
    expect(db.inProgress).toBe(0);
  });

  // Fails if the step's queryTime is ignored, or the default changes from a
  // median of 10 ms and a p99 of 50 ms.
  it("uses the step's query time, and the default for a step that sets none", () => {
    expect(readSettings()).toEqual({
      queryTime: { kind: "lognormal", medianMs: 10, p99Ms: 50 },
    });
    const db = build(4);
    const [effect] = db.arrive({
      request: "a",
      action: "write",
      settings: readSettings(constantMs(42)),
      nowMs: 0,
    });
    expect(effect).toEqual({ kind: "started", request: "a", serviceMs: 42 });
    const [dflt] = db.arrive({
      request: "b",
      action: "read",
      settings: readSettings(),
      nowMs: 0,
    });
    expect(dflt?.kind).toBe("started");
    expect(dflt?.kind === "started" && dflt.serviceMs).toBeGreaterThan(0);
  });

  // Fails if throttled's error kind changes from throttling.
  it("classes a throttled refusal as a throttling error", () => {
    expect(neptuneDefinition.rejectionReasons).toEqual({
      throttled: "throttling",
    });
  });
});
