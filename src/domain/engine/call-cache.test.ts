import { describe, expect, it } from "vitest";
import type { RandomSource } from "../random/random-source";
import { CallCache } from "./call-cache";

/** Draws each value in turn, so a test picks every lookup's key. */
function draws(...values: number[]): RandomSource {
  let index = 0;
  return { next: () => values[index++] ?? 0 };
}

/** A cache of 2 keys with a 10 s TTL; a draw below 0.5 picks key 0. */
function cacheOf(random: RandomSource): CallCache {
  return new CallCache({ keyCount: 2, ttlSeconds: 10, random });
}

describe("CallCache", () => {
  // Fails if a lookup hits a key that has never held an entry.
  it("starts empty: the first lookup of each key misses cold", () => {
    const cache = cacheOf(draws(0.1, 0.9));

    expect(cache.lookup(0)).toEqual({ hit: false, key: 0, miss: "cold" });
    expect(cache.lookup(0)).toEqual({ hit: false, key: 1, miss: "cold" });
  });

  // Fails if keys are drawn some other way than uniformly over the count,
  // e.g. a draw of 0.99 picking a key past the last.
  it("picks keys uniformly from the key count", () => {
    const cache = new CallCache({
      keyCount: 4,
      ttlSeconds: 1,
      random: draws(0, 0.25, 0.74, 0.99),
    });

    const keys = [0, 1, 2, 3].map(() => cache.lookup(0).key);

    expect(keys).toEqual([0, 1, 2, 3]);
  });

  // Fails if a success stores no entry, or one that lasts some other time
  // than the TTL from when the call settled.
  it("hits a key whose entry hasn't expired, and misses once it has", () => {
    const cache = cacheOf(draws(0.1, 0.1, 0.1));
    const { key } = cache.lookup(0);
    cache.settled(key, { nowMs: 500, answer: "allowed" });

    expect(cache.lookup(10_499)).toEqual({
      hit: true,
      key: 0,
      answer: "allowed",
    });
    expect(cache.lookup(10_500)).toEqual({
      hit: false,
      key: 0,
      miss: "expired",
    });
  });

  // Fails if an entry doesn't keep the answer its call gave, so a hit on a
  // denied call's entry allows.
  it("answers a hit with the answer its entry stored", () => {
    const cache = cacheOf(draws(0.1, 0.1));
    cache.settled(cache.lookup(0).key, { nowMs: 0, answer: "denied" });

    expect(cache.lookup(1)).toEqual({ hit: true, key: 0, answer: "denied" });
  });

  // Fails if a failed call stores an entry.
  it("stores nothing for a call that failed", () => {
    const cache = cacheOf(draws(0.1, 0.1));
    cache.settled(cache.lookup(0).key, { nowMs: 100, answer: undefined });

    expect(cache.lookup(200)).toEqual({ hit: false, key: 0, miss: "cold" });
  });

  // Fails if a miss isn't marked in flight until its call settles, or if
  // in-flight isn't checked before cold and expired.
  it("misses a key whose call is in flight, until every call for it settles", () => {
    const cache = cacheOf(draws(0.1, 0.1, 0.1, 0.1));
    const first = cache.lookup(0);
    const second = cache.lookup(5);

    expect(first).toEqual({ hit: false, key: 0, miss: "cold" });
    expect(second).toEqual({ hit: false, key: 0, miss: "in-flight" });
    cache.settled(first.key, { nowMs: 10, answer: undefined });
    const third = cache.lookup(20);
    expect(third).toEqual({ hit: false, key: 0, miss: "in-flight" });
    cache.settled(second.key, { nowMs: 30, answer: undefined });
    cache.settled(third.key, { nowMs: 30, answer: undefined });
    expect(cache.lookup(40)).toEqual({ hit: false, key: 0, miss: "cold" });
  });

  // Fails if an expired key whose new call is in flight is reported as
  // expired rather than in flight.
  it("calls a miss in flight before expired", () => {
    const cache = cacheOf(draws(0.1, 0.1, 0.1));
    cache.settled(cache.lookup(0).key, { nowMs: 0, answer: "allowed" });

    expect(cache.lookup(20_000)).toEqual({
      hit: false,
      key: 0,
      miss: "expired",
    });
    expect(cache.lookup(20_001)).toEqual({
      hit: false,
      key: 0,
      miss: "in-flight",
    });
  });
});
