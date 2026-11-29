import { z } from "zod";
import { CountingSemaphore } from "../../behaviors/counting-semaphore";
import { SampledServiceTime } from "../../behaviors/sampled-service-time";
import { distributionSchema } from "../../random/distribution";
import type { ComponentBehavior } from "../component-behavior";
import type {
  BuildContext,
  ComponentDefinition,
} from "../component-definition";
import { AWS_EDGE_DEFAULTS } from "./edge-defaults";
import { NeptuneBehavior, THROTTLED } from "./neptune-behavior";

const neptuneConfig = z.object({
  /**
   * Queries the instance runs at once: 2 per vCPU of its instance class
   * (NEP-1). Other queries wait in the line.
   */
  queryThreads: z.number().int().min(1),
});
export type NeptuneConfig = z.infer<typeof neptuneConfig>;

/** Queries that can wait for a thread, whatever the instance size. Fixed by AWS. */
const QUERY_LINE_CAPACITY = 8_192;

/**
 * A query's time: the step's, since it depends on the query and the graph,
 * not the instance (NEP-3, ADR-0024). A short lookup, by default.
 */
const querySettings = z.strictObject({
  queryTime: distributionSchema.default({
    kind: "lognormal",
    medianMs: 10,
    p99Ms: 50,
  }),
});

/**
 * Amazon Neptune: one provisioned instance. A query takes a query thread for
 * its step's time; past the threads, queries wait first in, first out in a
 * line of 8,192, and past the line they're refused (`ThrottlingException`).
 *
 * Simplifications: one thread per query (NEP-2), no query timeout (NEP-4),
 * no connection limit (NEP-6), and a cluster is separate components (NEP-5).
 * See docs/design/fidelity/neptune/neptune-fidelity.md.
 */
export const neptuneDefinition: ComponentDefinition<NeptuneConfig> = {
  type: "neptune",
  displayName: "Neptune",
  configSchema: neptuneConfig,
  // A large instance: 2 vCPUs, 2 threads each (NEP-1).
  defaultConfig: { queryThreads: 4 },
  edgeDefaults: AWS_EDGE_DEFAULTS,
  actions: ["read", "write"],
  deliversAsync: false,
  // ThrottlingException is HTTP 500, but the SDKs class it by its code.
  rejectionReasons: { [THROTTLED]: "throttling" },
  requestSettings: { read: querySettings, write: querySettings },
  build<T>(
    config: NeptuneConfig,
    { random }: BuildContext,
  ): ComponentBehavior<T> {
    return new NeptuneBehavior<T>({
      threads: new CountingSemaphore<T>({
        limit: config.queryThreads,
        whenFull: "queue",
        queueCapacity: QUERY_LINE_CAPACITY,
      }),
      serviceTimeOf: (distribution) =>
        new SampledServiceTime(distribution, random),
    });
  },
};
