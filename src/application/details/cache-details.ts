import type {
  ComponentRegistry,
  ComponentType,
} from "../../domain/components/component-registry";
import type {
  CacheSettings,
  CacheTtlRange,
} from "../../domain/components/cache-settings";
import type { Project, Step, StepCache } from "../../domain/model/project";
import { stepsOfWorkflow } from "../../domain/model/step-tree";
import type {
  CacheOffer,
  CacheSection,
  CacheSibling,
  CacheState,
  GuardedStep,
  SettingDetails,
} from "./details";
import type { NumberFieldDescriptor } from "./field-descriptor";
import { defaultNote, settingValueText } from "./setting-text";
import { componentName } from "./workflow-details";

// The Cache section of a step's inspector, and the list of caches in the
// owner's (UX design §7, "An authorizer's cache"), and the words in them.

/** What a cache's state is called in a sentence: "which is off". */
const STATE_WORDS: Readonly<Record<CacheState, string>> = {
  off: "off",
  "no-hit-ratio": "on, with no hit ratio",
  caching: "caching",
};

/** The cache's state: off at a TTL of 0, or on with nothing expected to hit, or caching. */
function cacheStateOf({ ttlSeconds, hitRatio }: CacheSettings): CacheState {
  if (ttlSeconds <= 0) return "off";
  return hitRatio <= 0 ? "no-hit-ratio" : "caching";
}

/** A cache's settings as the step has them: what it sets, else the type's default. */
function settingsOf(type: ComponentType, cache: StepCache): CacheSettings {
  const defaults = type.parseCacheSettings({});
  return {
    ttlSeconds: cache.ttlSeconds ?? defaults.ttlSeconds,
    hitRatio: cache.hitRatio ?? defaults.hitRatio,
  };
}

/** The share a stored hit ratio is, in percent: 0.29 is 29, not 28.999999999999996. */
function percentOf(ratio: number): number {
  return Number((ratio * 100).toFixed(6));
}

/**
 * What a cache setting's field shows becomes what the step stores: the hit
 * ratio is typed in percent and stored as a fraction.
 */
export function storedCacheValue(key: string, shown: unknown): unknown {
  if (key !== "hitRatio" || typeof shown !== "number") return shown;
  return shown / 100;
}

const HIT_RATIO_HELP =
  "Wind Tunnel can't know how often your callers repeat a token, so this is your assumption: the share of lookups you expect to find an answer once the cache is warm. " +
  "It's under 100%, since each key's first lookup misses. The cache starts empty, so each caller's first request misses, and a run's share climbs toward this ratio, its misses crowding into the ramp. " +
  "At a peak ten times what the authorizer's calls can take, nine lookups in ten must hit even then, so leave a margin.";

const HIT_RATIO_FIELD: NumberFieldDescriptor = {
  key: "hitRatio",
  label: "Expected hit ratio",
  unit: "%",
  kind: "number",
  help: HIT_RATIO_HELP,
  range: {
    min: 0,
    minExclusive: false,
    max: 100,
    belowMax:
      "Under 100%: each key's first lookup misses, so no cache hits them all.",
  },
  evidence: { level: "assumption", fidelityId: undefined },
};

/** The TTL's field, with the owner type's range. */
function ttlField(
  typeName: string,
  range: CacheTtlRange,
): NumberFieldDescriptor {
  return {
    key: "ttlSeconds",
    label: "TTL",
    unit: "s",
    kind: range.wholeNumber ? "whole-number" : "number",
    help: `How long the cache keeps an answer before asking again, in seconds. A TTL of 0 turns the cache off, as in AWS. ${typeName} sets the range and the default.`,
    range: { min: range.min, minExclusive: false, max: range.max },
    evidence: { level: "documented", fidelityId: undefined },
  };
}

/** One cache setting: its field, what it is now, the default, and whether the step sets it. */
interface CacheSettingInput {
  readonly field: NumberFieldDescriptor;
  readonly value: number;
  readonly defaultValue: number;
  readonly isSet: boolean;
  readonly editable: boolean;
}

