import type { RandomSource } from "../random/random-source";

/** Why a lookup missed, checked in this order, so each miss has one cause. */
export type MissCause = "in-flight" | "cold" | "expired";

/** A lookup whose key held an unexpired entry: the call is answered at once. */
export interface CacheHit {
  readonly hit: true;
  readonly key: number;
}

/** A lookup that missed, and why: the call is made. */
export interface CacheMiss {
  readonly hit: false;
  readonly key: number;
  readonly miss: MissCause;
}

export type CacheLookup = CacheHit | CacheMiss;

export interface CallCacheDependencies {
  /** How many keys lookups are drawn from (`keyCount`), at least 1. */
  readonly keyCount: number;
  readonly ttlSeconds: number;
  /** Picks each lookup's key: the stream `cache:<step id>`. */
  readonly random: RandomSource;
}

/**
 * The TTL cache that guards one call (ADR-0028 decision 2.3). Each lookup
 * picks a key uniformly; it hits if the key holds an unexpired entry. An
 * entry is stored only when a missed call succeeds, and nothing coalesces
 * concurrent misses for one key. It reads no clock: the engine passes the
 * time (ADR-0006). It starts empty.
 */
export class CallCache {
  private readonly keyCount: number;
  private readonly ttlMs: number;
  private readonly random: RandomSource;
  /** When each key's entry expires, for keys that have held one. */
  private readonly expiresAtMs = new Map<number, number>();
  /** How many calls made on a miss for each key haven't settled yet. */
  private readonly inFlight = new Map<number, number>();

  constructor(dependencies: CallCacheDependencies) {
    this.keyCount = dependencies.keyCount;
    this.ttlMs = dependencies.ttlSeconds * 1000;
    this.random = dependencies.random;
  }

  /** Picks a key and looks it up at `nowMs`; a miss's call is now in flight. */
  lookup(nowMs: number): CacheLookup {
    const key = Math.floor(this.random.next() * this.keyCount);
    const expiresAtMs = this.expiresAtMs.get(key);
    if (expiresAtMs !== undefined && nowMs < expiresAtMs) {
      return { hit: true, key };
    }
    const miss = this.missCause(key, expiresAtMs);
    this.inFlight.set(key, (this.inFlight.get(key) ?? 0) + 1);
    return { hit: false, key, miss };
  }

  /**
   * A call made on a miss for `key` has its final outcome, after any
   * retries. A success stores an entry that expires a TTL from `nowMs`.
   */
  settled(key: number, outcome: SettledOutcome): void {
    const left = (this.inFlight.get(key) ?? 0) - 1;
    if (left > 0) this.inFlight.set(key, left);
    else this.inFlight.delete(key);
    if (!outcome.succeeded) return;
    this.expiresAtMs.set(key, outcome.nowMs + this.ttlMs);
  }

  private missCause(key: number, expiresAtMs: number | undefined): MissCause {
    if (this.inFlight.has(key)) return "in-flight";
    return expiresAtMs === undefined ? "cold" : "expired";
  }
}

/** How a call made on a miss ended, and when. */
export interface SettledOutcome {
  readonly nowMs: number;
  readonly succeeded: boolean;
}
