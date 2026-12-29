import {
  useMemo,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  ComponentDetails,
  Details,
  EdgeDetails,
  AccountDetails,
  DefaultAccountDetails,
  GroupDetails,
  RemovalText,
  StepDetails,
  WorkflowDetails,
  WorkloadDetails,
} from "../../application/details/details";
import type { Selection } from "../../application/details/selection";
import type { Layout } from "../../application/ports/project-record";
import { usedByLine } from "../../application/details/workflow-details";
import type { KindHandlers } from "../../domain/shared/kind-handlers";
import type { Project } from "../../domain/model/project";
import { useUseCases } from "../app/useUseCases";
import { Button } from "../shared/Button";
import { dispatchKind } from "../shared/kind-dispatch";
import { useAnnouncement } from "../shared/useAnnouncement";
import { AccountLimits } from "./AccountLimits";
import { ComponentCaches } from "./ComponentCaches";
import { ComponentGroup } from "./ComponentGroup";
import { ConnectTo } from "./ConnectTo";
import { DetailsHeading } from "./DetailsHeading";
import { accountIdOfDetails } from "../../application/details/account-selection";
import { AccountInThisRun, InThisRun, type ThisRun } from "./InThisRun";
import { ComponentSettings } from "./fields/ComponentSettings";
import { EdgeSettings } from "./fields/EdgeSettings";
import { AccountBody, DefaultAccountBody } from "./AccountBody";
import { GroupBody } from "./GroupBody";
import { WorkflowNameField } from "./fields/WorkflowNameField";
import { WorkloadNameField } from "./fields/WorkloadNameField";
import { NewWorkflowDetails } from "./NewWorkflowDetails";
import { RemoveConfirmation } from "./RemoveConfirmation";
import { SelectedStep } from "./SelectedStep";
import { useConfirming, type Confirming } from "./useConfirming";
import styles from "./SelectionDetails.module.css";
import { useConnect, type Connect } from "./useConnect";
import type { FocusAfterRedraw } from "./useFocusAfterRedraw";
import type { AccountGroupEdits } from "./useAccountGroupEdits";
import type { GroupEdits } from "./useGroupEdits";
import type { Edit } from "./useProjectEdits";
import type { ProjectSelection } from "./useSelection";
import { WorkloadProblems } from "./WorkloadProblems";

export interface SelectionDetailsProps {
  readonly project: Project;
  /** The record's layout: its visual groups, and which one a component is in. */
  readonly layout: Layout;
  readonly selection: Selection;
  /** Saves a change made in Details. */
  readonly onEdit: (edit: Edit) => void;
  /** Clears the selection and returns the focus: on Escape, and on Close. */
  readonly onClose: () => void;
  /**
   * Removes the selected component, edge, workflow, or workload, once the
   * user confirms it, or the selected group, which asks nothing.
   */
  readonly onRemove: (target: Selection) => void;
  /** Makes a group, and moves components in and out of one. */
  readonly groupEdits: GroupEdits;
  /** Makes an account, and moves a component between accounts. */
  readonly accountEdits: AccountGroupEdits;
  /**
   * Selects without moving the opener: a new workflow once it's saved, or
   * a removed step's caller.
   */
  readonly onSelect: ProjectSelection["selectWithin"];
  /** The outline's step lines, where a step's remove sends the focus. */
  readonly stepRows: FocusAfterRedraw;
  /** Whether a part of Details should take the focus: just after a selection. */
  readonly takeFocus: ProjectSelection["takeFocus"];
  /** Shows a Close button beside the heading, as the narrow layout does. */
  readonly closable?: boolean;
  /**
   * The run on screen, which a component's details end with; undefined
   * before the first run, when they have no In this run.
   */
  readonly thisRun?: ThisRun | undefined;
}

/**
 * The selected component's or edge's settings, each a field that saves a
 * change once it passes its checks, and a component's "Connect to…"; then
 * what calls it (UX design §4.1, §4.3), its visual group, and after a
 * run, its part of it (`InThisRun`, §9). Or the selected group's name,
 * its components, and Add a component (§4, "Groups"). Or the selected
 * workflow's name field
 * and the workloads that run it, whose steps the dock's Workflows tab
 * outlines; or the selected step (`SelectedStep`); or the selected
 * workload's name field and problems, whose traffic the dock's Workloads
 * tab edits. Takes the focus to its
 * heading when `takeFocus` says a selection was just made, so the keyboard and
 * a screen reader land on it. Escape anywhere in it closes it, unless a field
 * has a draft to put back first. Remove asks before it removes, but for
 * a group's, since its components stay.
 */
