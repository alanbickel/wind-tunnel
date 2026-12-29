import type { ComponentRegistry } from "../../domain/components/component-registry";
import type {
  CacheSettings,
  StepCacheSettings,
} from "../../domain/components/cache-settings";
import type { Project, Step, StepCache } from "../../domain/model/project";
import type { RoleAction, RoleSection } from "./details";

// The words an authorizer step has in the outline and the inspector (UX
// design §7, "Authorizers", and §10).

/**
 * The cache's state in a word or two: "Cache off" (a TTL of 0, as in AWS),
 * "No hit ratio" (on, but nothing expected to hit yet), or "Cache 120 s".
 * The canvas's chip says the same in lower case.
 */
export function cacheWord({ ttlSeconds, hitRatio }: CacheSettings): string {
  if (ttlSeconds <= 0) return "Cache off";
  if (hitRatio <= 0) return "No hit ratio";
  return `Cache ${String(ttlSeconds)} s`;
}

/** What a step's words are drawn from. */
export interface AuthorizerWordsContext {
  readonly project: Project;
  readonly registry: ComponentRegistry;
}

/** A step, and the name of the component that calls it. */
export interface AuthorizerWordsInput extends AuthorizerWordsContext {
  readonly step: Step;
  /** Undefined for the root, which nothing calls. */
  readonly callerName: string | undefined;
}

/** An authorizer step's tags in the outline, and its name for a screen reader. */
export interface AuthorizerWords {
  /** "Authorizer", then its cache's word; or "Authorizer, checked by API Gateway". */
  readonly tags: readonly string[];
  /**
   * "fn-authorizer, invoke, API Gateway's authorizer, cache off": the button's
   * name after its number; undefined with no caller to name.
   */
  readonly spokenName: string | undefined;
}

/** No tags, and no name of its own: any step that isn't an authorizer. */
export const NO_AUTHORIZER_WORDS: AuthorizerWords = {
  tags: [],
  spokenName: undefined,
};

/** The step's authorizer words; none for a step without the role. */
export function authorizerWords(input: AuthorizerWordsInput): AuthorizerWords {
  const { step, callerName } = input;
  if (step.role !== "authorizer") return NO_AUTHORIZER_WORDS;
  if (callerName === undefined) {
    return { tags: ["Authorizer"], spokenName: undefined };
  }
  const state = authorizerState(input);
  const name = componentNameOf(input.project, step);
  const heard = [name, step.action, `${callerName}'s authorizer`, state.heard];
  return {
    tags: state.tags(callerName),
    spokenName: heard.filter((part) => part !== undefined).join(", "),
  };
}

/** A step, and what its cache is read against. */
export interface AuthorizerCacheInput extends AuthorizerWordsContext {
  readonly step: Step;
}

/**
 * The cache's word on an invoked authorizer's arrow, in lower case ("cache
 * 120 s"): the chip says what the outline's tag does. Undefined for a step
 * that isn't an authorizer, one its caller checks, or one with no cache.
 */
export function authorizerChipWord(
  input: AuthorizerCacheInput,
): string | undefined {
  const { project, registry, step } = input;
  if (step.role !== "authorizer" || step.cache === undefined) return undefined;
  const type = registry.get(typeNameOf(project, step));
  if (type?.authorizer?.checkedByCaller === true) return undefined;
  return cacheWordOf(input, step.cache)?.toLowerCase();
}

/** How an authorizer step's cache, or its check by the caller, reads. */
interface AuthorizerState {
  readonly tags: (callerName: string) => string[];
  /** The last part of the spoken name; undefined for a step with no cache. */
  readonly heard: string | undefined;
}

/** A step that's checked by its caller has no cache; an invoked one says its cache's word. */
function authorizerState(input: AuthorizerWordsInput): AuthorizerState {
  const { project, registry, step, callerName } = input;
  const type = registry.get(typeNameOf(project, step));
  if (type?.authorizer?.checkedByCaller === true) {
    const checked = `checked by ${callerName ?? "its caller"}`;
    return { tags: () => [`Authorizer, ${checked}`], heard: checked };
  }
  const word = step.cache && cacheWordOf(input, step.cache);
  return {
    tags: () => ["Authorizer", ...(word ? [word] : [])],
    heard: word?.toLowerCase(),
  };
}

/** The cache's word; undefined when its owner holds no caches, or its settings don't fit. */
function cacheWordOf(
  { project, registry }: AuthorizerWordsContext,
  cache: StepCache,
): string | undefined {
  const owner = project.architecture.components.find(
    (c) => c.id === cache.ownerId,
  );
  const type = owner && registry.get(owner.type);
  if (type?.declaresCaches !== true) return undefined;
  const settings: StepCacheSettings = Object.fromEntries(
    Object.entries(cache).filter(([key]) => key !== "ownerId"),
  );
  if (type.checkCacheSettings(settings).length > 0) return undefined;
  return cacheWord(type.parseCacheSettings(settings));
}

/** The type of the step's component; empty if the component is gone. */
function typeNameOf(project: Project, step: Step): string {
  return (
    project.architecture.components.find((c) => c.id === step.componentId)
      ?.type ?? ""
  );
}

