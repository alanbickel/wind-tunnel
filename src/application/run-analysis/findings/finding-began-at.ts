import type {
  AuthorizerFailedStatement,
  FailedThroughAuthorizerStatement,
} from "./detectors/failed-requests-phrases";
import type { Finding } from "./finding";
import type { Statement } from "./phrase";

/** A statement that names an authorizer's refusal, and the component that made it. */
export function isAuthorizerFailedStatement(
  statement: Statement,
): statement is AuthorizerFailedStatement {
  return statement.kind === "authorizer-failed";
}

/**
 * The component where a finding began, when that isn't the component it's
 * keyed to: the component that refused a failed authorizer, which the
 * finding at the calling component names in its summary. A finding that
 * began where it was counted has none.
 */
export function beganAtOfFinding({
  summary,
}: Pick<Finding, "summary">): string | undefined {
  if (!isAuthorizerFailedStatement(summary)) return undefined;
  return summary.cause.componentId;
}

/** What a calling component's part of the run says of a failed authorizer. */
export interface ThroughAuthorizer {
  /** The finding that counted the failures. */
  readonly finding: Finding;
  /** The sentence: how many failed through the authorizer, and what refused. */
  readonly statement: FailedThroughAuthorizerStatement;
}

/**
 * The finding's failures through its authorizer, as its component's part of
 * the run words them; undefined for a finding that isn't one.
 */
export function throughAuthorizerOf(
  finding: Finding,
): ThroughAuthorizer | undefined {
  const { summary } = finding;
  if (!isAuthorizerFailedStatement(summary)) return undefined;
  const statement: FailedThroughAuthorizerStatement = {
    kind: "failed-through-authorizer",
    failed: summary.failed,
    cause: summary.cause,
  };
  return { finding, statement };
}
