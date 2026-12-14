import { createContext } from "react";

/**
 * How a sentence's account names select their accounts. An account the
 * project no longer has isn't selectable: the sentence is worded from the
 * run's copy of the project (ADR-0018).
 */
export interface AccountLinks {
  /** Whether the project still has the account. */
  readonly has: (accountId: string) => boolean;
  /** Selects the account, the default account for the implicit one. */
  readonly select: (accountId: string) => void;
}

/**
 * The links in force for the sentences below. Undefined where an account's
 * name can't be a button, such as inside one: it reads as plain text.
 */
export const AccountLinksContext = createContext<AccountLinks | undefined>(
  undefined,
);