/** The step's component's name, or "a removed component". */
function componentNameOf(project: Project, step: Step): string {
  return (
    project.architecture.components.find((c) => c.id === step.componentId)
      ?.name ?? "a removed component"
  );
}

/** A new authorizer: its caller's and its own names, and whether its caller's cache comes with it. */
export interface AddAuthorizerTextInput {
  readonly callerName: string;
  readonly authorizerName: string;
  readonly cached: boolean;
}

/** What Undo and the polite region say of an added authorizer (UX design §10). */
export interface AddAuthorizerText {
  readonly undoName: string;
  readonly announcement: string;
}

export function addAuthorizerText({
  callerName,
  authorizerName,
  cached,
}: AddAuthorizerTextInput): AddAuthorizerText {
  const as = `${authorizerName} as ${callerName}'s authorizer`;
  const cache = cached
    ? ", with its cache, which needs a hit ratio before it saves a call"
    : "";
  return {
    undoName: `Add ${as}`,
    announcement: `Added ${as}, first${cache}.`,
  };
}

/** Make it the authorizer, with what Undo and the live region say of it. */
function makeAuthorizerAction({
  project,
  step,
  caller,
}: StepNames): RoleAction {
  const name = componentNameOf(project, step);
  const callerName = componentNameOf(project, caller);
  return {
    kind: "make-authorizer",
    label: "Make it the authorizer",
    undoName: `Make ${name} ${callerName}'s authorizer`,
    announcement: `${name} is ${callerName}'s authorizer now, and its first call.`,
  };
}

/** Make it an ordinary call; a step that had a cache says it went with the role. */
function makeOrdinaryAction({ project, step }: StepNames): RoleAction {
  const name = componentNameOf(project, step);
  const cacheWent = step.cache === undefined ? "" : " Its cache went.";
  return {
    kind: "make-ordinary",
    label: "Make it an ordinary call",
    undoName: `Make ${name} an ordinary call`,
    announcement: `${name} is an ordinary call now.${cacheWent}`,
  };
}

/** A step, its caller, and the project that names their components. */
interface StepNames {
  readonly project: Project;
  readonly step: Step;
  readonly caller: Step;
}

/** A step in the inspector, its caller, and what the types say. */
export interface RoleSectionInput extends AuthorizerWordsContext {
  readonly step: Step;
  readonly caller: Step;
}

/**
 * What the inspector's Role section says, and its one action; undefined where
 * it has nothing to say: a step that doesn't have the role and can't take it.
 * The first step has no caller, so it has no section.
 */
export function roleSection(input: RoleSectionInput): RoleSection | undefined {
  const { project, step, caller } = input;
  if (step.role === "authorizer") return authorizerRole(input);
  if (!canBecomeAuthorizer(input)) return undefined;
  const callerName = componentNameOf(project, caller);
  return {
    sentence: `An ordinary call. It can be ${callerName}'s authorizer, which makes it ${callerName}'s first call.`,
    action: makeAuthorizerAction(input),
  };
}

/**
 * Whether the call can take the role: its type's authorizer is invoked, not
 * checked by the caller, its action is the one the type declares, it is one of
 * its caller's calls (an async root's caller is the enqueue step, which doesn't
 * list it), and its caller has no authorizer step yet.
 */
function canBecomeAuthorizer(input: RoleSectionInput): boolean {
  const { project, registry, step, caller } = input;
  if (caller.calls?.includes(step) !== true) return false;
  const declared = registry.get(typeNameOf(project, step))?.authorizer;
  if (declared === undefined || declared.checkedByCaller) return false;
  if (declared.action !== step.action) return false;
  return !(caller.calls ?? []).some((call) => call.role === "authorizer");
}

/** The Role section of a step that has the role. */
function authorizerRole(input: RoleSectionInput): RoleSection {
  const { project, registry, step, caller } = input;
  const callerName = componentNameOf(project, caller);
  const type = registry.get(typeNameOf(project, step));
  if (type?.authorizer?.checkedByCaller === true) {
    return { sentence: checkedSentence({ project, step, callerName }) };
  }
  const first = caller.calls?.[0];
  if (first !== undefined && first !== step) {
    const firstName = componentNameOf(project, first);
    return {
      sentence: `Authorizer, but not ${callerName}'s first call. As placed, ${callerName} calls ${firstName} before ${componentNameOf(project, step)} has allowed the request.`,
      action: makeOrdinaryAction(input),
    };
  }
  return {
    sentence: `Authorizer: ${callerName}'s first call. ${callerName} goes on only if ${componentNameOf(project, step)} allows the request.`,
    action: makeOrdinaryAction(input),
  };
}

/** What a step checked by its caller is, in words. */
interface CheckedSentenceInput {
  readonly project: Project;
  readonly step: Step;
  readonly callerName: string;
}

/** A Cognito-style authorizer: checked by the caller, so a run sends it nothing. */
function checkedSentence({
  project,
  step,
  callerName,
}: CheckedSentenceInput): string {
  const name = componentNameOf(project, step);
  return `Authorizer, checked by ${callerName}. ${callerName} checks each token against ${name}'s keys itself, so in a run nothing is sent to ${name}: the check adds no load, and never fails.`;
}
