import { MIN_UNRESERVED_CONCURRENCY } from "../../domain/components/aws/lambda";
import type { Component } from "../../domain/model/project";
import { count } from "../run-analysis/number-format";
import { listOf } from "../shared/list-of";
import { valueAt } from "./config-value";

// What an account's Lambda functions reserve out of its concurrency, as the
// inspector words it (UX design §4, "Accounts": "Reserved concurrency").

/** A function, and what it reserves; undefined if it shares what's left. */
export interface FunctionReservation {
  readonly componentId: string;
  readonly name: string;
  readonly reserved: number | undefined;
}

/** An account's Lambda functions and the concurrency they split. */
export interface LambdaReservationsInput {
  /** The account's Lambda functions. */
  readonly members: readonly Component[];
  /** The account's concurrency quota. */
  readonly concurrency: number;
  /** The account's name, or "the default account". */
  readonly accountName: string;
}

/** What an account's Lambda functions reserve, and what that leaves. */
export interface LambdaReservations {
  readonly concurrency: number;
  readonly accountName: string;
  /** The functions that reserve some, in the account's order. */
  readonly reserving: readonly FunctionReservation[];
  /** The functions that share what's left. */
  readonly sharing: readonly FunctionReservation[];
  readonly reservedTotal: number;
  /** What the reservations leave; negative when they take more than the account has. */
  readonly leaves: number;
}

/** Reads each function's reservation, and splits the account's concurrency. */
export function lambdaReservations(
  input: LambdaReservationsInput,
): LambdaReservations {
  const { members, concurrency, accountName } = input;
  const all = members.map(reservationOf);
  const reserving = all.filter((m) => m.reserved !== undefined);
  const sharing = all.filter((m) => m.reserved === undefined);
  const reservedTotal = reserving.reduce(
    (sum, m) => sum + (m.reserved ?? 0),
    0,
  );
  return {
    concurrency,
    accountName,
    reserving,
    sharing,
    reservedTotal,
    leaves: concurrency - reservedTotal,
  };
}

function reservationOf(component: Component): FunctionReservation {
  const value = valueAt(component.config, "reservedConcurrency");
  return {
    componentId: component.id,
    name: component.name,
    reserved: typeof value === "number" ? value : undefined,
  };
}

/** Whether the reservations take more than AWS lets an account reserve. */
export function overReserves(reservations: LambdaReservations): boolean {
  const { concurrency, reservedTotal } = reservations;
  return reservedTotal > Math.max(0, concurrency - MIN_UNRESERVED_CONCURRENCY);
}

/** What `leaves` says, never below zero. */
function leftText(reservations: LambdaReservations): string {
  return count(Math.max(0, reservations.leaves));
}

/** "fn-a and fn-b", or "4 functions" past three. */
function namesText(names: readonly string[]): string {
  return names.length > 3 ? `${String(names.length)} functions` : listOf(names);
}

/**
 * The line under a function's Reserved concurrency field: "Leaves 900 of
 * prod's 1,000 for its other function." Undefined for a function that
 * reserves none, and while the account reserves too much (the problem is
 * shown instead).
 */
export function leavesNote(
  reservations: LambdaReservations,
  componentId: string,
): string | undefined {
  const mine = reservations.reserving.some(
    (m) => m.componentId === componentId,
  );
  if (!mine || overReserves(reservations)) return undefined;
  const { accountName, concurrency, sharing } = reservations;
  const who = OTHERS[Math.min(sharing.length, OTHERS.length - 1)];
  return `Leaves ${leftText(reservations)} of ${accountName}'s ${count(concurrency)} for ${who ?? ""}.`;
}

/** Who gets what's left, by how many functions share it (none, one, more). */
const OTHERS = [
  "the account's other functions",
  "its other function",
  "its other functions",
] as const;

/** A box's Concurrency line, in the three parts the screen draws; the name is a link when `linked`. */
export interface ConcurrencyLine {
  readonly lead: string;
  /** Whether the account's name follows the lead, as a link. */
  readonly linked: boolean;
  readonly tail: string;
}

/**
 * A Lambda function's Concurrency line in its Account limits: its own
 * reservation, or what it shares. Undefined where the plain "Concurrency
 * 1,000 · shared in prod" says it: no function in the account reserves.
 */
export function concurrencyLine(
  reservations: LambdaReservations,
  componentId: string,
): ConcurrencyLine | undefined {
  const { reserving, concurrency } = reservations;
  if (reserving.length === 0) return undefined;
  const mine = reserving.find((m) => m.componentId === componentId);
  if (mine?.reserved !== undefined) {
    return line({
      lead: `Concurrency: its own ${count(mine.reserved)}, reserved out of `,
      tail: `'s ${count(concurrency)}`,
      reservations,
    });
  }
  return line({
    lead: "Concurrency: shares what ",
    tail: ` leaves unreserved, ${leftText(reservations)} of ${count(concurrency)}`,
    reservations,
  });
}

/** The name `runIssueNames` gives the implicit account. */
export const DEFAULT_ACCOUNT_NAME = "the default account";

interface LineInput {
  readonly lead: string;
  readonly tail: string;
  readonly reservations: LambdaReservations;
}

/** The line, with the account's name in it as a link, or as plain text for the default account. */
function line({ lead, tail, reservations }: LineInput): ConcurrencyLine {
  const { accountName } = reservations;
  if (accountName === DEFAULT_ACCOUNT_NAME) {
    return { lead: `${lead}${accountName}${tail}`, linked: false, tail: "" };
  }
  return { lead, linked: true, tail };
}

/**
 * What an account's Lambda section says under its Concurrency quota:
 * "Reserved: fn-authorizer 100. Leaves 900 for fn-orders.", or "None
 * reserved: fn-authorizer and fn-orders share all 1,000."
 */
export function accountReservationsText(
  reservations: LambdaReservations,
): string {
  const { reserving, sharing, concurrency } = reservations;
  if (reserving.length === 0) {
    const names = namesText(sharing.map((m) => m.name));
    const verb = sharing.length === 1 ? "shares" : "share";
    return `None reserved: ${names} ${verb} all ${count(concurrency)}.`;
  }
  const reserved = `Reserved: ${reservedText(reservations)}.`;
  if (overReserves(reservations)) return reserved;
  const left = leftText(reservations);
  if (sharing.length === 0) return `${reserved} Leaves ${left} unreserved.`;
  return `${reserved} Leaves ${left} for ${namesText(sharing.map((m) => m.name))}.`;
}

/** "fn-a 100 and fn-b 50", or "4 functions, 450 in all" past three. */
function reservedText(reservations: LambdaReservations): string {
  const { reserving, reservedTotal } = reservations;
  if (reserving.length > 3) {
    return `${String(reserving.length)} functions, ${count(reservedTotal)} in all`;
  }
  return listOf(reserving.map((m) => `${m.name} ${count(m.reserved ?? 0)}`));
}
