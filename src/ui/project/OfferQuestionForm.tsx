import { useState, type Ref } from "react";
import type { CallOffer } from "../../application/details/call-offers";
import type { StepAction } from "../../domain/model/project";
import type { AuthorizerChoice } from "../../application/use-cases/authorizer-edits";
import type { CallChoice } from "../../application/use-cases/call-choices";
import { useFocusOnMount } from "../shared/useFocusOnMount";
import { Picker } from "./fields/Picker";

/** The step and the action a call goes with, once both are chosen. */
export interface OfferAnswer {
  readonly stepId: string;
  readonly action: StepAction;
  /** Set when the call is added as the step's authorizer, not as a call. */
  readonly authorizer?: AuthorizerChoice;
}

/** What adding the call to one step as its authorizer would be, in words. */
export interface AuthorizerOption {
  readonly choice: AuthorizerChoice;
  /** The step's component, as "API Gateway". */
  readonly callerName: string;
  /** The component of the step's last call, which an ordinary call goes after; none if it has no calls. */
  readonly afterName: string | undefined;
}

export interface OfferQuestionFormProps {
  readonly offer: CallOffer;
  /** The component the call goes to, and the actions its type accepts. */
  readonly choice: CallChoice;
  /** What adding the call to a step as its authorizer is; undefined for a step that can't take one. */
  readonly authorizerOn: (stepId: string) => AuthorizerOption | undefined;
  /** Saves the call once every question is answered. */
  readonly onAnswer: (answer: OfferAnswer) => void;
}

/** What the call is added as: its caller's authorizer, or an ordinary call. */
type AddAs = "authorizer" | "call";

/** What has been chosen so far. */
interface Chosen {
  readonly stepId: string | undefined;
  readonly action: StepAction | undefined;
  readonly as: AddAs | undefined;
}

/**
 * What an edge's offer asks before it adds the call: which step the call
 * goes under, when the edge's box is in the path more than once and none
 * is selected; what to add it as, when the step has no authorizer and the
 * target can be one (UX design §7, "Authorizers"); and which action, when
 * the target accepts several (RDS takes `read` and `write`) and the call is
 * an ordinary one. Each is asked only when it needs to be; the call saves
 * once all are answered. The first picker takes the focus.
 */
export function OfferQuestionForm(props: OfferQuestionFormProps) {
  const { chosen, answer } = useAnswers(props);
  const firstRef = useFocusOnMount<HTMLSelectElement>();
  return (
    <Pickers
      form={props}
      picker={{ chosen, answer }}
      asked={askedOf(props, chosen)}
      firstRef={firstRef}
    />
  );
}

interface PickersProps {
  readonly form: OfferQuestionFormProps;
  readonly picker: PickerAnswers;
  readonly asked: AskedQuestions;
  readonly firstRef: Ref<HTMLSelectElement>;
}

/** The pickers the form asks now; the first of them has the focus. */
function Pickers({ form, picker, asked, firstRef }: PickersProps) {
  const { offer, choice } = form;
  const refOf = (name: Asked) => (asked.first === name ? firstRef : undefined);
  return (
    <>
      {asked.step && (
        <StepPicker offer={offer} {...picker} selectRef={refOf("step")} />
      )}
      {asked.option && (
        <AddAsPicker
          option={asked.option}
          {...picker}
          selectRef={refOf("as")}
        />
      )}
      {asked.action && (
        <ActionPicker
          actions={choice.actions}
          {...picker}
          selectRef={refOf("action")}
        />
      )}
    </>
  );
}

/** The questions, in the order they're asked. */
type Asked = "step" | "as" | "action";

/** Which questions the form asks now, and which of them takes the focus. */
interface AskedQuestions {
  readonly step: boolean;
  /** What adding the call as the chosen step's authorizer is; asked when there is one. */
  readonly option: AuthorizerOption | undefined;
  readonly action: boolean;
  readonly first: Asked | undefined;
}

/**
 * The step is asked when none is selected; what to add as, once the chosen
 * step can take an authorizer; the action, when the target accepts several
 * and the call isn't an authorizer, which has the action its type declares.
 */
