import type { StoragePersistence } from "../../application/ports/storage-persistence";
import type { CheckWorkflows } from "../../application/use-cases/check-workflows";
import type { CheckAccounts } from "../../application/use-cases/check-accounts";
import type { CheckWorkloads } from "../../application/use-cases/check-workloads";
import type { CreateBlankProject } from "../../application/use-cases/create-blank-project";
import type { CreateProjectFromTemplate } from "../../application/use-cases/create-project-from-template";
import type { DescribeSelection } from "../../application/use-cases/describe-selection";
import type { DeleteProject } from "../../application/use-cases/delete-project";
import type { ListComponentTypes } from "../../application/use-cases/list-component-types";
import type { ListProjects } from "../../application/use-cases/list-projects";
import type { ListTemplates } from "../../application/use-cases/list-templates";
import type { NameComponents } from "../../application/use-cases/name-components";
import type { NewComponent } from "../../application/use-cases/new-component";
import type { NewEdge } from "../../application/use-cases/new-edge";
import type { NewAccountGroup } from "../../application/use-cases/new-account-group";
import type { NewAccountOfDefault } from "../../application/use-cases/new-account-of-default";
import type { SetAccountQuota } from "../../application/use-cases/set-account-quota";
import type { NewGroup } from "../../application/use-cases/new-group";
import type { ChangeStep } from "../../application/use-cases/change-step";
import type { NewCall } from "../../application/use-cases/new-call";
import type { NewWorkflow } from "../../application/use-cases/new-workflow";
import type { NewWorkload } from "../../application/use-cases/new-workload";
import type { OpenProject } from "../../application/use-cases/open-project";
import type { RunSimulation } from "../../application/use-cases/run-simulation";
import type { SaveProject } from "../../application/use-cases/save-project";
import type { SetCacheSetting } from "../../application/use-cases/set-cache-setting";
import type { SetStepSetting } from "../../application/use-cases/set-step-setting";
import type { AuthorizerEdits } from "../../application/use-cases/authorizer-edits";

/**
 * A use case as a component sees it: only `execute`. A class with private
 * fields accepts only its own instances, so typing the role this way lets a
 * test hand in a plain object instead (ADR-0009).
 */
export type UseCase<T extends UseCaseShape> = Pick<T, "execute">;

/** `DescribeSelection` as a component sees it: its public methods, for the same reason. */
export type DescribeSelectionUseCase = Pick<
  DescribeSelection,
  "execute" | "callNumbers" | "boxProblems"
>;

/** `AuthorizerEdits` as a component sees it: its public methods, for the same reason. */
export type AuthorizerEditsUseCase = Pick<
  AuthorizerEdits,
  "choices" | "add" | "makeAuthorizer" | "makeOrdinaryCall" | "removeCache"
>;

interface UseCaseShape {
  execute: unknown;
}

/**
 * Everything the UI calls, built by the composition root (`main.tsx`) and
 * read with `useUseCases`.
 */
export interface UseCases {
  readonly listProjects: UseCase<ListProjects>;
  readonly listTemplates: UseCase<ListTemplates>;
  readonly createProjectFromTemplate: UseCase<CreateProjectFromTemplate>;
  readonly createBlankProject: UseCase<CreateBlankProject>;
  readonly openProject: UseCase<OpenProject>;
  readonly saveProject: UseCase<SaveProject>;
  readonly deleteProject: UseCase<DeleteProject>;
  readonly runSimulation: UseCase<RunSimulation>;
  /** Not one `execute`: also the call numbers the canvas draws on a workflow's arrows. */
  readonly describeSelection: DescribeSelectionUseCase;
  readonly nameComponents: UseCase<NameComponents>;
  readonly checkWorkloads: UseCase<CheckWorkloads>;
  readonly checkAccounts: UseCase<CheckAccounts>;
  readonly checkWorkflows: UseCase<CheckWorkflows>;
  readonly listComponentTypes: UseCase<ListComponentTypes>;
  readonly newComponent: UseCase<NewComponent>;
  readonly newCall: UseCase<NewCall>;
  readonly changeStep: UseCase<ChangeStep>;
  readonly setStepSetting: UseCase<SetStepSetting>;
  readonly setCacheSetting: UseCase<SetCacheSetting>;
  /** Not one `execute` but a command per change, and the choices to offer. */
  readonly authorizerEdits: AuthorizerEditsUseCase;
  readonly newEdge: UseCase<NewEdge>;
  readonly newWorkflow: UseCase<NewWorkflow>;
  readonly newWorkload: UseCase<NewWorkload>;
  readonly newGroup: UseCase<NewGroup>;
  readonly newAccountGroup: UseCase<NewAccountGroup>;
  readonly newAccountOfDefault: UseCase<NewAccountOfDefault>;
  readonly setAccountQuota: UseCase<SetAccountQuota>;
  /**
   * The one port the UI calls directly: when to ask for persistent storage
   * is a UI decision (after the first project is created), not a use case.
   */
  readonly storagePersistence: StoragePersistence;
}
