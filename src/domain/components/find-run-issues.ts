import { findWorkloadIssues } from "../model/find-workload-issues";
import type { Project } from "../model/project";
import {
  accountsWithMembers,
  membersByType,
  type AccountMembers,
} from "../model/accounts-with-members";
import type { Component } from "../model/project";
import type {
  AccountIssue,
  OverReservedIssue,
  StepIssue,
  WorkloadIssue,
} from "../model/run-issue";
import type { IssuePath } from "../model/validation-issue";
import type { ComponentRegistry } from "./component-registry";
import { edgeTargetsOf, findStepIssues } from "./find-step-issues";

/** A project's run issues, by what they belong to. */
export interface RunIssues {
  /** Each workflow's step issues, by workflow ID; empty for a sound one. */
  readonly workflows: ReadonlyMap<string, readonly StepIssue[]>;
  /** Each workload's own issues, by workload ID; empty for a sound one. */
  readonly workloads: ReadonlyMap<string, readonly WorkloadIssue[]>;
  /**
   * Each account's issues, by account ID: a group's, or the implicit
   * account's. Only accounts that have one are in it.
   */
  readonly accounts: ReadonlyMap<string, readonly AccountIssue[]>;
}

/**
 * The problems in a project's workflows, workloads, and accounts that stop a
 * run but not a save (ADR-0019, decision 2; ADR-0027 decision 5.3). A
 * workload can run when it has none, nor do the workflows in its mix, and
 * no account has one; `application/run-checks/` puts the
 * two together. Assumes the architecture passes `findArchitectureIssues`.
 */
export function findRunIssues(
  project: Project,
  registry: ComponentRegistry,
): RunIssues {
  const { components, edges } = project.architecture;
  const context = {
    components: new Map(components.map((c) => [c.id, c])),
    edgeTargets: edgeTargetsOf(edges),
    registry,
  };
  const workflows = project.workflows.map((workflow, index) => {
    const at = { workflow, path: ["workflows", index] };
    return [workflow.id, findStepIssues(at, context)] as const;
  });
  const workflowIds = new Set(project.workflows.map((w) => w.id));
  const workloads = project.workloads.map((workload, index) => {
    const at = { workload, path: ["workloads", index] };
    return [workload.id, findWorkloadIssues(at, { workflowIds })] as const;
  });
  return {
    workflows: new Map(workflows),
    workloads: new Map(workloads),
    accounts: findAccountIssues(project, registry),
  };
}

/** To an account group, or to the components when it's the implicit account. */
function accountPath(project: Project, accountId: string): IssuePath {
  const index = project.architecture.accountGroups.findIndex(
    (g) => g.id === accountId,
  );
  return index < 0
    ? ["architecture", "components"]
    : ["architecture", "accountGroups", index];
}

/** Each account's issues, by account ID; accounts without any are left out. */
function findAccountIssues(
  project: Project,
  registry: ComponentRegistry,
): Map<string, AccountIssue[]> {
  const found = new Map<string, AccountIssue[]>();
  for (const account of accountsWithMembers(project.architecture)) {
    const path = accountPath(project, account.accountId);
    const issues = [...membersByType(account.components)].flatMap(
      ([componentType, members]) =>
        overReservedIssues(registry, { account, componentType, members, path }),
    );
    if (issues.length > 0) found.set(account.accountId, issues);
  }
  return found;
}

/** One account's members of one type, and where to point an issue. */
interface OverReservedInput {
  readonly account: AccountMembers;
  readonly componentType: string;
  readonly members: readonly Component[];
  readonly path: IssuePath;
}

/** The account's over-reservation of the type, if its members make one. */
function overReservedIssues(
  registry: ComponentRegistry,
  { account, componentType, members, path }: OverReservedInput,
): OverReservedIssue[] {
  const over = registry.get(componentType)?.findOverReservation(
    account.quotas[componentType] ?? {},
    members.map((m) => m.config),
  );
  if (over === undefined) return [];
  const { accountId } = account;
  return [{ kind: "over-reserved", path, accountId, componentType, ...over }];
}
