import {
  IMPLICIT_ACCOUNT_ID,
  type AccountGroup,
  type Architecture,
} from "./project";
import type { IssuePath, ValidationIssue } from "./validation-issue";

/**
 * Checks the account groups' rules that don't depend on component types
 * (ADR-0026 decision 1, ADR-0027): each group lists at least one
 * component, every component it lists exists, no component is in two
 * groups, or twice in one, and no group has the implicit account's ID. Their quotas depend on types, so
 * `validateAccountQuotas` checks them. `validateArchitecture` runs this,
 * and checks the groups' IDs are unique with the rest.
 */
export function validateAccountGroups(
  architecture: Architecture,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const context: MemberContext = {
    componentIds: new Set(architecture.components.map((c) => c.id)),
    groupOf: new Map<string, AccountGroup>(),
    issues,
  };
  architecture.accountGroups.forEach((group, index) => {
    const path = ["architecture", "accountGroups", index, "componentIds"];
    checkMembers({ group, path }, context);
  });
  return issues;
}

/** One group, and the path to its list of components. */
interface GroupInput {
  readonly group: AccountGroup;
  readonly path: IssuePath;
}

/** What the walk over every group's members needs. */
interface MemberContext {
  readonly componentIds: ReadonlySet<string>;
  /** The group each component seen so far is in. */
  readonly groupOf: Map<string, AccountGroup>;
  readonly issues: ValidationIssue[];
}

function checkMembers(
  { group, path }: GroupInput,
  context: MemberContext,
): void {
  const { issues } = context;
  if (group.id === IMPLICIT_ACCOUNT_ID) {
    issues.push({
      path: [...path.slice(0, -1), "id"],
      message: `Account group ID "${group.id}" is the implicit account's.`,
    });
  }
  if (group.componentIds.length === 0) {
    issues.push({
      path,
      message: `Account group "${group.id}" has no components.`,
    });
  }
  group.componentIds.forEach((componentId, index) => {
    const at = { group, path: [...path, index] };
    const message = memberProblem({ ...at, componentId }, context);
    if (message !== undefined) issues.push({ path: at.path, message });
    context.groupOf.set(componentId, group);
  });
}

/** One component a group lists, and where. */
interface MemberInput extends GroupInput {
  readonly componentId: string;
}

/** What's wrong with one listed component, if anything. */
function memberProblem(
  { group, componentId }: MemberInput,
  { componentIds, groupOf }: MemberContext,
): string | undefined {
  if (!componentIds.has(componentId)) {
    return `Account group "${group.id}" lists unknown component "${componentId}".`;
  }
  const earlier = groupOf.get(componentId);
  if (earlier === undefined) return undefined;
  return `Component "${componentId}" is already in account group "${earlier.id}".`;
}
