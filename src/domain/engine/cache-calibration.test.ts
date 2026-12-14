import { describe, expect, it } from "vitest";
import { keyCount } from "./cache-calibration";

describe("keyCount", () => {
  // Fails if the formula changes from ADR-0028 decision 2.2's
  // λ × TTL × (1 − ratio) / ratio: 10 × 300 × 0.1 / 0.9 = 333.3.
  it("gives ADR-0028's 333 keys for 10/s, 300 s, and 0.9", () => {
    expect(keyCount({ ratePerSec: 10, ttlSeconds: 300, hitRatio: 0.9 })).toBe(
      333,
    );
  });

  // Fails if the count is truncated rather than rounded: 16.7 is 17.
  it("rounds ADR-0028's 16.7 keys at 0.5/s to 17", () => {
    expect(keyCount({ ratePerSec: 0.5, ttlSeconds: 300, hitRatio: 0.9 })).toBe(
      17,
    );
  });

  // Fails if a rate too low for the ratio gives 0 keys, which no lookup
  // could draw from.
  it("is at least 1", () => {
    expect(keyCount({ ratePerSec: 0, ttlSeconds: 300, hitRatio: 0.5 })).toBe(1);
  });
});
