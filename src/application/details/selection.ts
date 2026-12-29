import type { FindingKey } from "../run-analysis/findings/finding";
import type { FindingAccounts } from "../run-analysis/findings/finding-accounts";

/**
 * What the user has selected on a project screen (UX design §4.1). The
 * screen holds one selection or none; it isn't saved with the project.
 */
export type Selection =
  | ComponentSelection
  | EdgeSelection
  | GroupSelection
  | DefaultAccountSelection
  | WorkflowSelection
  | StepSelection
  | WorkloadSelection
  | NewWorkflowSelection
  | RunSelection
  | FindingSelection;

/** A component, by its id. */
export interface ComponentSelection {
  readonly kind: "component";
  readonly componentId: string;
}

/** An edge, by its id. */
export interface EdgeSelection {
  readonly kind: "edge";
  readonly edgeId: string;
}

/**
 * A group, by its id: a visual group, from the record's layout, or an
 * account, from the architecture's account groups (ADR-0026). Group ids are
 * unique across both, so one kind of selection covers both; `findGroup`
 * says which it is.
 */
export interface GroupSelection {
  readonly kind: "group";
  readonly groupId: string;
}

/**
 * The default account (the implicit account): every component in no
 * account. It has no id, since it isn't stored, and is always there to
 * select, even when no component is in it.
 */
export interface DefaultAccountSelection {
  readonly kind: "default-account";
}

/** A workflow, by its id. */
export interface WorkflowSelection {
  readonly kind: "workflow";
  readonly workflowId: string;
}

/** A workload, by its id. */
export interface WorkloadSelection {
  readonly kind: "workload";
  readonly workloadId: string;
}

/**
 * A step, by its id, and the workflow it's in. A step's id is unique in
 * the project (ADR-0020); the workflow says whose outline shows it.
 */
export interface StepSelection {
  readonly kind: "step";
  readonly workflowId: string;
  readonly stepId: string;
}

/**
 * A workflow being made, which isn't in the project yet: it has a name and
 * a first step, and is saved once the step has a component and an action.
 * Selecting anything else drops it, so no half-made workflow is stored.
 */
export interface NewWorkflowSelection {
  readonly kind: "new-workflow";
}

/**
 * The run on screen: there's one, the latest, so it needs no id, and a new
 * run replaces it. It has no Details: the inspector shows the run's
 * explanation. Only a run's own controls select it, so there's no run
 * selection before the first run (UX design §5's limit "no run").
 */
export interface RunSelection {
  readonly kind: "run";
}

/**
 * A finding of the run on screen, by its key. Unlike the others it has no
 * Details: it marks its component on the diagram, and the inspector shows
 * the run's explanation, with the finding marked. The finding is worded from the run's copy of the
 * project (ADR-0018), so its component may be gone from the project.
 */
export interface FindingSelection {
  readonly kind: "finding";
  readonly key: FindingKey;
  /** The accounts it's at, and the members it names, if its limit is an account's. */
  readonly accounts: FindingAccounts;
  /**
   * The component the failure began at, when it isn't `key`'s: the one that
   * refused a failed authorizer, marked with the arrows from the caller to it.
   */
  readonly beganAt?: string;
}
