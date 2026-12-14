import { z } from "zod";
import type { StepCache } from "../model/project";

/**
 * What a type that holds caches declares for the calls they guard
 * (ADR-0028 decision 1.2): the TTL's bounds and default, which are the
 * type's, as AWS's are. A TTL of 0 disables the cache.
 */
export interface CacheDeclaration {
  readonly ttlSeconds: z.ZodDefault<z.ZodNumber>;
}

/** A guarded call's cache settings, as a step stores them: its cache without the owner. */
export type StepCacheSettings = Omit<StepCache, "ownerId">;

/** A guarded call's cache settings with the defaults filled in. */
export interface CacheSettings {
  readonly ttlSeconds: number;
  /** The share of lookups expected to hit in steady state, from 0 to below 1. */
  readonly hitRatio: number;
}

/**
 * The hit ratio the engine supplies for every type: 0 by default, since a
 * hit ratio has no AWS default (ADR-0028 decision 3.2).
 */
const hitRatioSchema = z.number().min(0).lt(1).default(0);

/** The full schema of a guarded call's cache settings, for a type that declares `caches`. */
export function cacheSettingsSchema(
  caches: CacheDeclaration,
): z.ZodType<CacheSettings> {
  return z.strictObject({
    ttlSeconds: caches.ttlSeconds,
    hitRatio: hitRatioSchema,
  });
}
