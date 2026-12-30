import { useId, useRef, type RefObject } from "react";
import type {
  AsyncSlot,
  IssueFix,
  OutlineStep,
  StepEditing,
  WorkflowDetails,
} from "../../application/details/details";
import type { StepDirection } from "../../application/edits/workflow-edits";
import { ASYNC_WORK_HEADING } from "../../application/details/workflow-details";
import type { Project } from "../../domain/model/project";
import { Button } from "../shared/Button";
import { AddAuthorizer } from "./AddAuthorizer";
import { AddCall } from "./AddCall";
import { ChangeStep } from "./ChangeStep";
import { RemoveConfirmation } from "./RemoveConfirmation";
import { useConfirming } from "./useConfirming";
import type { Edit } from "./useProjectEdits";
import type { ProjectSelection } from "./useSelection";
import {
  useStepEdits,
  type AddedAuthorizer,
  type AddedCall,
  type ChangedStep,
  type StepEdits,
} from "./useStepEdits";
import type { FocusAfterRedraw, StepButtonRefs } from "./useFocusAfterRedraw";
import styles from "./WorkflowOutline.module.css";

export interface WorkflowOutlineProps {
  readonly project: Project;
  readonly details: WorkflowDetails;
  /** The selected step, which the outline marks; undefined for none. */
  readonly currentStepId: string | undefined;
  /**
   * Selects a step from its line, leaving the focus there; the line is
   * what the inspector's × returns the focus to.
   */
  readonly onSelect: ProjectSelection["select"];
  /**
   * Selects the step an edit made or left, keeping what × returns the
   * focus to: the button that had it goes with the edit.
   */
  readonly onSelectWithin: ProjectSelection["selectWithin"];
  /** Saves a step's move or remove. */
  readonly onEdit: (edit: Edit) => void;
  /** Says a message in the outline's polite region. */
  readonly announce: (message: string) => void;
  /** The steps' lines, held by the screen, which a remove or an add focuses. */
  readonly stepRows: FocusAfterRedraw;
}

/**
 * A workflow's steps as a numbered outline, in the dock's Workflows tab,
 * each a button that selects it and leaves the focus on it, marked current
 * while it's the selection (UX design §7), with its run issues under
 * it. A step that's one of a step's calls has Move up, Move down, and
 * Remove (§2.5 steps 5 and 6), and each step that can take one has "Add a
 * call from …" under its calls (§2.5 step 3). An `enqueue` step's async
 * work is under it, and takes the same edits (§2.5 step 8): an empty slot has
 * "Add async work …", and the async root has Remove but no Move.
 */
export function WorkflowOutline(props: WorkflowOutlineProps) {
  const { outline } = props.details;
  const item = useOutlineItem(props);
  return (
    <ol aria-label="Steps" className={styles.outline}>
      <OutlineItem step={outline} {...item} />
    </ol>
  );
}

/**
 * What every line draws from and does. Adding a call or removing a step
 * takes the button the focus was on away, so each asks for the focus to go
 * to a step's line once the outline has drawn again: the new step's, or the
 * removed step's caller's.
 */
function useOutlineItem(props: WorkflowOutlineProps): OutlineItemContext {
  const { project, details, onSelect, currentStepId } = props;
  const { workflowId } = details;
  const edits = useOutlineEdits(props);
  const focus = props.stepRows;
  return {
    currentStepId,
    project,
    workflowId,
    buttons: focus.buttons,
    onSelect: (stepId: string) => {
      onSelect({ kind: "step", workflowId, stepId }, "none");
    },
    onMove: edits.move,
    onChange: edits.change,
    onFix: (stepId: string, fix: IssueFix) => {
      focus.after(stepId);
      edits.fixIssue(stepId, fix);
    },
    ...focusingEdits(edits, focus),
  };
}

/** The edits that add or remove a step, each asking for the focus to go where the edit leaves it. */
function focusingEdits(
  edits: StepEdits,
  focus: FocusAfterRedraw,
): Pick<
  OutlineItemContext,
  "onAdd" | "onAddAsync" | "onAddAuthorizer" | "onRemove"
> {
  return {
    onAdd: (call: AddedCall) => {
      focus.after(call.start.callId);
      edits.add(call);
    },
    onAddAsync: (call: AddedCall) => {
      focus.after(call.start.callId);
      edits.addAsync(call);
    },
    onAddAuthorizer: (added: AddedAuthorizer) => {
      focus.after(added.start.callId);
      edits.addAuthorizer(added);
    },
    onRemove: (step) => {
      const caller = step.editing?.callerStepId;
      if (caller !== undefined) focus.after(caller);
      edits.remove(step);
    },
  };
}

/**
 * The workflow's step edits, which select the step an edit made or left
 * without moving what × returns the focus to.
 */
function useOutlineEdits(props: WorkflowOutlineProps): StepEdits {
  const { details, onEdit, onSelectWithin, announce } = props;
  const { workflowId } = details;
  return useStepEdits({
    workflowId,
    onEdit,
    onSelect: onSelectWithin,
    announce,
  });
}

