import { describe, expect, it } from "vitest";
import { z } from "zod";
import { distributionSchema } from "../random/distribution";
import { SeededRandom } from "../random/seeded-random";
import { AWS_EDGE_DEFAULTS } from "./aws/edge-defaults";
import { checkComponentContract } from "./check-component-contract";
import {
  rateLimitedServiceDefinition,
  type RateLimitedServiceSpec,
} from "./rate-limited-service";
import { limitValues } from "./testing/limit-values";

const config = z.object({
  ratePerSec: z.number().positive(),
  readTime: distributionSchema,
  writeTime: distributionSchema,
});

// A type whose reads and writes share one bucket but not a service time,
// the other way round from DynamoDB, so the base is shown to allow both.
const SPEC = {
  type: "shared-bucket",
  displayName: "Shared bucket",
  configSchema: config,
  defaultConfig: {
    ratePerSec: 100,
    readTime: { kind: "constant", valueMs: 2 },
    writeTime: { kind: "constant", valueMs: 7 },
  },
  edgeDefaults: AWS_EDGE_DEFAULTS,
  refusal: { kind: "refuse", reason: "slow-down" },
  refusalKind: "throttling",
  limits: { requests: ({ ratePerSec }) => ({ ratePerSec, burst: 1 }) },
  actions: {
    read: { limit: "requests", serviceTime: "readTime" },
    write: { limit: "requests", serviceTime: "writeTime" },
  },
} satisfies RateLimitedServiceSpec<
  z.infer<typeof config>,
  "requests",
  "read" | "write"
>;

const definition = rateLimitedServiceDefinition(SPEC);

const build = () =>
  definition.build<string>(definition.defaultConfig, {
    random: new SeededRandom(1),
  });

describe("rateLimitedServiceDefinition", () => {
  // Fails if the definition lists actions or reasons other than the spec's,
  // gives its reason a kind other than the spec's, or delivers async work.
  it("takes its actions and its one rejection reason, with its kind, from the spec", () => {
    expect(definition.actions).toEqual(["read", "write"]);
    expect(definition.rejectionReasons).toEqual({ "slow-down": "throttling" });
    expect(definition.deliversAsync).toBe(false);
  });

  // Fails if an action takes a token from a bucket other than the one its
  // limit reports, so the limit has room when a request is refused.
  it("passes the component contract, with its limit refusing", () => {
    const report = checkComponentContract(definition);
    expect(report.violations).toEqual([]);
    expect(report.stats.rejected).toBeGreaterThan(0);
  });

  // Fails if each action gets a bucket of its own, or the service time
  // comes from another action's setting.
  it("serves each action for its own time, from the bucket they share", () => {
    const service = build();
    expect(
      service.arrive({ request: "w", action: "write", settings: {}, nowMs: 0 }),
    ).toEqual([{ kind: "started", request: "w", serviceMs: 7 }]);
    expect(
      service.arrive({ request: "r", action: "read", settings: {}, nowMs: 0 }),
    ).toEqual([{ kind: "rejected", request: "r", reason: "slow-down" }]);
    expect(
      service.arrive({ request: "r", action: "read", settings: {}, nowMs: 10 }),
    ).toEqual([{ kind: "started", request: "r", serviceMs: 2 }]);
    expect(limitValues(service, 10)).toMatchObject([
      { name: "requests", whenFull: { reason: "slow-down" }, taken: 2 },
    ]);
  });

  // Fails if the base takes one token whatever the action's cost, or reads
  // the cost from settings other than the arriving request's.
  it("takes each request's cost, worked out from its settings", () => {
    const costed = rateLimitedServiceDefinition({
      ...SPEC,
      limits: { requests: ({ ratePerSec }) => ({ ratePerSec, burst: 4 }) },
      actions: {
        read: {
          limit: "requests",
          serviceTime: "readTime",
          cost: (settings) => Number(settings["units"]),
        },
        write: { limit: "requests", serviceTime: "writeTime" },
      },
    });
    const service = costed.build<string>(costed.defaultConfig, {
      random: new SeededRandom(1),
    });
    const read = (units: number) =>
      service.arrive({
        request: "r",
        action: "read",
        settings: { units },
        nowMs: 0,
      });
    const write = () =>
      service.arrive({ request: "w", action: "write", settings: {}, nowMs: 0 });
    expect(read(2.5)[0]?.kind).toBe("started"); // 1.5 left
    expect(write()[0]?.kind).toBe("started"); // one token: 0.5 left
    expect(read(1)[0]?.kind).toBe("rejected");
    expect(read(0.5)[0]?.kind).toBe("started");
    expect(limitValues(service, 0)).toMatchObject([{ taken: 4 }]);
  });

  // Fails if an action the type doesn't accept is served from another
  // action's bucket instead of failing loudly.
  it("throws for an action the type doesn't accept", () => {
    expect(() =>
      build().arrive({
        request: "x",
        action: "enqueue",
        settings: {},
        nowMs: 0,
      }),
    ).toThrow('No action "enqueue"');
  });
});

