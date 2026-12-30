import type { ComponentRegistry } from "../../domain/components/component-registry";
import type { Project, Step } from "../../domain/model/project";
import {
  handleKind,
  type KindHandlers,
} from "../../domain/shared/kind-handlers";
import { boxProblemsOf, type BoxProblem } from "../details/box-problems";
import { callNumbersOf, type EdgeCallNumbers } from "../details/call-numbers";
import { componentDetails } from "../details/component-details";
import type {
  Details,
  SettingDetails,
  WorkflowDetails,
} from "../details/details";
import { edgeDetails } from "../details/edge-details";
import type { FieldCatalog } from "../details/field-descriptor";
import { groupDetails } from "../details/group-details";
import {
  accountDetails,
  defaultAccountDetails,
} from "../details/account-details";
import {
  catalogContext,
  type QuotaSectionsContext,
} from "../details/account-quotas";
import { findGroup } from "../edits/find-group";
import type { Layout } from "../ports/project-record";
import { requestSettingDetails } from "../details/request-setting-details";
import { findStep } from "../edits/step-search";
import type { Selection } from "../details/selection";
import { stepDetails } from "../details/step-details";
import { workflowDetails } from "../details/workflow-details";
import {
  accountIssueViews,
  type AccountIssueView,
} from "../run-checks/account-issue-views";
import {
  workflowRunChecks,
  type WorkflowRunCheck,
} from "../run-checks/workflow-run-checks";
import { workloadRunCheck } from "../run-checks/workload-run-checks";
import { workloadDetails } from "../details/workload-details";

export interface DescribeSelectionDependencies {
  /** Each type's display name and default config, and what a step's issues are checked against. */
  readonly registry: ComponentRegistry;
  /** Each type's setting descriptors. */
  readonly fields: FieldCatalog;
}

/** The selection to describe, in the project it was made in. */
export interface DescribeSelectionInput {
  readonly project: Project;
  /**
   * The record's layout, beside the project: a group is described from
   * its visual groups, and a component says which one it's in.
   */
  readonly layout: Layout;
  readonly selection: Selection;
}

/**
 * What the Details tab shows for a selection (UX design §4.1): for a
 * component or an edge, its settings, with their labels, units, help, and
 * defaults, what an editor needs, and what calls it; an edge's defaults are
 * its caller type's, and a component says which visual group it's in. For
 * a group, its name, its components, and the ones it can add (§4,
 * "Groups"). For a workflow, its outline, each step with its run
 * issues, and the workloads that use it, with its share of each. For a
 * step, its line of that outline, and how a request reaches it.
 * For a workload, its values, its mix with shares, and its profile, each
 * issue on its row. Undefined if the project has no such item, or for a new workflow, which
 * isn't an item yet, or for a finding, which has no Details.
 */
export class DescribeSelection {
  private readonly deps: DescribeSelectionDependencies;

  constructor(deps: DescribeSelectionDependencies) {
    this.deps = deps;
  }

  execute(input: DescribeSelectionInput): Details | undefined {
    return handleKind(this.describers(input), input.selection);
  }

  /**
   * The call numbers a workflow's arrows carry, with their authorizer and
   * cache marks: the UI can't reach the registry that says which is which.
   */
  callNumbers(
    project: Project,
    selection: Selection | undefined,
  ): EdgeCallNumbers[] {
    return callNumbersOf({ project, registry: this.deps.registry }, selection);
  }

  /**
   * The ▲ marks on the boxes of the selected workflow's steps that have a
   * problem and no arrow to show it on.
   */
  boxProblems(
    project: Project,
    selection: Selection | undefined,
  ): BoxProblem[] {
    return boxProblemsOf({ project, registry: this.deps.registry }, selection);
  }

  private describers({
    project,
    layout,
  }: DescribeSelectionInput): KindHandlers<Selection, Details | undefined> {
    const { registry } = this.deps;
    return {
      component: ({ componentId }) =>
        this.describeComponent({ project, layout, id: componentId }),
      edge: ({ edgeId }) => this.describeEdge({ project, id: edgeId }),
      group: ({ groupId }) =>
        this.describeGroup({ project, layout, id: groupId }),
      "default-account": () => this.describeDefaultAccount(project),
      workflow: ({ workflowId }) =>
        describeWorkflow({ project, registry, id: workflowId }),
      step: ({ workflowId, stepId }) =>
        describeStep({
          project,
          registry,
          fields: this.deps.fields,
          id: workflowId,
          stepId,
        }),
      workload: ({ workloadId }) =>
        this.describeWorkload({ project, id: workloadId }),
      // A draft has no details to describe: the UI shows it.
      "new-workflow": () => undefined,
      // The run has no Details: the inspector shows its explanation.
      run: () => undefined,
      // A finding has no Details: it marks its component on the diagram.
      finding: () => undefined,
    };
  }

  private quotaContext(): QuotaSectionsContext {
    return catalogContext(this.deps.registry, this.deps.fields);
  }

  private accountIssues(project: Project): AccountIssueView[] {
    return accountIssueViews({ project, registry: this.deps.registry });
  }