/** What every line of the outline is drawn from, and what it does. */
interface OutlineItemContext {
  readonly currentStepId: string | undefined;
  readonly project: Project;
  readonly workflowId: string;
  /** Remembers each step's button, to put the focus on one. */
  readonly buttons: StepButtonRefs;
  readonly onSelect: (stepId: string) => void;
  readonly onMove: (step: OutlineStep, direction: StepDirection) => void;
  readonly onRemove: (step: OutlineStep) => void;
  readonly onAdd: (call: AddedCall) => void;
  readonly onAddAsync: (call: AddedCall) => void;
  readonly onAddAuthorizer: (added: AddedAuthorizer) => void;
  readonly onChange: (changed: ChangedStep) => void;
  readonly onFix: (stepId: string, fix: IssueFix) => void;
}

interface OutlineItemProps extends OutlineItemContext {
  readonly step: OutlineStep;
}

/**
 * A step's line, and its run issues under it, if it has any: set off by a
 * line down their side, so the mark doesn't rely on color, and describing
 * the step's button, so a screen reader hears them on it (UX design §2.5
 * step 7).
 */
function StepLine(props: OutlineItemProps) {
  const issuesId = useId();
  const { issues } = props.step;
  if (issues.length === 0) {
    return <StepRow {...props} describedBy={undefined} />;
  }
  const sentenceIds = issues.map((_, index) => `${issuesId}-${String(index)}`);
  return (
    <div className={styles.cantRun}>
      <StepRow {...props} describedBy={sentenceIds.join(" ")} />
      <div>
        {issues.map((issue, index) => (
          <div key={issue.sentence} className={styles.issueLine}>
            <p id={sentenceIds[index]} className={styles.issue}>
              {issue.sentence}
            </p>
            <IssueFixButton {...props} fix={issue.fix} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** An issue's fix, and the step it's on. */
interface IssueFixButtonProps extends OutlineItemProps {
  readonly fix: IssueFix | undefined;
}

/** The button beside an issue that has a fix; nothing for one that has none. */
function IssueFixButton({ fix, step, onFix }: IssueFixButtonProps) {
  if (fix === undefined) return null;
  return (
    <Button
      onClick={() => {
        onFix(step.stepId, fix);
      }}
    >
      {fix.label}
    </Button>
  );
}

interface StepRowProps extends OutlineItemProps {
  /** The ID of what says the step's issues; undefined for none. */
  readonly describedBy: string | undefined;
}

/**
 * The step's button and its edits, and under them the question Remove asks
 * first, if the step has steps under it: the focus goes to Cancel, and back
 * to Remove if it's cancelled. A step with none under it goes at once.
 */
function StepRow(props: StepRowProps) {
  const { step, onRemove } = props;
  const { editing } = step;
  const removal = useStepRemoval(props);
  return (
    <>
      <div className={styles.row}>
        <StepButton {...props} />
        {editing && (
          <StepActions
            {...props}
            editing={editing}
            removeRef={removal.removeRef}
            showRemove={!removal.open}
            onRemove={removal.press}
          />
        )}
      </div>
      {removal.open && editing?.removal && (
        <RemoveConfirmation
          text={editing.removal}
          onConfirm={() => {
            onRemove(step);
          }}
          onCancel={removal.cancel}
        />
      )}
    </>
  );
}

/** Whether a step's question is open, and what pressing its Remove does. */
interface StepRemoval {
  readonly removeRef: RefObject<HTMLButtonElement | null>;
  readonly open: boolean;
  /** Removes at once, or opens the question if the step has steps under it. */
  readonly press: () => void;
  readonly cancel: () => void;
}

/** A step's Remove: its question, and where the focus goes if it's cancelled. */
function useStepRemoval({ step, onRemove }: StepRowProps): StepRemoval {
  const removeRef = useRef<HTMLButtonElement>(null);
  const { open, ask, cancel } = useConfirming(removeRef);
  const press = () => {
    if (step.editing?.removal === undefined) onRemove(step);
    else ask();
  };
  return { removeRef, open, press, cancel };
}

/**
 * A step's line, marked current while it's the selection. Not
 * `aria-pressed`: pressing it again selects it again, so it isn't a toggle.
 */
function StepButton(props: StepRowProps) {
  const { step, currentStepId, buttons, onSelect, describedBy } = props;
  const descriptionId = useId();
  const { description } = step;
  const describers = [describedBy, description && descriptionId];
  return (
    <>
      <button
        ref={buttons(step.stepId)}
        type="button"
        className={styles.step}
        aria-current={step.stepId === currentStepId || undefined}
        aria-label={step.spokenName && `${step.number} ${step.spokenName}`}
        aria-describedby={describers.filter(Boolean).join(" ") || undefined}
        onClick={() => {
          onSelect(step.stepId);
        }}
      >
        <StepLabel step={step} />
      </button>
      {description && (
        <span id={descriptionId} hidden>
          {description}
        </span>
      )}
    </>
  );
}

/** A step's number, its label, and its tags: what it is, after its action. */
function StepLabel({ step }: { readonly step: OutlineStep }) {
  return (
    <>
      <span className={styles.number}>{step.number}</span> {step.label}
      {step.tags.map((tag) => (
        <span key={tag} className={styles.tag}>
          {" "}
          · {tag}
        </span>
      ))}
    </>
  );
}

interface StepActionsProps extends OutlineItemProps {
  readonly editing: StepEditing;
  readonly removeRef: RefObject<HTMLButtonElement | null>;
  /** False while the question is open: Remove is off the page then. */
  readonly showRemove: boolean;
}

/**
 * Move up, Move down, and Remove. Each is named for its step, since a
 * screen reader lists many of them; a move that can't go that way, at the
 * end of the step's siblings, is `aria-disabled`, and still takes the focus.
 */
function StepActions(props: StepActionsProps) {
  const { step, editing, removeRef, showRemove, onRemove } = props;
  const { moves } = editing;
  const name = `${step.number} ${step.label}`;
  return (
    <>
      {moves && (
        <MoveButton {...props} direction="up" usable={moves.canMoveUp} />
      )}
      {moves && (
        <MoveButton {...props} direction="down" usable={moves.canMoveDown} />
      )}
      {showRemove && (
        <Button
          ref={removeRef}
          label={`Remove ${name}`}
          onClick={() => {
            onRemove(step);
          }}
        >
          Remove
        </Button>
      )}
    </>
  );
}

interface MoveButtonProps extends StepActionsProps {
  readonly direction: StepDirection;
  readonly usable: boolean;
}

/** Move up or Move down, named for its step. */
function MoveButton({ step, direction, usable, onMove }: MoveButtonProps) {
  return (
    <Button
      usable={usable}
      label={`Move ${direction} ${step.number} ${step.label}`}
      onClick={() => {
        onMove(step, direction);
      }}
    >
      Move {direction}
    </Button>
  );
}

/** The pickers that change the step, while it's the selected one. */
function ChangeWhenCurrent(props: OutlineItemProps) {
  const { step, currentStepId, project, workflowId, onChange } = props;
  if (step.stepId !== currentStepId) return null;
  return (
    <ChangeStep
      project={project}
      workflowId={workflowId}
      step={step}
      onChange={onChange}
    />
  );
}

/** "Add an authorizer to …", above the step's first call, where the step can take one. */
function AuthorizerOffer(props: OutlineItemProps) {
  const { step } = props;
  if (step.addAuthorizerLabel === undefined) return null;
  return (
    <AddAuthorizer
      project={props.project}
      workflowId={props.workflowId}
      step={step}
      label={step.addAuthorizerLabel}
      onAdd={props.onAddAuthorizer}
    />
  );
}

/**
 * One step's line, then the pickers that change it while it's selected, then the steps it calls, then "Add a call" if it can
 * take one, then its async work.
 */
function OutlineItem(props: OutlineItemProps) {
  const { step } = props;
  return (
    <li>
      <StepLine {...props} />
      <ChangeWhenCurrent {...props} />
      <AuthorizerOffer {...props} />
      {step.calls.length > 0 && (
        <ol className={styles.outline}>
          {step.calls.map((call) => (
            <OutlineItem key={call.stepId} {...props} step={call} />
          ))}
        </ol>
      )}
      {step.addCallLabel !== undefined && (
        <AddCall
          project={props.project}
          workflowId={props.workflowId}
          step={step}
          label={step.addCallLabel}
          onAdd={props.onAdd}
        />
      )}
      {step.async && <AsyncWork {...props} step={step.async} />}
      {step.asyncSlot && <EmptyAsyncSlot {...props} slot={step.asyncSlot} />}
    </li>
  );
}

interface EmptyAsyncSlotProps extends OutlineItemProps {
  readonly slot: AsyncSlot;
}

/**
 * An `enqueue` step's empty async slot: the heading, what an empty slot
 * means, and the button that opens a draft of async work. A message is
 * taken off the queue and nothing runs until there is some. The group is
 * named by the heading, so a screen reader entering the button hears it.
 */
function EmptyAsyncSlot(props: EmptyAsyncSlotProps) {
  const { slot, step } = props;
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} className={styles.async}>
      <p id={labelId} className={styles.asyncLabel}>
        {ASYNC_WORK_HEADING}
      </p>
      <p className={styles.asyncLabel}>{slot.text}</p>
      <AddCall
        project={props.project}
        workflowId={props.workflowId}
        step={step}
        label={slot.addLabel}
        onAdd={props.onAddAsync}
      />
    </div>
  );
}

/**
 * An enqueue's async work, its first step as `step`. The label names the
 * list, so a screen reader that moves by list hears that it runs later.
 */
function AsyncWork(props: OutlineItemProps) {
  const labelId = useId();
  return (
    <div className={styles.async}>
      <p id={labelId} className={styles.asyncLabel}>
        {ASYNC_WORK_HEADING}
      </p>
      <ol aria-labelledby={labelId} className={styles.outline}>
        <OutlineItem {...props} />
      </ol>
    </div>
  );
}