// Writes take from the account's bucket, reads from the component's own,
// so both kinds of limit are shown in one type. Writes come first: the
// contract's sharing check fills the account's limits with the first action.
const MIXED = rateLimitedServiceDefinition({
  ...SPEC,
  type: "mixed-limits",
  accountLimits: {
    quotaSchema: z.strictObject({ writesPerSec: z.number().default(1) }),
    limits: {
      writes: ({ writesPerSec }) => ({ ratePerSec: writesPerSec, burst: 1 }),
    },
  },
  actions: {
    write: { limit: "writes", serviceTime: "writeTime" },
    read: { limit: "requests", serviceTime: "readTime" },
  },
});

describe("rateLimitedServiceDefinition with account limits", () => {
  const account = () => {
    const built = MIXED.accountLimits?.build({ quotas: {}, configs: [] });
    if (built === undefined)
      throw new Error("The spec declares account limits");
    return built;
  };
  const member = (state: unknown) =>
    MIXED.build<string>(MIXED.defaultConfig, {
      random: new SeededRandom(1),
      accountState: state,
    });

  // Fails if the definition stops declaring account limits for a spec that
  // has them, or declares them for one that doesn't (DynamoDB, S3, and
  // Verified Permissions would then need an account to build).
  it("declares account limits only when the spec has them", () => {
    expect(MIXED.accountLimits).toBeDefined();
    expect(definition.accountLimits).toBeUndefined();
  });

  // Fails if the contract checks a refusal at the account's limit against
  // the member's own limits, or the members don't share the account's.
  it("passes the component contract, two members sharing the account's limit", () => {
    expect(checkComponentContract(MIXED).violations).toEqual([]);
  });

  // Fails if a member takes an account limit's tokens from a bucket of its
  // own, or reports the account's limit as its own, so the account's
  // refusals would be counted twice.
  it("takes from the account's bucket, which the account reports, and its own, which it reports", () => {
    const shared = account();
    const [first, second] = [member(shared.state), member(shared.state)];
    const arrive = (m: typeof first, action: "read" | "write") =>
      m.arrive({ request: action, action, settings: {}, nowMs: 0 })[0]?.kind;
    expect(arrive(first, "write")).toBe("started");
    expect(arrive(second, "write")).toBe("rejected");
    expect(arrive(second, "read")).toBe("started");
    expect(limitValues(second)).toMatchObject([
      { name: "requests", taken: 1, refused: 0 },
    ]);
    expect(limitValues(shared)).toMatchObject([
      { name: "writes", taken: 1, refused: 1 },
    ]);
  });

  // Fails if a member builds without its account's buckets instead of
  // failing loudly.
  it("won't build a member without its account's shared state", () => {
    expect(() => member(undefined)).toThrow("account's shared state");
  });
});
