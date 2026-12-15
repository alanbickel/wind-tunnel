import { describe, expect, it } from "vitest";
import { SeededRandom } from "../random/seeded-random";
import { apiGatewayDefinition } from "./aws/api-gateway";
import { cognitoDefinition } from "./aws/cognito";
import { lambdaDefinition } from "./aws/lambda";
import { ComponentRegistryMap } from "./component-registry-map";
import {
  itemStoreDefinition,
  messageQueueDefinition,
  workerPoolDefinition,
} from "./testing/fake-definitions";

const registry = () =>
  new ComponentRegistryMap()
    .register(workerPoolDefinition)
    .register(messageQueueDefinition);

describe("ComponentRegistryMap", () => {
  // Fails if register stops copying the definition's rejectionReasons.
  it("looks up registered types and lists them in order", () => {
    const r = registry();
    expect(r.get("test-worker-pool")?.displayName).toBe("Test worker pool");
    expect(r.get("test-worker-pool")?.rejectionReasons).toEqual({
      "queue-full": "throttling",
      "account-full": "throttling",
    });
    expect(r.get("nope")).toBeUndefined();
    expect(r.list().map((t) => t.type)).toEqual([
      "test-worker-pool",
      "test-message-queue",
    ]);
  });

  it("refuses to register a type twice", () => {
    expect(() => registry().register(workerPoolDefinition)).toThrow(
      /already registered/,
    );
  });

  it("checks configs with the definition's schema, with paths", () => {
    const type = registry().get("test-worker-pool");
    expect(type?.checkConfig(workerPoolDefinition.defaultConfig)).toEqual([]);
    const issues = type?.checkConfig({ workers: 0, serviceTime: {} });
    expect(issues?.map((i) => i.path)).toEqual([
      ["workers"],
      ["serviceTime", "kind"],
    ]);
  });

  it("builds a working behavior from an untyped config", () => {
    const type = registry().get("test-worker-pool");
    const behavior = type?.build<string>(
      { workers: 1, serviceTime: { kind: "constant", valueMs: 5 } },
      {
        random: new SeededRandom(1),
        accountState: type.buildAccountState({}, [])?.state,
      },
    );
    expect(
      behavior?.arrive({
        request: "a",
        action: "invoke",
        settings: {},
        nowMs: 0,
      }),
    ).toEqual([{ kind: "started", request: "a", serviceMs: 5 }]);
    expect(
      behavior?.arrive({
        request: "b",
        action: "invoke",
        settings: {},
        nowMs: 0,
      }),
    ).toEqual([{ kind: "queued", request: "b" }]);
  });

  it("throws when asked to build from an invalid config", () => {
    const type = registry().get("test-worker-pool");
    expect(() =>
      type?.build({ workers: 0 }, { random: new SeededRandom(1) }),
    ).toThrow();
  });

  describe("request settings", () => {
    const store = () =>
      new ComponentRegistryMap()
        .register(itemStoreDefinition)
        .get("test-item-store");

    // Fails if parseSettings stops parsing with the action's schema, so the defaults aren't filled in.
    it("fills in the defaults a step doesn't set", () => {
      expect(store()?.parseSettings("read", { itemSizeKb: 40 })).toEqual({
        itemSizeKb: 40,
        msPerKb: 1,
        consistency: "eventual",
      });
      expect(store()?.parseSettings("read", undefined)).toEqual({
        itemSizeKb: 4,
        msPerKb: 1,
        consistency: "eventual",
      });
    });

    // Fails if an action with no schema accepts any settings, or parses to anything but {}.
    it("gives an action that takes none {}, and takes no keys for it", () => {
      expect(store()?.parseSettings("write", undefined)).toEqual({});
      expect(store()?.checkSettings("write", {})).toEqual([]);
      expect(store()?.checkSettings("write", { itemSizeKb: 4 })).toEqual([
        { path: [], message: expect.stringContaining("itemSizeKb") as string },
      ]);
      expect(() =>
        store()?.parseSettings("write", { itemSizeKb: 4 }),
      ).toThrow();
    });

    // Fails if checkSettings stops reporting each problem with its path into the settings.
    it("checks settings with the action's schema, with paths relative to them", () => {
      expect(store()?.checkSettings("read", undefined)).toEqual([]);
      const issues = store()?.checkSettings("read", {
        itemSizeKb: 0,
        colour: "red",
      });
      expect(issues?.map((i) => i.path)).toEqual([["itemSizeKb"], []]);
    });
  });

  describe("account quotas", () => {
    // Fails if declaresAccountLimits is true for a type with no
    // accountLimits, or parseQuotas stops filling in the schema's defaults.
    it("fills in the defaults an account group doesn't set, for a type that declares them", () => {
      const pool = registry().get("test-worker-pool");
      expect(pool?.declaresAccountLimits).toBe(true);
      expect(pool?.parseQuotas({ accountWorkers: 7 })).toEqual({
        accountWorkers: 7,
        accountRatePerSec: 50,
      });
      expect(registry().get("test-message-queue")?.declaresAccountLimits).toBe(
        false,
      );
    });

    // Fails if checkQuotas stops reporting each problem with its path into the quotas.
    it("checks quotas with the type's schema, with paths relative to them", () => {
      const pool = registry().get("test-worker-pool");
      expect(pool?.checkQuotas({})).toEqual([]);
      const issues = pool?.checkQuotas({ accountWorkers: -1, colour: "red" });
      expect(issues?.map((i) => i.path)).toEqual([["accountWorkers"], []]);
    });

    // Fails if a type with no accountLimits accepts quotas, or parses to anything but {}.
    it("gives a type that declares none {}, and takes no keys for it", () => {
      const queue = registry().get("test-message-queue");
      expect(queue?.parseQuotas({})).toEqual({});
      expect(queue?.checkQuotas({ accountWorkers: 1 })).toHaveLength(1);
    });
  });

  describe("cache settings", () => {
    // Fails if declaresCaches is true for a type with no caches, or
    // parseCacheSettings stops filling in the type's TTL and the hit ratio's 0.
    it("fills in the defaults a guarded call doesn't set, for a type that declares caches", () => {
      const pool = registry().get("test-worker-pool");
      expect(pool?.declaresCaches).toBe(true);
      expect(pool?.parseCacheSettings({})).toEqual({
        ttlSeconds: 300,
        hitRatio: 0,
      });
      expect(pool?.parseCacheSettings({ hitRatio: 0.9 })).toEqual({
        ttlSeconds: 300,
        hitRatio: 0.9,
      });
      expect(registry().get("test-message-queue")?.declaresCaches).toBe(false);
    });

    // Fails if checkCacheSettings stops reporting each problem with its path
    // into the settings, or lets a hit ratio of 1 through.
    it("checks cache settings, with paths relative to them", () => {
      const pool = registry().get("test-worker-pool");
      expect(pool?.checkCacheSettings({ ttlSeconds: 0, hitRatio: 0 })).toEqual(
        [],
      );
      const settings = { ttlSeconds: 3601, hitRatio: 1, size: 2 };
      const issues = pool?.checkCacheSettings(settings);
      expect(issues?.map((i) => i.path)).toEqual([
        ["ttlSeconds"],
        ["hitRatio"],
        [],
      ]);
    });

    // Fails if a type with no caches accepts cache settings, or parses them.
    it("gives a type that declares none only {}, and parses nothing for it", () => {
      const queue = registry().get("test-message-queue");
      expect(queue?.checkCacheSettings({})).toEqual([]);
      expect(queue?.checkCacheSettings({ hitRatio: 0.5 })).toHaveLength(1);
      expect(() => queue?.parseCacheSettings({})).toThrow(/no caches/);
    });
  });

  describe("AWS authorizers and API Gateway's caches", () => {
    const aws = () =>
      new ComponentRegistryMap()
        .register(lambdaDefinition)
        .register(cognitoDefinition)
        .register(apiGatewayDefinition);

    // Fails if register stops passing a type's authorizer declaration
    // through, or Lambda's or Cognito's declaration differs from ADR-0029
    // decision 1.3, or check-token becomes one of Cognito's actions (1.4).
    it("gives Lambda's and Cognito's authorizer declarations, and none for API Gateway", () => {
      const r = aws();
      expect(r.get("lambda")?.authorizer).toEqual({
        action: "invoke",
        checkedByCaller: false,
      });
      expect(r.get("cognito")?.authorizer).toEqual({
        action: "check-token",
        checkedByCaller: true,
      });
      expect(r.get("cognito")?.actions).toEqual(["sign-in", "refresh"]);
      expect(r.get("api-gateway")?.authorizer).toBeUndefined();
    });

    // Fails if API Gateway stops declaring caches, its TTL's default isn't
    // AWS's 300 s, or it accepts a TTL over AWS's 3,600 s.
    it("gives API Gateway caches with a 300 s TTL by default, up to 3,600 s", () => {
      const api = aws().get("api-gateway");
      expect(api?.declaresCaches).toBe(true);
      expect(api?.parseCacheSettings({})).toEqual({
        ttlSeconds: 300,
        hitRatio: 0,
      });
      expect(api?.checkCacheSettings({ ttlSeconds: 3600 })).toEqual([]);
      expect(api?.checkCacheSettings({ ttlSeconds: 3601 })).toHaveLength(1);
    });
  });
});