function askedOf(
  { offer, choice, authorizerOn }: OfferQuestionFormProps,
  { stepId, as }: Chosen,
): AskedQuestions {
  const step = offer.stepId === undefined;
  const option = stepId === undefined ? undefined : authorizerOn(stepId);
  const action = choice.actions.length > 1 && as !== "authorizer";
  const asked: Record<Asked, boolean> = {
    step,
    as: option !== undefined,
    action,
  };
  const first = (["step", "as", "action"] as const).find((name) => asked[name]);
  return { step, option, action, first };
}

/** The answers so far, and the way to change one. */
interface PickerAnswers {
  readonly chosen: Chosen;
  readonly answer: (next: Chosen) => void;
}

interface StepPickerProps extends PickerAnswers {
  readonly offer: CallOffer;
  readonly selectRef: Ref<HTMLSelectElement> | undefined;
}

/** The steps the call could go under, each by its outline number and label. */
function StepPicker({ offer, chosen, answer, selectRef }: StepPickerProps) {
  return (
    <Picker
      label="Under step"
      selectRef={selectRef}
      prompt="Choose a step"
      value={chosen.stepId}
      options={offer.steps.map((s) => ({
        value: s.stepId,
        text: `${s.number} ${s.label}`,
      }))}
      onPick={(stepId) => {
        answer({ ...chosen, stepId });
      }}
    />
  );
}

interface AddAsPickerProps extends PickerAnswers {
  readonly option: AuthorizerOption;
  readonly selectRef: Ref<HTMLSelectElement> | undefined;
}

/** The two things the call can be: its caller's authorizer, which goes first, or a call, which goes last. */
function AddAsPicker({ option, chosen, answer, selectRef }: AddAsPickerProps) {
  const { callerName, afterName } = option;
  return (
    <Picker
      label="Add as"
      selectRef={selectRef}
      prompt="Choose what it is"
      value={chosen.as}
      options={[
        {
          value: "authorizer",
          text: `${callerName}'s authorizer, its first call`,
        },
        {
          value: "call",
          text:
            afterName === undefined ? "A call" : `A call, after ${afterName}`,
        },
      ]}
      onPick={(picked) => {
        const as =
          picked === "authorizer" || picked === "call" ? picked : undefined;
        answer({ ...chosen, as });
      }}
    />
  );
}

interface ActionPickerProps extends PickerAnswers {
  readonly actions: readonly StepAction[];
  readonly selectRef: Ref<HTMLSelectElement> | undefined;
}

/** The actions the target's type accepts. */
function ActionPicker({
  actions,
  chosen,
  answer,
  selectRef,
}: ActionPickerProps) {
  return (
    <Picker
      label="Action"
      selectRef={selectRef}
      prompt="Choose an action"
      value={chosen.action}
      options={actions.map((a) => ({ value: a, text: a }))}
      onPick={(picked) => {
        answer({ ...chosen, action: actions.find((a) => a === picked) });
      }}
    />
  );
}

/** What's chosen so far, and a choice: it saves the call once every question is answered. */
function useAnswers({
  offer,
  choice,
  authorizerOn,
  onAnswer,
}: OfferQuestionFormProps) {
  const [chosen, setChosen] = useState<Chosen>({
    stepId: offer.stepId,
    action: choice.actions.length === 1 ? choice.actions[0] : undefined,
    as: undefined,
  });
  const answer = (next: Chosen) => {
    setChosen(next);
    const done = answerOf(next, authorizerOn(next.stepId ?? ""));
    if (done !== undefined) onAnswer(done);
  };
  return { chosen, answer };
}

/**
 * The answer, once it's complete: the authorizer once it's chosen as what to
 * add (it needs no action), else an ordinary call once its action is. A step
 * that can't take an authorizer is never asked what to add as.
 */
function answerOf(
  { stepId, action, as }: Chosen,
  option: AuthorizerOption | undefined,
): OfferAnswer | undefined {
  if (stepId === undefined) return undefined;
  if (option !== undefined && as === "authorizer") {
    return { stepId, action: option.choice.action, authorizer: option.choice };
  }
  if (option !== undefined && as === undefined) return undefined;
  return action === undefined ? undefined : { stepId, action };
}
