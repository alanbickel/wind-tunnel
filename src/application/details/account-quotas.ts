import type {
  ComponentRegistry,
  ComponentType,
} from "../../domain/components/component-registry";
import type { AccountQuotas, Project } from "../../domain/model/project";
import { valueAt } from "./config-value";
import type {
  AccountLimitLine,
  GroupName,
  QuotaLine,
  QuotaSection,
} from "./details";
import type {
  FieldCatalog,
  NumberFieldDescriptor,
  QuotaFields,
  TypeFields,
} from "./field-descriptor";

// What an account's Quotas section, and a box's Account limits section, say
// (UX design §4, "Accounts"). The quota schemas stay the authority for
// values and defaults; the descriptors word them.

/** What the sections are read from: each type's definition and descriptors, by type name. */
export interface QuotaSectionsContext {
  readonly typeOf: (type: string) => ComponentType | undefined;
  readonly fieldsOf: (type: string) => TypeFields | undefined;
}

/** The context for every type of a registry and its descriptors. */
export function catalogContext(
  registry: ComponentRegistry,
  fields: FieldCatalog,
): QuotaSectionsContext {
  return {
    typeOf: (type) => registry.get(type),
    fieldsOf: (type) => fields.get(type),
  };
}

/** An account: its component ids, in the order they joined, and its stored quotas. */
export interface QuotaSectionsInput {
  readonly project: Project;
  readonly componentIds: readonly string[];
  /** The quotas the account stores, by type; none for the default account. */
  readonly quotas: Readonly<Record<string, AccountQuotas>>;
}

/**
 * One section for each type the account has members of that has account
 * limits, in the order each type's first member joined, each with a line
 * for each of the type's quotas.
 */
export function quotaSections(
  input: QuotaSectionsInput,
  context: QuotaSectionsContext,
): QuotaSection[] {
  const { project, componentIds, quotas } = input;
  const counts = new Map<string, number>();
  for (const id of componentIds) {
    const type = project.architecture.components.find((c) => c.id === id)?.type;
    if (type === undefined) continue;
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts].flatMap(([type, count]) => {
    const section = sectionOf({ type, count, stored: quotas[type] }, context);
    return section === undefined ? [] : [section];
  });
}

/** A type, how many of its components the account has, and the quotas it stores for it. */
interface SectionInput {
  readonly type: string;
  readonly count: number;
  readonly stored: AccountQuotas | undefined;
}

function sectionOf(
  { type, count, stored }: SectionInput,
  { typeOf, fieldsOf }: QuotaSectionsContext,
): QuotaSection | undefined {
  const definition = typeOf(type);
  const quotaFields = fieldsOf(type)?.quotaFields;
  if (definition?.declaresAccountLimits !== true) return undefined;
  if (quotaFields === undefined) return undefined;
  const defaults = definition.parseQuotas({});
  const lines = quotaFields.fields.map((field) =>
    lineOf(field, { defaults, stored: stored ?? {} }),
  );
  return {
    type,
    heading: sectionHeading({
      displayName: definition.displayName,
      count,
      noun: quotaFields,
    }),
    lines,
  };
}

/** What a section's heading names. */
interface SectionHeadingInput {
  readonly displayName: string;
  readonly count: number;
  readonly noun: QuotaFields;
}

/** "Lambda · 2 functions", "API Gateway · 1 API". */
export function sectionHeading({
  displayName,
  count,
  noun,
}: SectionHeadingInput): string {
  const word = count === 1 ? noun.memberNoun.one : noun.memberNoun.other;
  return `${displayName} · ${String(count)} ${word}`;
}

/** The defaults, and what an account stores. */
interface QuotaValues {
  readonly defaults: AccountQuotas;
  readonly stored: AccountQuotas;
}

function lineOf(
  field: NumberFieldDescriptor,
  { defaults, stored }: QuotaValues,
): QuotaLine {
  const defaultValue = valueAt(defaults, field.key);
  const value = Object.hasOwn(stored, field.key)
    ? valueAt(stored, field.key)
    : defaultValue;
  return {
    key: field.key,
    field,
    value,
    defaultValue,
    isDefault: value === defaultValue,
    valueText: quotaValueText(field, value),
    defaultText: quotaValueText(field, defaultValue),
  };
}

/** A quota's value with its unit: "1,000", "10,000/s". */
export function quotaValueText(
  field: NumberFieldDescriptor,
  value: unknown,
): string {
  const text = typeof value === "number" ? value.toLocaleString("en-US") : "?";
  return `${text}${field.unit ?? ""}`;
}

/** A component's type, and the account it's in. */
export interface AccountLimitsInput {
  readonly type: string;
  /** The account group it's in; undefined for the default account. */
  readonly account: GroupName | undefined;
  /** What that group stores, by type; none for the default account. */
  readonly quotas: Readonly<Record<string, AccountQuotas>>;
}

/**
 * A box's Account limits (UX design §4, "A box shows what it takes"): a line
 * for each quota of its type, "Concurrency 1,000 · shared in prod", or
 * "Concurrency 1,000" in the default account, which offers Change…. Empty
 * for a type with no account limits.
 */
export function accountLimitLines(
  input: AccountLimitsInput,
  context: QuotaSectionsContext,
): AccountLimitLine[] {
  const { type, account, quotas } = input;
  const section = sectionOf({ type, count: 1, stored: quotas[type] }, context);
  if (section === undefined) return [];
  return section.lines.map((line) => ({
    type,
    key: line.key,
    label: line.field.label,
    valueText: line.valueText,
    account,
    lead: accountLimitLead(line, account),
    text: accountLimitText(line, account),
  }));
}

/** The line's text up to the account's name, which the screen links: "Concurrency 1,000 · shared in ". */
export function accountLimitLead(
  line: QuotaLine,
  account: GroupName | undefined,
): string {
  const base = `${line.field.label} ${line.valueText}`;
  return account === undefined ? base : `${base} · shared in `;
}

/** "Concurrency 1,000 · shared in prod", or "Concurrency 1,000" in the default account. */
export function accountLimitText(
  line: QuotaLine,
  account: GroupName | undefined,
): string {
  return `${accountLimitLead(line, account)}${account?.name ?? ""}`;
}

/** What the box says under its limits in the default account. */
export const SHARED_IN_DEFAULT_ACCOUNT =
  "Shared in the default account, at AWS's default.";
