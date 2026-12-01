import type { AccountGroup, AccountQuotas, Project } from "../model/project";
import type { IssuePath, ValidationIssue } from "../model/validation-issue";
import type { ComponentRegistry, ComponentType } from "./component-registry";

/**
 * Checks each account group's quotas against the registry (ADR-0027
 * decision 4.2): every type it sets quotas for declares account limits,
 * the group has a component of that type, and the quotas fit the type's
 * schema. So a group holds quotas only for types it has members of, and
 * the commands drop a type's quotas with its last member.
 */
export function validateAccountQuotas(
  project: Project,
  registry: ComponentRegistry,
): ValidationIssue[] {
  const { components, accountGroups } = project.architecture;
  const typeOf = new Map(components.map((c) => [c.id, c.type]));
  return accountGroups.flatMap((group, index) =>
    Object.entries(group.quotas).flatMap(([type, quotas]) =>
      quotaIssues(
        { group, type, quotas },
        {
          registry,
          typeOf,
          path: ["architecture", "accountGroups", index, "quotas", type],
        },
      ),
    ),
  );
}

/** One group's quotas for one type. */
interface QuotasInput {
  readonly group: AccountGroup;
  readonly type: string;
  readonly quotas: AccountQuotas;
}

/** What checking one type's quotas needs, and where they are. */
interface QuotasContext {
  readonly registry: ComponentRegistry;
  /** Each component's type, by its ID. */
  readonly typeOf: ReadonlyMap<string, string>;
  readonly path: IssuePath;
}

function quotaIssues(
  input: QuotasInput,
  context: QuotasContext,
): ValidationIssue[] {
  const { path } = context;
  const type = context.registry.get(input.type);
  const message = setProblem(input, { ...context, type });
  if (message !== undefined) return [{ path, message }];
  return (type?.checkQuotas(input.quotas) ?? []).map((issue) => ({
    path: [...path, ...issue.path],
    message: issue.message,
  }));
}

/** The context, with the type the quotas are for, if it's registered. */
interface SetContext extends QuotasContext {
  readonly type: ComponentType | undefined;
}

/** Why the group can't set quotas for this type at all, if it can't. */
function setProblem(
  { group, type: typeName }: QuotasInput,
  { type, typeOf }: SetContext,
): string | undefined {
  if (type === undefined) return `Unknown component type "${typeName}".`;
  if (!type.declaresAccountLimits) {
    return `${type.displayName} has no account-level limits, so an account group can't set quotas for it.`;
  }
  const hasMember = group.componentIds.some(
    (id) => typeOf.get(id) === typeName,
  );
  if (hasMember) return undefined;
  return `Account group "${group.id}" has no ${type.displayName} component, so it can't set quotas for it.`;
}
