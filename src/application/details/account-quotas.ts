import type {
  ComponentRegistry,
  ComponentType,
} from "../../domain/components/component-registry";
import type {
  AccountQuotas,
  Component,
  Project,
} from "../../domain/model/project";
import type { AccountIssueView } from "../run-checks/account-issue-views";
import { valueAt } from "./config-value";
import {
  accountReservationsText,
  concurrencyLine,
  lambdaReservations,
  type LambdaReservations,
} from "./lambda-reservations";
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
  /** What its members do with its quotas; left out, the lines say nothing of it. */
  readonly sharing?: AccountSharing;
}

/**
 * An account's members and its run issues, which say what they do with a
 * quota they share: how much of it each reserves, and whether they reserve
 * too much.
 */
export interface AccountSharing {
  readonly accountId: string;
  /** Its group's name, or "the default account". */
  readonly accountName: string;
  /** Its components, of every type. */
  readonly members: readonly Component[];
  /** The project's account issues; the account's own are picked out. */
  readonly issues: readonly AccountIssueView[];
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
  const { project, componentIds, quotas, sharing } = input;
  const counts = new Map<string, number>();
  for (const id of componentIds) {
    const type = project.architecture.components.find((c) => c.id === id)?.type;
    if (type === undefined) continue;
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts].flatMap(([type, count]) => {
    const stored = quotas[type];
    const section = sectionOf({ type, count, stored, sharing }, context);
    return section === undefined ? [] : [section];
  });
}

/** A type, how many of its components the account has, and the quotas it stores for it. */
interface SectionInput {
  readonly type: string;
  readonly count: number;
  readonly stored: AccountQuotas | undefined;
  readonly sharing?: AccountSharing | undefined;
}

function sectionOf(
  { type, count, stored, sharing }: SectionInput,
  { typeOf, fieldsOf }: QuotaSectionsContext,
): QuotaSection | undefined {
  const definition = typeOf(type);
  const quotaFields = fieldsOf(type)?.quotaFields;
  if (definition?.declaresAccountLimits !== true) return undefined;
  if (quotaFields === undefined) return undefined;
  const defaults = definition.parseQuotas({});
  const lines = quotaFields.fields.map((field) =>
    notedLine(lineOf(field, { defaults, stored: stored ?? {} }), {
      type,
      sharing,
    }),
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

/** A quota line, and whose it is. */
interface NotedLineInput {
  readonly type: string;
  readonly sharing: AccountSharing | undefined;
}

/**
 * The line with what its members do with it, where they reserve some of it:
 * a Lambda account's Concurrency says what its functions reserve and leave,
 * and carries its over-reservation, if it has one.
 */
function notedLine(
  line: QuotaLine,
  { type, sharing }: NotedLineInput,
): QuotaLine {
  const reservations = reservationsOf({ type, key: line.key, sharing }, line);
  if (reservations === undefined || sharing === undefined) return line;
  const issue = sharing.issues.find(
    (i) => i.accountId === sharing.accountId && i.componentType === type,
  );
  return {
    ...line,
    note: accountReservationsText(reservations),
    issue,
  };
}

/** The type, quota, and account whose reservations a line may carry. */
interface ReservationsOfInput {
  readonly type: string;
  readonly key: string;
  readonly sharing: AccountSharing | undefined;
}

/**
 * What the account's Lambda functions reserve out of a Concurrency line's
 * value; undefined for any other quota, or an account that isn't known.
 */
function reservationsOf(
  { type, key, sharing }: ReservationsOfInput,
  line: QuotaLine,
): LambdaReservations | undefined {
  if (type !== "lambda" || key !== "concurrency") return undefined;
  if (sharing === undefined || typeof line.value !== "number") return undefined;
  return lambdaReservations({
    members: sharing.members.filter((m) => m.type === type),
    concurrency: line.value,
    accountName: sharing.accountName,
  });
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
  /**
   * The box's id and its account's members, to say what it reserves; left
   * out, the lines say nothing of reservations.
   */
  readonly reserving?: BoxSharing;
}

/** A box, and the account it shares its limits in. */
export interface BoxSharing extends AccountSharing {
  readonly componentId: string;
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
  const { type, account, quotas, reserving } = input;
  const stored = quotas[type];
  const section = sectionOf({ type, count: 1, stored }, context);
  if (section === undefined) return [];
  return section.lines.map((line) => {
    const own = ownConcurrencyLine({ type, line, reserving }, account);
    return {
      type,
      key: line.key,
      label: line.field.label,
      valueText: line.valueText,
      account,
      lead: own?.lead ?? accountLimitLead(line, account),
      tail: own?.tail ?? "",
      text: own
        ? `${own.lead}${own.linkText}${own.tail}`
        : accountLimitText(line, account),
    };
  });
}

/** One box's line, its quota, and its type. */
interface OwnLineInput {
  readonly type: string;
  readonly line: QuotaLine;
  readonly reserving: BoxSharing | undefined;
}

/** A Concurrency line in words of the box's own reservation, with the link's text. */
interface OwnLine {
  readonly lead: string;
  readonly tail: string;
  /** What the link says: the account's name for a named account, nothing for the default. */
  readonly linkText: string;
}

/**
 * How a Lambda function's Concurrency line reads when some function in its
 * account reserves: "its own 100, reserved out of prod's 1,000", or "shares
 * what prod leaves unreserved, 900 of 1,000". Undefined otherwise.
 */
function ownConcurrencyLine(
  { type, line, reserving }: OwnLineInput,
  account: GroupName | undefined,
): OwnLine | undefined {
  if (reserving === undefined) return undefined;
  const reservations = reservationsOf(
    { type, key: line.key, sharing: reserving },
    line,
  );
  if (reservations === undefined) return undefined;
  const words = concurrencyLine(reservations, reserving.componentId);
  if (words === undefined) return undefined;
  return {
    lead: words.lead,
    tail: words.tail,
    linkText: account?.name ?? "",
  };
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
