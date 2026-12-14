import {
  handleKind,
  type KindHandlers,
} from "../../../domain/shared/kind-handlers";
import type { AccountMember } from "./account-members";
import type {
  AccountBucketRanOutStatement,
  AccountLimitHeldAllStatement,
} from "./detectors/limit-refused-phrases";
import type { LimitPeakedAfterStatement } from "./detectors/recovery-phrases";
import type { Finding } from "./finding";
import type { Statement } from "./phrase";

/** What a finding at an account's limit names besides its component. */
export interface FindingAccounts {
  /** The accounts whose limits the finding is at, each once. */
  readonly accountIds: readonly string[];
  /** The members the finding names, each once. */
  readonly memberIds: readonly string[];
}

/** The statements that can name an account's limit. */
type AccountStatement =
  | AccountLimitHeldAllStatement
  | AccountBucketRanOutStatement
  | LimitPeakedAfterStatement;

const NONE: FindingAccounts = { accountIds: [], memberIds: [] };

function atAccount(
  accountId: string,
  members: readonly AccountMember[],
): FindingAccounts {
  return {
    accountIds: [accountId],
    memberIds: members.map((m) => m.componentId),
  };
}

/** What each statement that can name an account's limit names. */
const ACCOUNTS_OF: KindHandlers<AccountStatement, FindingAccounts> = {
  "account-limit-held-all": (s) => atAccount(s.account.accountId, s.members),
  "account-bucket-ran-out": (s) => atAccount(s.account.accountId, s.members),
  "limit-peaked-after": (s) =>
    s.account === undefined ? NONE : atAccount(s.account.accountId, []),
};

function isAccountStatement(
  statement: Statement,
): statement is AccountStatement {
  return Object.hasOwn(ACCOUNTS_OF, statement.kind);
}

/**
 * The accounts a finding is at, and the members it names, read from its
 * statements. A finding at no account's limit has neither.
 */
export function accountsOfFinding({
  summary,
  reasons,
}: Pick<Finding, "summary" | "reasons">): FindingAccounts {
  const named = [summary, ...reasons]
    .filter(isAccountStatement)
    .map((s) => handleKind(ACCOUNTS_OF, s));
  return {
    accountIds: [...new Set(named.flatMap((n) => n.accountIds))],
    memberIds: [...new Set(named.flatMap((n) => n.memberIds))],
  };
}
