import type {
  ComponentRegistry,
  ComponentType,
} from "../../domain/components/component-registry";
import type { StepCacheSettings } from "../../domain/components/cache-settings";
import type { Step, StepCache } from "../../domain/model/project";
import type { ProjectRecord } from "../ports/project-record";
import { sameContent } from "../run-analysis/same-content";
import { findStep } from "./step-search";
import { replaceStep, type StepInput } from "./workflow-edits";

// Edit commands (ADR-0019) for the cache that guards a step's call
// (ADR-0028). Like `setStepSetting`, `setCacheSetting` checks its value
// itself: settings that don't fit are a run issue, not a save error, so
// `SaveProject` wouldn't stop them.

/** A step to guard, and the component whose cache guards it. */
export interface AddStepCacheInput extends StepInput {
  /** The component that owns the cache: the step's caller. */
  readonly ownerId: string;
}

/**
 * Guards a step with a cache owned by `ownerId`, with no settings, so it
 * follows the owner type's defaults. Returns the record as it was for a
 * step that's already guarded or isn't in the workflow.
 */
export function addStepCache(
  record: ProjectRecord,
  { workflowId, stepId, ownerId }: AddStepCacheInput,
): ProjectRecord {
  const found = stepIn(record, { workflowId, stepId });
  if (found === undefined || found.step.cache !== undefined) return record;
  return replaceStep(record, {
    workflow: found.workflow,
    step: { ...found.step, cache: { ownerId } },
  });
}

/**
 * Removes a step's cache, and its settings with it. Returns the record as
 * it was for a step that has none or isn't in the workflow.
 */
export function removeStepCache(
  record: ProjectRecord,
  input: StepInput,
): ProjectRecord {
  const found = stepIn(record, input);
  if (found === undefined || found.step.cache === undefined) return record;
  return replaceStep(record, {
    workflow: found.workflow,
    step: withoutCache(found.step),
  });
}

/** One setting of a step's cache. */
export type CacheSettingKey = keyof StepCacheSettings;

/** One setting of one step's cache, and its new value. */
export interface CacheSettingChange extends StepInput {
  readonly key: CacheSettingKey;
  /** The new value; the owner type's default makes the cache follow it again. */
  readonly value: unknown;
}

/** A change to a cache's setting, and the types that say what fits. */
export interface SetCacheSettingInput extends CacheSettingChange {
  /** The cache owner's type: its defaults and its schema. */
  readonly registry: ComponentRegistry;
}

/**
 * Sets one of a step's cache settings. A cache stores only what it sets
 * (ADR-0028 decision 3.3), so a value equal to the owner type's default
 * removes its key, and the cache keeps just its `ownerId` when none is
 * left. Returns the record as it was for a value the owner's cache schema
 * refuses, a step with no cache, an owner or type that's gone or holds no
 * caches, and a change that leaves the settings as they were.
 */
export function setCacheSetting(
  record: ProjectRecord,
  input: SetCacheSettingInput,
): ProjectRecord {
  const found = stepIn(record, input);
  const cache = found?.step.cache;
  const type = cache && ownerType(record, { cache, registry: input.registry });
  if (found === undefined || cache === undefined || type === undefined) {
    return record;
  }
  const next = nextCache({ ...input, cache, type });
  if (next === undefined || sameContent(next, cache)) return record;
  return replaceStep(record, {
    workflow: found.workflow,
    step: { ...found.step, cache: next },
  });
}

/** A workflow, and one of its steps. */
interface WorkflowStep {
  readonly workflow: ProjectRecord["project"]["workflows"][number];
  readonly step: Step;
}

/** The change's step and its workflow; undefined if either isn't there. */
function stepIn(
  record: ProjectRecord,
  { workflowId, stepId }: StepInput,
): WorkflowStep | undefined {
  const workflow = record.project.workflows.find((w) => w.id === workflowId);
  const step = workflow && findStep(workflow, stepId);
  return workflow && step ? { workflow, step } : undefined;
}

/** A cache, and the types to find its owner's in. */
interface OwnerTypeInput {
  readonly cache: StepCache;
  readonly registry: ComponentRegistry;
}

/** The type of the cache's owner; undefined if it's gone or holds no caches. */
function ownerType(
  record: ProjectRecord,
  { cache, registry }: OwnerTypeInput,
): ComponentType | undefined {
  const owner = record.project.architecture.components.find(
    (c) => c.id === cache.ownerId,
  );
  const type = owner && registry.get(owner.type);
  return type?.declaresCaches ? type : undefined;
}

/** A change, the cache it's to, and the owner's type. */
interface NextCacheInput extends CacheSettingChange {
  readonly cache: StepCache;
  readonly type: ComponentType;
}

/**
 * The cache with the change, without the key if the value is the default;
 * undefined if the schema refuses the value. Only the changed key's issues
 * count, so a setting stored wrong elsewhere doesn't block fixing this one.
 */
function nextCache(input: NextCacheInput): StepCache | undefined {
  const { cache, type, key, value } = input;
  const defaults = type.parseCacheSettings({});
  const isDefault = sameContent(value, defaults[key]);
  const { ownerId, ...settings } = cache;
  const others = Object.entries(settings).filter(([k]) => k !== key);
  const stored: StepCacheSettings = Object.fromEntries(
    isDefault ? others : [...others, [key, value]],
  );
  const issues = type
    .checkCacheSettings(stored)
    .filter((issue) => issue.path[0] === key);
  return issues.length === 0 ? { ownerId, ...stored } : undefined;
}

/** The step without its cache, naming every field it keeps. */
function withoutCache(step: Step): Step {
  const { id, componentId, action, settings, role, calls, async } = step;
  return {
    id,
    componentId,
    action,
    ...(settings && { settings }),
    ...(role && { role }),
    ...(calls && { calls }),
    ...(async && { async }),
  };
}
