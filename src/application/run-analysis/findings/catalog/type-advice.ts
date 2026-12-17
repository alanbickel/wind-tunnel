import type { Project } from "../../../../domain/model/project";
import type { Finding, Fix } from "../finding";
import type { Length } from "../phrase";

/**
 * What a component type knows about fixing one of its limits, or one kind
 * of finding at it. Fixes aren't computed: each is written here once, with
 * its evidence (findings.md §2.1).
 */
export interface Advice {
  readonly fixes: readonly Fix[];
  /** Anchor in `docs/learning/aws-did-you-know.md`, if one fits. */
  readonly learnMore: string | undefined;
}

/**
 * One component type's advice, keyed by limit name and by finding kind, and
 * how it words its own IDs.
 */
export interface TypeAdvice {
  /** The component definition's type, e.g. `"rds"`. */
  readonly type: string;
  readonly limits: Readonly<Record<string, Advice>>;
  /**
   * Advice for a failure the engine makes at a component of this type,
   * keyed by the engine's reason: API Gateway's for `authorizer-failed`
   * (ADR-0029 decision 2.3), which points at fixes in the architecture
   * around the authorizer, not at the limit that refused inside it.
   */
  readonly reasons: Readonly<Record<string, Advice>>;
  /**
   * Advice that depends on what happened at a component rather than on one
   * of its limits, keyed by the finding's `key.kind`: SQS's redrive policy
   * under failed deliveries (ADR-0015's second addendum).
   */
  readonly kinds: Readonly<Record<string, Advice>>;
  readonly wording: TypeWording;
}

/**
 * How a type words what only it knows, keyed by ID: its rejection reasons
 * (`too-many-connections`) and its limits (`queryWorkers`). An ID left out
 * is printed as it is.
 */
export interface TypeWording {
  readonly reasons: Readonly<Record<string, Words>>;
  readonly limits: Readonly<Record<string, Words>>;
}

/** One ID's words, at each length. */
export type Words = Readonly<Record<Length, string>>;

/** Every type's advice, keyed by type. */
export type FindingsCatalog = ReadonlyMap<string, TypeAdvice>;

/** Which entry of a type's advice to look up. */
interface AdviceEntryInput {
  readonly type: string;
  readonly entries: (advice: TypeAdvice) => Readonly<Record<string, Advice>>;
  readonly name: string;
}

/** The entry, or undefined if the catalog has none. */
function adviceEntry(
  catalog: FindingsCatalog,
  { type, entries, name }: AdviceEntryInput,
): Advice | undefined {
  const advice = catalog.get(type);
  if (advice === undefined) return undefined;
  const found = entries(advice);
  return Object.hasOwn(found, name) ? found[name] : undefined;
}

/** A component's limits to collect the advice of. */
export interface ComponentAdviceInput {
  readonly project: Project;
  readonly componentId: string;
  readonly limitNames: readonly string[];
}

/** The advice a finding carries: every entry's fixes, and one Learn more. */
export type FindingAdvice = Pick<Finding, "fixes" | "learnMore">;

/**
 * The catalog's advice for the component's limits, in the order given:
 * their fixes, and the first Learn-more anchor among them. A limit the
 * catalog doesn't cover adds nothing.
 */
export function adviceFor(
  catalog: FindingsCatalog,
  { project, componentId, limitNames }: ComponentAdviceInput,
): FindingAdvice {
  const type = typeOf(project, componentId);
  return mergedAdvice(
    limitNames.map((name) =>
      adviceEntry(catalog, { type, entries: (a) => a.limits, name }),
    ),
  );
}

/** Components whose types may have advice for a kind of finding. */
export interface KindAdviceInput {
  readonly project: Project;
  readonly componentIds: readonly string[];
  readonly kind: string;
}

/**
 * The catalog's advice under the finding kind for each component's type, in
 * the order given, each type once: their fixes, and the first Learn-more
 * anchor among them.
 */
export function kindAdviceFor(
  catalog: FindingsCatalog,
  { project, componentIds, kind }: KindAdviceInput,
): FindingAdvice {
  const types = new Set(componentIds.map((id) => typeOf(project, id)));
  return mergedAdvice(
    [...types].map((type) =>
      adviceEntry(catalog, { type, entries: (a) => a.kinds, name: kind }),
    ),
  );
}

/** A failure the engine made at a component, by its reason. */
export interface ReasonAdviceInput {
  readonly project: Project;
  readonly componentId: string;
  /** The engine's reason, without any cause: `"authorizer-failed"`. */
  readonly reason: string;
}

/**
 * The catalog's advice for the reason at the component's type, or none.
 * A type's own rejection reasons have no entry: their advice is under
 * the limit that refused.
 */
export function reasonAdviceFor(
  catalog: FindingsCatalog,
  { project, componentId, reason }: ReasonAdviceInput,
): FindingAdvice {
  const type = typeOf(project, componentId);
  return mergedAdvice([
    adviceEntry(catalog, { type, entries: (a) => a.reasons, name: reason }),
  ]);
}

/**
 * Advice from several entries, in order: every fix, and the first Learn
 * more. An entry the catalog doesn't have adds nothing.
 */
export function mergedAdvice(
  advice: readonly (FindingAdvice | undefined)[],
): FindingAdvice {
  const found = advice.flatMap((a) => (a === undefined ? [] : [a]));
  return {
    fixes: found.flatMap((a) => a.fixes),
    learnMore: found.find((a) => a.learnMore !== undefined)?.learnMore,
  };
}

/** The component's type, or "" if the project has no such component. */
export function typeOf(project: Project, componentId: string): string {
  return (
    project.architecture.components.find((c) => c.id === componentId)?.type ??
    ""
  );
}