export function SelectionDetails(props: SelectionDetailsProps) {
  if (props.selection.kind === "new-workflow") {
    return <NewWorkflowFrame {...props} />;
  }
  return <DescribedSelection {...props} />;
}

/**
 * What `describeSelection` says of a selection the generic header and body
 * show: a step's is `SelectedStep`'s.
 */
type ThingDetails = Exclude<Details, StepDetails>;

/** A component, an edge, a group, a workflow, a step, or a workload: what `describeSelection` says. */
function DescribedSelection(props: SelectionDetailsProps) {
  const { project, layout, selection, onClose } = props;
  const details = useDetails({ project, layout, selection });
  const [announcement, announce] = useAnnouncement();

  if (details === undefined) return <NothingSelected />;
  return (
    <div
      className={styles.details}
      onKeyDown={(event) => {
        closeOnEscape(event, onClose);
      }}
    >
      {details.kind === "step" ? (
        <SelectedStep
          {...props}
          details={details}
          announce={announce}
          closable={props.closable ?? false}
        />
      ) : (
        <SelectedThing {...props} details={details} announce={announce} />
      )}
      {/* On the page from the start, empty, so a screen reader announces
          a message put in it (UX design §4.4). */}
      <p role="status" className={styles.announcement}>
        {announcement}
      </p>
    </div>
  );
}

/** The selection, in the record it was made in. */
type DetailsInput = Pick<
  SelectionDetailsProps,
  "project" | "layout" | "selection"
>;

/** What `describeSelection` says of the selection, while they're the same. */
function useDetails(input: DetailsInput) {
  const { describeSelection } = useUseCases();
  const { project, layout, selection } = input;
  return useMemo(
    () => describeSelection.execute({ project, layout, selection }),
    [describeSelection, project, layout, selection],
  );
}

interface SelectedThingProps extends SelectionDetailsProps {
  readonly details: ThingDetails;
  readonly announce: (message: string) => void;
}

/**
 * A component, an edge, a group, a workflow, or a workload: heading, body,
 * and callers; then, for a component after a run, In this run.
 */
function SelectedThing(props: SelectedThingProps) {
  const { selection, details, thisRun } = props;
  const callers = dispatchKind(CALLERS, details);
  return (
    <>
      {/* Keyed by the selection, so a confirmation doesn't carry over. */}
      <DetailsHeader key={keyOf(selection)} {...props} />
      <DetailsBody {...props} />
      {callers !== undefined && <p className={styles.callers}>{callers}</p>}
      {details.kind === "component" && thisRun !== undefined && (
        <InThisRun
          componentId={details.componentId}
          name={details.name}
          thisRun={thisRun}
        />
      )}
      {(details.kind === "account" || details.kind === "default-account") &&
        thisRun !== undefined && (
          <AccountInThisRun
            accountId={accountIdOfDetails(details)}
            thisRun={thisRun}
          />
        )}
    </>
  );
}

/**
 * A new workflow's draft, with the Escape that closes Details. It has no
 * details to describe, Remove, or call it: nothing is stored yet.
 */
function NewWorkflowFrame(props: SelectionDetailsProps) {
  const { project, onEdit, onSelect, takeFocus, onClose } = props;
  return (
    <div
      className={styles.details}
      onKeyDown={(event) => {
        closeOnEscape(event, onClose);
      }}
    >
      <NewWorkflowDetails
        project={project}
        onEdit={onEdit}
        onSelect={onSelect}
        takeFocus={takeFocus}
      />
    </div>
  );
}

/** One key per thing that can be selected. */
function keyOf(selection: Selection): string {
  return JSON.stringify(selection);
}

/** What the Details tab says while nothing is selected. */
export function NothingSelected() {
  return (
    <p className={styles.empty}>
      Nothing selected. Select a component or a connection, on the diagram or in
      its text version, to see its settings, or a workflow to see its steps.
    </p>
  );
}

type DetailsHeaderProps = SelectedThingProps;

/**
 * The heading, Remove, and Close, if there is one. Remove opens a
 * confirmation under them, and Cancel there returns the focus to Remove;
 * a remove with nothing to confirm, a group's, removes at once.
 */