  /** An account's or a visual group's details, with the project's account issues shown under the quotas they're about. */
  private describeGroup(input: LaidOutItemInput): Details | undefined {
    const issues = this.accountIssues(input.project);
    return describeGroup({ ...input, issues }, this.quotaContext());
  }

  private describeDefaultAccount(project: Project): Details {
    const issues = this.accountIssues(project);
    return defaultAccountDetails(project, { ...this.quotaContext(), issues });
  }

  private describeComponent({
    project,
    layout,
    id,
  }: LaidOutItemInput): Details | undefined {
    const { registry, fields } = this.deps;
    const component = project.architecture.components.find((c) => c.id === id);
    if (component === undefined) return undefined;
    const { type } = component;
    return componentDetails({
      project,
      layout,
      component,
      type: registry.get(type),
      fields: fields.get(type),
      displayNameOf: (other) => registry.get(other)?.displayName ?? other,
      accountIssues: this.accountIssues(project),
    });
  }

  /** The workload, read-only, with its own issues where they are. */
  private describeWorkload({ project, id }: ItemInput): Details | undefined {
    const workload = project.workloads.find((w) => w.id === id);
    if (workload === undefined) return undefined;
    const { registry } = this.deps;
    const { ownIssues } = workloadRunCheck({ project, registry, workload });
    return workloadDetails({ project, workload, issues: ownIssues });
  }

  /**
   * The edge, with its caller type's edge defaults and their evidence, and
   * its target type's SDK retry defaults.
   */
  private describeEdge({ project, id }: ItemInput): Details | undefined {
    const { registry, fields } = this.deps;
    const { components, edges } = project.architecture;
    const edge = edges.find((e) => e.id === id);
    if (edge === undefined) return undefined;
    const typeOf = (componentId: string) =>
      components.find((c) => c.id === componentId)?.type ?? "";
    const callerType = typeOf(edge.from);
    return edgeDetails({
      project,
      edge,
      defaults: registry.get(callerType)?.edgeDefaults,
      evidence: fields.get(callerType)?.edgeEvidence,
      sdkDefaults: registry.get(typeOf(edge.to))?.sdkRetryDefaults,
    });
  }
}

/** A selected item, by its id, in its project. */
interface ItemInput {
  readonly project: Project;
  readonly id: string;
}

/** A selected component or group, by its id, with the record's layout. */
interface LaidOutItemInput extends ItemInput {
  readonly layout: Layout;
}

/** A selected group, which may be an account that shows the project's account issues. */
interface GroupItemInput extends LaidOutItemInput {
  readonly issues: readonly AccountIssueView[];
}

/** The group's details, an account's or a visual group's; undefined if neither home has it. */
function describeGroup(
  input: GroupItemInput,
  quotas: QuotaSectionsContext,
): Details | undefined {
  const { project, layout, id, issues } = input;
  const found = findGroup({ project, layout }, id);
  if (found === undefined) return undefined;
  if (found.kind === "account") {
    return accountDetails({ project, group: found.group, issues }, quotas);
  }
  return groupDetails({ project, layout, group: found.group });
}

/** A selected workflow, by its id. */
interface WorkflowItemInput extends ItemInput {
  /** What the steps' issues are checked against. */
  readonly registry: ComponentRegistry;
}

/** A selected step, by its id, and its workflow's. */
interface StepItemInput extends WorkflowItemInput {
  readonly stepId: string;
  /** What its request settings mean to a user. */
  readonly fields: FieldCatalog;
}

/**
 * The workflow's outline, with each step's run issues; undefined if the
 * project has no such workflow.
 */
function describeWorkflow(
  input: WorkflowItemInput,
): WorkflowDetails | undefined {
  const { project, registry, id } = input;
  const workflow = project.workflows.find((w) => w.id === id);
  if (workflow === undefined) return undefined;
  const check = workflowRunChecks({ project, registry }).get(id);
  const onSteps: WorkflowRunCheck["onSteps"] = check?.onSteps ?? new Map();
  return workflowDetails({ project, workflow, onSteps, registry });
}

/**
 * The step's line of its workflow's outline, how a request reaches it, and
 * its request settings; undefined if the project has no such workflow, or
 * it has no such step.
 */
function describeStep(input: StepItemInput): Details | undefined {
  const { project, id, stepId } = input;
  const workflow = project.workflows.find((w) => w.id === id);
  const details = describeWorkflow(input);
  const step = workflow && findStep(workflow, stepId);
  if (workflow === undefined || details === undefined || step === undefined) {
    return undefined;
  }
  const settings = stepSettings({ ...input, step });
  const { registry } = input;
  return stepDetails({
    project,
    workflow,
    details,
    stepId,
    settings,
    registry,
  });
}

/** A step, and the project, types, and descriptors to read its settings by. */
interface StepSettingsInput extends StepItemInput {
  readonly step: Step;
}

/** The step's request settings, read by its component's type. */
function stepSettings(input: StepSettingsInput): SettingDetails[] {
  const { project, registry, fields, step } = input;
  const component = project.architecture.components.find(
    (c) => c.id === step.componentId,
  );
  const typeName = component?.type ?? "";
  return requestSettingDetails({
    step,
    type: registry.get(typeName),
    fields: fields.get(typeName),
  });
}
