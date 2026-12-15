import { z } from "zod";
import { edgeSettingsSchema } from "../../domain/model/edge-settings";
import { STEP_ACTIONS } from "../../domain/model/project";

// The stored and exported project format, version 5 (MVP design §6,
// ADR-0004). Version 2 gave each step an `id` (ADR-0020); version 1, which
// had none, was dropped rather than migrated. Versions 3, 4, and 5 moved
// Lambda's `concurrency`, API Gateway's `ratePerSec` and `burst`, then
// Cognito's `userAuthenticationPerSec` out of the component's config, into
// its account's quotas (ADR-0027 decision 7); the 2 → 3, 3 → 4, and 4 → 5
// migrations drop them. This schema checks shapes
// and number ranges only. Rules that span the architecture (unique IDs, step IDs
// included; edges' ends) belong to `validateArchitecture`, and each
// component's `config` to its definition (`validateComponents`);
// `loadProject` runs all three. Rules for workflows and workloads (steps
// following edges, a step's request settings fitting its component, mixes
// naming workflows) are run checks (`findRunIssues`),
// which stop a run, not loading.
//
// Objects are strict: an unknown key is an error, so a typo in a template
// (`latencyMS`) fails loudly instead of being dropped.

const id = z.string().min(1);
const name = z.string().min(1);
const timestamp = z.iso.datetime({ offset: true });

const componentSchema = z.strictObject({
  id,
  type: z.string().min(1),
  name,
  /** Validated against the type's component definition, not here. */
  config: z.record(z.string(), z.unknown()),
});

/** An edge: its ends, then its settings, whose schema is the domain's. */
const edgeSchema = z.strictObject({
  id,
  from: id,
  to: id,
  ...edgeSettingsSchema.shape,
});

/**
 * An account and Region group (ADR-0027). Only its shape is checked here;
 * its members and quotas are checked by `validateAccountGroups` and
 * `validateAccountQuotas`, against the components and their types.
 */
const accountGroupSchema = z.strictObject({
  id,
  name,
  componentIds: z.array(id).min(1),
  /**
   * By component type, only what differs from the type's defaults.
   * Optional, and written only when the group sets one.
   */
  quotas: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
});

const stepSchema = z.strictObject({
  /** Unique across the project's steps; `validateArchitecture` checks that. */
  id,
  componentId: id,
  action: z.enum(STEP_ACTIONS),
  /**
   * Only the request settings the step sets (ADR-0024). Checked against
   * the called type's action by the run checks, not here.
   */
  settings: z.record(z.string(), z.unknown()).optional(),
  /**
   * The cache that guards the call, with only the settings that differ
   * from the defaults (ADR-0028). Checked against the owner's type by the
   * run checks, not here.
   */
  cache: z
    .strictObject({
      ownerId: id,
      ttlSeconds: z.number().optional(),
      hitRatio: z.number().optional(),
    })
    .optional(),
  /** Present only on an authorizer step (ADR-0029); checked by the run checks, not here. */
  role: z.literal("authorizer").optional(),
  get calls() {
    return z.array(stepSchema).optional();
  },
  get async() {
    return stepSchema.optional();
  },
});

const workflowSchema = z.strictObject({ id, name, root: stepSchema });

const workloadSchema = z.strictObject({
  id,
  name,
  durationSec: z.number().positive(),
  /** Only the low 32 bits are used, so keep seeds in that range. */
  seed: z
    .number()
    .int()
    .min(0)
    .max(2 ** 32 - 1),
  mix: z.array(
    z.strictObject({ workflowId: id, weight: z.number().positive() }),
  ),
  profile: z.array(
    z.strictObject({
      atSec: z.number().nonnegative(),
      requestsPerSec: z.number().nonnegative(),
    }),
  ),
});

const pointSchema = z.strictObject({ x: z.number(), y: z.number() });

/**
 * A visual group (ADR-0026). Only its shape is checked here; that a
 * component is in at most one group is kept by the group commands.
 */
const groupSchema = z.strictObject({
  id,
  name,
  componentIds: z.array(id).min(1),
});

export const projectDocumentV5Schema = z.strictObject({
  schemaVersion: z.literal(5),
  id,
  name,
  description: z.string().optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
  /** Set when the project was created from a template. */
  source: z
    .strictObject({
      templateId: id,
      templateVersion: z.number().int().min(1),
    })
    .optional(),
  architecture: z.strictObject({
    components: z.array(componentSchema),
    edges: z.array(edgeSchema),
    /**
     * Optional, so a document saved before account groups loads without
     * it, with no new schema version; written only when there's one.
     */
    accountGroups: z.array(accountGroupSchema).optional(),
  }),
  workflows: z.array(workflowSchema),
  workloads: z.array(workloadSchema),
  /** The canvas: not part of the domain. */
  layout: z.strictObject({
    /** Canvas positions, keyed by component ID. */
    nodes: z.record(z.string(), pointSchema),
    /**
     * Visual groups. Optional, so a document saved before groups loads
     * without it, with no new schema version; written only when there's one.
     */
    groups: z.array(groupSchema).optional(),
  }),
});

export type ProjectDocumentV5 = z.infer<typeof projectDocumentV5Schema>;
export type StepDocument = z.infer<typeof stepSchema>;
export type ArchitectureDocument = ProjectDocumentV5["architecture"];
export type LayoutDocument = ProjectDocumentV5["layout"];
export type GroupDocument = z.infer<typeof groupSchema>;
export type AccountGroupDocument = z.infer<typeof accountGroupSchema>;
export type WorkflowDocument = z.infer<typeof workflowSchema>;
export type WorkloadDocument = z.infer<typeof workloadSchema>;