function DetailsHeader(props: DetailsHeaderProps) {
  const { details, onRemove, onClose, closable = false } = props;
  const removal = dispatchKind(REMOVALS, details);
  const openerRef = useRef<HTMLButtonElement>(null);
  const confirming = useConfirming(openerRef);
  const removing = { removal, confirming, onRemove };
  return (
    <>
      <div className={styles.header}>
        <Heading {...props} />
        <div className={styles.actions}>
          <RemoveButton {...removing} buttonRef={openerRef} />
          {closable && <Button onClick={onClose}>Close</Button>}
        </div>
      </div>
      <AskedRemove {...removing} />
    </>
  );
}

/** A selection's remove, and its confirmation's state. */
interface RemovingProps {
  /** Undefined for a selection that can't be removed. */
  readonly removal: Removal | undefined;
  readonly confirming: Confirming;
  readonly onRemove: SelectionDetailsProps["onRemove"];
}

interface RemoveButtonProps extends RemovingProps {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
}

/**
 * Remove, while there's one and its confirmation isn't open: asks first,
 * or removes at once when there's nothing to confirm.
 */
function RemoveButton(props: RemoveButtonProps) {
  const { removal, confirming, onRemove, buttonRef } = props;
  if (removal === undefined || confirming.open) return null;
  return (
    <Button
      ref={buttonRef}
      onClick={() => {
        if (removal.text === undefined) {
          onRemove(removal.target);
          return;
        }
        confirming.ask();
      }}
    >
      Remove
    </Button>
  );
}

/** Remove's confirmation, while it's open. */
function AskedRemove({ removal, confirming, onRemove }: RemovingProps) {
  if (removal?.text === undefined || !confirming.open) return null;
  return (
    <RemoveConfirmation
      text={removal.text}
      onConfirm={() => {
        onRemove(removal.target);
      }}
      onCancel={confirming.cancel}
    />
  );
}

/** What's selected, and what kind it is; takes the focus after a selection. */
function Heading({ details, selection, takeFocus }: DetailsHeaderProps) {
  return (
    <DetailsHeading selection={selection} takeFocus={takeFocus}>
      {dispatchKind(HEADINGS, details)}
    </DetailsHeading>
  );
}

/** What a remove would take, and what it removes. */
interface Removal {
  /** What its confirmation asks; undefined for a remove that asks nothing. */
  readonly text: RemovalText | undefined;
  readonly target: Selection;
}

/** Each kind's remove. */
const REMOVALS: KindHandlers<ThingDetails, Removal | undefined> = {
  component: ({ componentId, removal }: ComponentDetails) => ({
    text: removal,
    target: { kind: "component", componentId },
  }),
  edge: ({ edgeId, removal }: EdgeDetails) => ({
    text: removal,
    target: { kind: "edge", edgeId },
  }),
  // Only the boundary goes, and Undo brings it back (UX design §4).
  group: ({ groupId }: GroupDetails) => ({
    text: undefined,
    target: { kind: "group", groupId },
  }),
  // Its components only go back to the default account, and Undo brings it
  // back (UX design §4).
  account: ({ groupId }: AccountDetails) => ({
    text: undefined,
    target: { kind: "group", groupId },
  }),
  "default-account": () => undefined,
  workflow: ({ workflowId, removal }: WorkflowDetails) => ({
    text: removal,
    target: { kind: "workflow", workflowId },
  }),
  workload: ({ workloadId, removal }: WorkloadDetails) => ({
    text: removal,
    target: { kind: "workload", workloadId },
  }),
};

function closeOnEscape(
  event: KeyboardEvent<HTMLElement>,
  onClose: () => void,
): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  onClose();
}

/** The heading: what's selected, then what kind of thing it is. */
const HEADINGS: KindHandlers<ThingDetails, ReactNode> = {
  component: ({ name, typeName }: ComponentDetails) => (
    <>
      {name}
      <span className={styles.kind}> · {typeName}</span>
    </>
  ),
  edge: ({ sourceName, targetName }: EdgeDetails) => (
    <>
      {sourceName} → {targetName}
      <span className={styles.kind}> · Connection</span>
    </>
  ),
  group: ({ name }: GroupDetails) => (
    <>
      {name}
      <span className={styles.kind}> · Group</span>
    </>
  ),
  account: ({ name }: AccountDetails) => (
    <>
      {name}
      <span className={styles.kind}> · Account</span>
    </>
  ),
  "default-account": () => "Default account",
  workflow: ({ name }: WorkflowDetails) => (
    <>
      {name}
      <span className={styles.kind}> · Workflow</span>
    </>
  ),
  workload: ({ name }: WorkloadDetails) => (
    <>
      {name}
      <span className={styles.kind}> · Workload</span>
    </>
  ),
};

