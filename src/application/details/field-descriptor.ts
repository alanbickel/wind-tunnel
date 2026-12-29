// What the Details tab says about each setting (UX design §5). A component
// type's settings are validated by its config schema in `domain/`; these
// descriptors say what each one means to a user, in AWS terms.

import type { ComponentCategory } from "./component-category";
import type { ResolvedRetryPolicy } from "../../domain/engine/resolve-retry";
import type { EdgeSettings } from "../../domain/model/edge-settings";
import type { StepAction } from "../../domain/model/project";

/**
 * How a setting's value is read and edited: a number, a whole number, a
 * duration distribution (`Distribution`), an edge's retry policy, or one of
 * a few named values (a choice).
 */
export type FieldKind =
  "number" | "whole-number" | "distribution" | "retry" | "choice";

/**
 * How sure a default is, as its type's profile's defaults table rates it:
 * stated by AWS, measured by others, or our own belief.
 */
export type EvidenceLevel = "documented" | "observed" | "assumption";

/**
 * Where a default comes from (its type's profile, "Default values and their
 * evidence").
 */
export interface DefaultEvidence {
  readonly level: EvidenceLevel;
  /**
   * The fidelity entry that explains the default or would tighten it, e.g.
   * `"RDS-2"`; undefined where the defaults table cites none.
   */
  readonly fidelityId: string | undefined;
}

/** One setting, as a user reads it. */
export interface FieldDescriptor {
  /** The setting's key, e.g. `"queryWorkers"`. */
  readonly key: string;
  /** Shown to users, e.g. "Query workers". */
  readonly label: string;
  /** What the number counts, e.g. "ms" or "requests/s"; undefined for a retry policy or a choice. */
  readonly unit: string | undefined;
  readonly kind: FieldKind;
  /**
   * What the setting does, and how a real AWS setting maps to it, or that
   * none does. Every AWS claim cites its fidelity entry in parentheses,
   * e.g. "(RDS-2)".
   */
  readonly help: string;
}

/**
 * The values a number setting allows, as its config schema does. The schema
 * stays the authority; the range words the messages a user reads, and a
 * test checks that the two agree.
 */
export interface FieldRange {
  /** The lowest value allowed, or the bound a value must be above if `minExclusive`. */
  readonly min: number;
  /** True if a value must be more than `min`, not at least `min`. */
  readonly minExclusive: boolean;
  /** The highest value allowed; undefined if there's no limit. */
  readonly max: number | undefined;
  /**
   * Set where a value must stay below `max`, not just at or under it: the
   * message for a value that doesn't, which says why.
   */
  readonly belowMax?: string;
}

/** A component setting: a descriptor, and the evidence for its default. */
export type ConfigFieldDescriptor =
  NumberFieldDescriptor | DistributionFieldDescriptor | ChoiceFieldDescriptor;

/**
 * A setting a field can edit, a component's or an edge's, with the
 * evidence for its default.
 */
export type SettingFieldDescriptor =
  ConfigFieldDescriptor | RetryFieldDescriptor;

/**
 * A field that's one number with a range. A workload's duration and seed
 * are this and no more: they have no AWS default, so no evidence.
 */
export interface RangedFieldDescriptor extends FieldDescriptor {
  readonly kind: "number" | "whole-number";
  readonly range: FieldRange;
}

/** A setting that's one number, such as a limit or a rate. */
export interface NumberFieldDescriptor extends RangedFieldDescriptor {
  readonly evidence: DefaultEvidence;
  /**
   * Present for a setting that can be unset, which is its default: clearing
   * the field drops the key, and the field shows the placeholder while it's
   * empty. Such a setting has no default value, so no default note or Reset.
   */
  readonly optional?: OptionalSetting;
}

/** What an optional number field shows while it's unset. */
export interface OptionalSetting {
  /** E.g. "Unreserved". */
  readonly placeholder: string;
}

/** A setting that's a duration distribution, such as a service time. */
export interface DistributionFieldDescriptor extends FieldDescriptor {
  readonly kind: "distribution";
  readonly evidence: DefaultEvidence;
}

/** One value a choice setting can take, and what a user reads for it. */
export interface ChoiceOption {
  /** As stored, e.g. `"strong"`: one of the schema's enum values. */
  readonly value: string;
  /** Shown to users, e.g. "Strongly consistent". */
  readonly label: string;
}

/**
 * A setting whose value is one of a few named values, such as a DynamoDB
 * read's consistency (ADR-0024). The schema's enum stays the authority; a
 * test checks that the options are exactly its values.
 */
export interface ChoiceFieldDescriptor extends FieldDescriptor {
  readonly kind: "choice";
  /** Every value the schema allows, in the order the field lists them. */
  readonly options: readonly ChoiceOption[];
  readonly evidence: DefaultEvidence;
}

/**
 * An edge's retries: the AWS SDK standard preset, or a custom policy's
 * attempts, backoff, and base delay (ADR-0025 decision 3).
 */
export interface RetryFieldDescriptor extends FieldDescriptor {
  readonly kind: "retry";
  readonly evidence: DefaultEvidence;
  /**
   * What the preset resolves to on this edge before the edge's own
   * attempts: the SDKs' standard values, with its target type's
   * `sdkRetryDefaults` over them.
   */
  readonly sdkStandard: ResolvedRetryPolicy;
}

/**
 * Where each default of a type's `edgeDefaults` comes from, by the edge
 * setting's key.
 */
export type EdgeEvidence = Readonly<
  Record<keyof EdgeSettings, DefaultEvidence>
>;

/**
 * The request settings each action of a type takes, in the order a step's
 * Details lists them (ADR-0024): a field for every key its schema's
 * defaults have. An action that takes none is left out.
 */
export type RequestFields = Readonly<
  Partial<Record<StepAction, readonly ConfigFieldDescriptor[]>>
>;

/**
 * One component type's settings, in the order the Details tab lists them,
 * and a line on what the type is for. There's a setting for every key of
 * the type's `defaultConfig`, and a request setting for every key of each
 * action's request settings.
 */
export interface TypeFields {
  /** The component definition's type, e.g. `"rds"`. */
  readonly type: string;
  /**
   * What the type is for, after its display name in the Library, e.g.
   * "the front door; throttles requests over its rate." for API Gateway.
   */
  readonly purpose: string;
  /** The Library group the type is listed under, e.g. `"data"` for RDS. */
  readonly category: ComponentCategory;
  readonly fields: readonly ConfigFieldDescriptor[];
  /**
   * The evidence for each of the type's edge defaults: how sure the latency,
   * timeout, and retry policy of a new edge from it are.
   */
  readonly edgeEvidence: EdgeEvidence;
  /**
   * The request settings a step gives each action; left out by a type
   * whose actions take none.
   */
  readonly requestFields?: RequestFields;
  /**
   * The account-level quotas an account group holds for the type, in the
   * order its Quotas section lists them: a field for every key of the type's
   * quota schema. Left out by a type that declares no `accountLimits`.
   */
  readonly quotaFields?: QuotaFields;
}

/** What one member of a type is called in an account's Quotas heading. */
export interface MemberNoun {
  /** "function", for one. */
  readonly one: string;
  /** "functions", for any other number. */
  readonly other: string;
}

/** A type's account quotas: a number field each, and what its members are called. */
export interface QuotaFields {
  /** "API", "APIs": the heading says "API Gateway · 2 APIs". */
  readonly memberNoun: MemberNoun;
  readonly fields: readonly NumberFieldDescriptor[];
}

/** Every type's settings, keyed by type. */
export type FieldCatalog = ReadonlyMap<string, TypeFields>;