function cacheSetting({
  field,
  value,
  defaultValue,
  isSet,
  editable,
}: CacheSettingInput): SettingDetails {
  return {
    key: field.key,
    label: field.label,
    value: settingValueText(field, value),
    help: field.help,
    defaultNote: defaultNote({
      field,
      value: defaultValue,
      evidence: field.evidence,
    }),
    defaultMark: isSet ? undefined : "Uses the default",
    editor: editable ? { field, value, defaultValue } : undefined,
  };
}

/** A cache, its owner's type, and whether its settings can be edited. */
interface CacheSettingsInput {
  readonly type: ComponentType;
  readonly range: CacheTtlRange;
  readonly cache: StepCache;
  readonly editable: boolean;
}

/** The TTL, then the expected hit ratio. */
function cacheSettingDetails(input: CacheSettingsInput): SettingDetails[] {
  const { type, range, cache, editable } = input;
  const settings = settingsOf(type, cache);
  const defaults = type.parseCacheSettings({});
  return [
    cacheSetting({
      field: ttlField(type.displayName, range),
      value: settings.ttlSeconds,
      defaultValue: defaults.ttlSeconds,
      isSet: cache.ttlSeconds !== undefined,
      editable,
    }),
    cacheSetting({
      field: HIT_RATIO_FIELD,
      value: percentOf(settings.hitRatio),
      defaultValue: percentOf(defaults.hitRatio),
      isSet: cache.hitRatio !== undefined,
      editable,
    }),
  ];
}

/** A state line's step, and the settings it's about. */
interface StateLineInput {
  readonly callee: string;
  readonly settings: CacheSettings;
}

/** What a run will do with the cache, by its state (UX design §7). */
const STATE_LINES: Readonly<
  Record<CacheState, (input: StateLineInput) => string>
> = {
  off: ({ callee }) =>
    `Off: a TTL of 0 turns the cache off, as in AWS. Every request calls ${callee}.`,
  "no-hit-ratio": ({ callee }) =>
    `No hit ratio: every request still calls ${callee}, the worst case, until you set the share of lookups you expect to hit.`,
  caching: ({ callee, settings }) =>
    `Caching: answers are kept for ${String(settings.ttlSeconds)} s, and ${String(percentOf(settings.hitRatio))}% of lookups are expected to hit, so those skip ${callee}. The rest still call it.`,
};

/** A step's label in an outline: "fn-authorizer · invoke". */
function labelOf(project: Project, step: Step): string {
  return `${componentName(project, step.componentId)} · ${step.action}`;
}

/** A component's type, and the project, for finding what its cache guards. */
export interface GuardedStepsInput {
  readonly project: Project;
  readonly ownerId: string;
  /** The owner's type: it holds caches, or nothing is guarded. */
  readonly type: ComponentType | undefined;
}

/** The steps the owner's cache guards, in project order. */
export function guardedSteps({
  project,
  ownerId,
  type,
}: GuardedStepsInput): GuardedStep[] {
  if (type?.declaresCaches !== true) return [];
  return project.workflows.flatMap((workflow) =>
    stepsOfWorkflow(workflow)
      .filter((step) => step.cache?.ownerId === ownerId)
      .map((step) => {
        const state = cacheStateOf(settingsOf(type, step.cache ?? { ownerId }));
        return {
          workflowId: workflow.id,
          stepId: step.id,
          workflowName: workflow.name,
          label: labelOf(project, step),
          state,
          stateWord: STATE_WORDS[state],
        };
      }),
  );
}

/** A step in the inspector, and what its cache is read against. */
export interface CacheSectionInput {
  readonly project: Project;
  readonly registry: ComponentRegistry;
  readonly step: Step;
  /** Undefined for the root, which nothing calls. */
  readonly caller: Step | undefined;
}

