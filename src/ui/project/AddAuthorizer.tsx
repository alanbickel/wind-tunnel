import { useMemo, useRef, type RefObject } from "react";
import type { OutlineStep } from "../../application/details/details";
import type { AuthorizerChoice } from "../../application/use-cases/authorizer-edits";
import type { NewCallStart } from "../../application/use-cases/new-call";
import type { Project } from "../../domain/model/project";
import { useUseCases } from "../app/useUseCases";
import { Button } from "../shared/Button";
import { useFocusOnMount } from "../shared/useFocusOnMount";
import { DraftGroup } from "./AddCall";
import { Picker } from "./fields/Picker";
import styles from "./SelectionDetails.module.css";
import { useConfirming } from "./useConfirming";
import type { AddedAuthorizer } from "./useStepEdits";

export interface AddAuthorizerProps {
  readonly project: Project;
  readonly workflowId: string;
  /** The step that gets the authorizer: its `addAuthorizerLabel` is set. */
  readonly step: OutlineStep;
  /** The words of the button, and the name of the draft it opens. */
  readonly label: string;
  /** Saves the authorizer, selects it, and announces it. */
  readonly onAdd: (added: AddedAuthorizer) => void;
}

/**
 * "Add an authorizer to API Gateway…", above a step's first call (UX design
 * §7, "Authorizers"). With one component that can authorize it saves at
 * once; with several it opens a draft with a component picker, as Add a call
 * does, which lives only here, and Escape drops it and returns the focus to
 * the button.
 */
export function AddAuthorizer(props: AddAuthorizerProps) {
  const { project, workflowId, step } = props;
  const { authorizerEdits } = useUseCases();
  const openerRef = useRef<HTMLButtonElement>(null);
  const { open, ask, cancel, dismiss } = useConfirming(openerRef);
  const choices = authorizerEdits.choices({
    project,
    workflowId,
    stepId: step.stepId,
  });
  const press = useSaveOrAsk({ ...props, choices }, ask);
  if (!open) {
    return <Opener {...props} openerRef={openerRef} onPress={press} />;
  }
  return (
    <AuthorizerDraft
      {...props}
      choices={choices}
      onDrop={cancel}
      onSaved={dismiss}
    />
  );
}

interface OpenerProps extends AddAuthorizerProps {
  readonly openerRef: RefObject<HTMLButtonElement | null>;
  readonly onPress: () => void;
}

/** The button, named for its step. */
function Opener({ step, label, openerRef, onPress }: OpenerProps) {
  return (
    <div className={styles.addCall}>
      <Button
        ref={openerRef}
        label={`${label}, step ${step.number}`}
        onClick={onPress}
      >
        {label}
      </Button>
    </div>
  );
}

/** The button's props, and the components that can authorize the step. */
interface OfferedAuthorizersProps extends AddAuthorizerProps {
  readonly choices: readonly AuthorizerChoice[];
}

/** The button's press: saves at once when there's one component to offer, else opens the draft. */
function useSaveOrAsk(
  props: OfferedAuthorizersProps,
  ask: () => void,
): () => void {
  const { project, workflowId, step, choices, onAdd } = props;
  const { newCall } = useUseCases();
  return () => {
    const only = choices[0];
    if (choices.length !== 1 || only === undefined) {
      ask();
      return;
    }
    const start = newCall.execute({ project, workflowId, stepId: step.stepId });
    if (start === undefined) return;
    onAdd({ callerStepId: step.stepId, start, choice: only });
  };
}

interface AuthorizerDraftProps extends OfferedAuthorizersProps {
  readonly onDrop: () => void;
  readonly onSaved: () => void;
}

/** The draft: a component picker that saves once a component is chosen. */
function AuthorizerDraft(props: AuthorizerDraftProps) {
  const { project, workflowId, step, label, choices, onAdd } = props;
  const { newCall } = useUseCases();
  const componentRef = useFocusOnMount<HTMLSelectElement>();
  const start: NewCallStart | undefined = useMemo(
    () => newCall.execute({ project, workflowId, stepId: step.stepId }),
    [newCall, project, workflowId, step.stepId],
  );
  if (start === undefined) return null;
  return (
    <DraftGroup label={label} onDrop={props.onDrop}>
      <Picker
        label="Component"
        selectRef={componentRef}
        prompt="Choose a component"
        value={undefined}
        options={choices.map(({ componentId, label: text }) => ({
          value: componentId,
          text,
        }))}
        onPick={(componentId) => {
          const choice = choices.find((c) => c.componentId === componentId);
          if (choice === undefined) return;
          onAdd({ callerStepId: step.stepId, start, choice });
          props.onSaved();
        }}
      />
    </DraftGroup>
  );
}
