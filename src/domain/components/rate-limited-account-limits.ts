import type { z } from "zod";
import type { RateLimit } from "../behaviors/rate-limit";
import { TokenBucket, type TokenBucketInput } from "../behaviors/token-bucket";
import type { AccountQuotas } from "../model/project";
import type { RefuseWhenFull } from "./component-behavior";
import type { AccountLimits, AccountState } from "./component-definition";
import { rateGauge } from "./limit-gauges";

/** An account limit's bucket size from the account's quotas, parsed. */
export type BucketOfQuotas<Quotas> = (quotas: Quotas) => TokenBucketInput;

/**
 * The limits of a rate-limited type that belong to its account and Region,
 * shared by the type's components in one account (ADR-0027 decision 2).
 * Nothing in them can be reserved by one component.
 */
export interface RateLimitedAccountLimitsSpec<
  Quotas extends AccountQuotas,
  AccountLimit extends string,
> {
  /**
   * The account's quotas for the type, as `AccountLimits.quotaSchema`: a
   * strict Zod object whose every field has a `.default()`.
   */
  readonly quotaSchema: z.ZodType<Quotas>;
  /** Each account limit's bucket, by the name it reports, in the order reported. */
  readonly limits: Readonly<Record<AccountLimit, BucketOfQuotas<Quotas>>>;
}

/** What an account's components of a rate-limited type share: one bucket per account limit. */
export interface RateLimitedAccountBuckets {
  /** Tells these buckets from other types' shared state, which is opaque to the engine. */
  readonly kind: "rate-limited-account-buckets";
  /** Each account limit's bucket, by its name. */
  readonly buckets: Readonly<Record<string, RateLimit>>;
}

/** True if the opaque state a component was built with is a rate-limited type's account buckets. */
export function isRateLimitedAccountBuckets(
  state: unknown,
): state is RateLimitedAccountBuckets {
  return (
    typeof state === "object" &&
    state !== null &&
    "kind" in state &&
    state.kind === "rate-limited-account-buckets"
  );
}

/** What `rateLimitedAccountLimits` turns into a definition's `accountLimits`. */
export interface RateLimitedAccountLimitsInput<
  Quotas extends AccountQuotas,
  AccountLimit extends string,
> {
  readonly spec: RateLimitedAccountLimitsSpec<Quotas, AccountLimit>;
  /** How every account limit refuses once empty: the type's rejection reason. */
  readonly refusal: RefuseWhenFull;
}

/**
 * A definition's `accountLimits` from its spec: each run, one fresh bucket
 * per account limit, reported by the account (not its members) so a refusal
 * is counted once.
 */
export function rateLimitedAccountLimits<
  Config,
  Quotas extends AccountQuotas,
  AccountLimit extends string,
>({
  spec,
  refusal,
}: RateLimitedAccountLimitsInput<Quotas, AccountLimit>): AccountLimits<Config> {
  return {
    quotaSchema: spec.quotaSchema,
    build: ({ quotas }) =>
      buildAccountBuckets({
        spec,
        refusal,
        quotas: spec.quotaSchema.parse(quotas),
      }),
  };
}

interface BuildAccountBucketsInput<
  Quotas extends AccountQuotas,
  AccountLimit extends string,
> extends RateLimitedAccountLimitsInput<Quotas, AccountLimit> {
  readonly quotas: Quotas;
}

/** The buckets, and a rate gauge for each, named as the spec names them. */
function buildAccountBuckets<
  Quotas extends AccountQuotas,
  AccountLimit extends string,
>({
  spec,
  refusal,
  quotas,
}: BuildAccountBucketsInput<Quotas, AccountLimit>): AccountState {
  const entries = Object.entries<BucketOfQuotas<Quotas>>(spec.limits).map(
    ([name, bucketOf]): [string, RateLimit] => [
      name,
      new TokenBucket(bucketOf(quotas)),
    ],
  );
  const state: RateLimitedAccountBuckets = {
    kind: "rate-limited-account-buckets",
    buckets: Object.fromEntries(entries),
  };
  const limits = entries.map(([name, source]) =>
    rateGauge({ name, whenFull: refusal, source }),
  );
  return { state, limits };
}