/**
 * What the inspector's Cache section says. Every step with a `cache` has
 * one: an invoked authorizer step's is editable, any other's read-only. An
 * authorizer step with no cache says so (a Cognito pool's, since its caller
 * checks it) or offers one. Undefined for any other step.
 */
export function cacheSection(
  input: CacheSectionInput,
): CacheSection | undefined {
  const { step } = input;
  if (step.cache !== undefined) return guardedSection(input, step.cache);
  return step.role === "authorizer" ? unguardedSection(input) : undefined;
}

/** Whether the step's component is an authorizer its caller invokes, so a cache can guard it. */
function isInvoked({ project, registry, step }: CacheSectionInput): boolean {
  const component = project.architecture.components.find(
    (c) => c.id === step.componentId,
  );
  const declared = component && registry.get(component.type)?.authorizer;
  return declared !== undefined && !declared.checkedByCaller;
}

/** Whether the inspector's Cache section lets the step's cache be edited: an invoked authorizer's only. */
export function isCacheEditable(input: CacheSectionInput): boolean {
  return input.step.role === "authorizer" && isInvoked(input);
}

/** The section of a step that has a cache; undefined if its owner is gone or holds none. */
function guardedSection(
  input: CacheSectionInput,
  cache: StepCache,
): CacheSection | undefined {
  const { project, registry, step } = input;
  const owner = project.architecture.components.find(
    (c) => c.id === cache.ownerId,
  );
  const type = owner && registry.get(owner.type);
  const range = type?.cacheTtlRange;
  if (owner === undefined || type === undefined || range === undefined) {
    return undefined;
  }
  const settings = settingsOf(type, cache);
  const callee = componentName(project, step.componentId);
  const editable = isCacheEditable(input);
  return {
    sentence: `${owner.name}'s cache.`,
    stateLine: STATE_LINES[cacheStateOf(settings)]({ callee, settings }),
    editable,
    settings: cacheSettingDetails({ type, range, cache, editable }),
    siblings: siblingsOf({ project, owner: owner.id, type, step }),
    offer: undefined,
  };
}

/** A step, and the owner whose other guarded steps it names. */
interface SiblingsInput {
  readonly project: Project;
  readonly owner: string;
  readonly type: ComponentType;
  readonly step: Step;
}

/** The owner's other guarded steps: each keeps its own entries (ADR-0028). */
function siblingsOf({
  project,
  owner,
  type,
  step,
}: SiblingsInput): CacheSibling[] {
  return guardedSteps({ project, ownerId: owner, type })
    .filter((guarded) => guarded.stepId !== step.id)
    .map((guarded) => ({
      workflowId: guarded.workflowId,
      stepId: guarded.stepId,
      sentence: `It caches ${guarded.workflowName}'s ${guarded.label} too, which is ${guarded.stateWord}: each step keeps its own entries, so set each.`,
    }));
}

/** The section of an authorizer step with no cache: nothing to skip, or an offer. */
function unguardedSection(input: CacheSectionInput): CacheSection | undefined {
  const { project, registry, step, caller } = input;
  const callee = componentName(project, step.componentId);
  if (!isInvoked(input)) {
    return plainSection("No cache: there's no call to skip");
  }
  const owner =
    caller &&
    project.architecture.components.find((c) => c.id === caller.componentId);
  if (owner === undefined || !registry.get(owner.type)?.declaresCaches) {
    return undefined;
  }
  const offer: CacheOffer = {
    label: "Add a cache",
    ownerId: owner.id,
    undoName: `Add ${owner.name}'s cache to ${callee}`,
    announcement: `Added ${owner.name}'s cache to ${callee}, with no hit ratio.`,
  };
  return {
    ...plainSection(`No cache: every request calls ${callee}.`),
    sentence: `${owner.name} can cache ${callee}'s answers.`,
    offer,
  };
}

/** A section that only says a line: no cache, and nothing to set. */
function plainSection(stateLine: string): CacheSection {
  return {
    sentence: undefined,
    stateLine,
    editable: false,
    settings: [],
    siblings: [],
    offer: undefined,
  };
}
