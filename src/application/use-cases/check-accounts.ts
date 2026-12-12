import type { ComponentRegistry } from "../../domain/components/component-registry";
import type { Project } from "../../domain/model/project";
import {
  accountIssueViews,
  type AccountIssueView,
} from "../run-checks/account-issue-views";

export interface CheckAccountsDependencies {
  /** Each type's account limits, and display names for messages. */
  readonly registry: ComponentRegistry;
}

/** The project whose accounts to check. */
export interface CheckAccountsInput {
  /** An opened project, so its architecture is valid. */
  readonly project: Project;
}

/**
 * The problems on a project's accounts that stop every run but not a save,
 * such as functions that reserve more concurrency than the account has to
 * give (ADR-0027 decision 5.3): for the account's band, the Overview, and
 * the reason beside Run.
 */
export class CheckAccounts {
  private readonly deps: CheckAccountsDependencies;

  constructor(deps: CheckAccountsDependencies) {
    this.deps = deps;
  }

  execute({ project }: CheckAccountsInput): AccountIssueView[] {
    return accountIssueViews({ project, registry: this.deps.registry });
  }
}