/**
 * What a body needs beyond the details: the project, how to save,
 * connect, select, and announce, and whether its name field takes the
 * focus.
 */
interface BodyContext {
  readonly project: Project;
  readonly layout: Layout;
  readonly groupEdits: GroupEdits;
  readonly accountEdits: AccountGroupEdits;
  readonly onEdit: (edit: Edit) => void;
  readonly onSelect: ProjectSelection["selectWithin"];
  readonly announce: (message: string) => void;
  readonly takeFocus: ProjectSelection["takeFocus"];
  readonly connect: Connect;
}

/** What draws a kind's body, from what it needs beyond the details. */
type Body = (context: BodyContext) => ReactNode;

/** What's selected, as its kind's body shows it; connects through `onEdit`. */
function DetailsBody(props: SelectedThingProps) {
  const { details, project, onEdit, onSelect, announce, takeFocus } = props;
  const { layout, groupEdits, accountEdits } = props;
  const connect = useConnect(onEdit);
  const context = {
    project,
    layout,
    groupEdits,
    accountEdits,
    onEdit,
    onSelect,
    announce,
    takeFocus,
    connect,
  };
  return dispatchKind(BODIES, details)(context);
}

/**
 * A component's settings, its group, then "Connect to…"; an edge's
 * settings; a group's name and components; a workflow's name; a
 * workload's name, then its problems.
 * Each is keyed by what's selected, so no draft carries over to the next
 * one.
 */
const BODIES: KindHandlers<ThingDetails, Body> = {
  component: (details: ComponentDetails) => (context) => (
    <div key={details.componentId}>
      <ComponentSettings details={details} {...context} />
      <ComponentCaches details={details} {...context} />
      <AccountLimits details={details} {...context} />
      <ComponentGroup details={details} {...context} />
      <ConnectTo details={details} {...context} />
    </div>
  ),
  edge: (details: EdgeDetails) => (context) => (
    <EdgeSettings key={details.edgeId} details={details} {...context} />
  ),
  group: (details: GroupDetails) => (context) => (
    <GroupBody key={details.groupId} details={details} {...context} />
  ),
  account: (details: AccountDetails) => (context) => (
    <AccountBody key={details.groupId} details={details} {...context} />
  ),
  "default-account": (details: DefaultAccountDetails) => (context) => (
    <DefaultAccountBody details={details} {...context} />
  ),
  workflow: (details: WorkflowDetails) => (context) => (
    <WorkflowNameField
      key={details.workflowId}
      details={details}
      {...context}
    />
  ),
  workload: (details: WorkloadDetails) => (context) => (
    <div key={details.workloadId}>
      <WorkloadNameField details={details} {...context} />
      <WorkloadProblems
        project={context.project}
        workloadId={details.workloadId}
      />
    </div>
  ),
};

/**
 * What calls the component, or along the edge, or that nothing does yet;
 * the workloads that run a workflow, with each one's share of its mix; and
 * undefined for a group or a workload, which nothing calls.
 */
const CALLERS: KindHandlers<ThingDetails, string | undefined> = {
  component: ({ calledBy }: ComponentDetails) =>
    `Called by: ${listOr(
      calledBy,
      "nothing yet. A component does nothing until a workflow step calls it.",
    )}`,
  edge: ({ calledAlongBy }: EdgeDetails) =>
    `Called along by: ${listOr(
      calledAlongBy.map((call) => `${call.workflowName} (${call.action})`),
      "nothing yet. A connection carries nothing until a workflow step calls along it.",
    )}`,
  group: () => undefined,
  account: () => undefined,
  "default-account": () => undefined,
  workflow: ({ usedBy }: WorkflowDetails) => usedByLine(usedBy),
  workload: () => undefined,
};

/** The items, joined with commas, or `none` if there are none. */
function listOr(items: readonly string[], none: string): string {
  return items.length === 0 ? none : items.join(", ");
}
