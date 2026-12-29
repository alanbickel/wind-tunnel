import { useMemo } from "react";
import {
  callOffersOf,
  type CallOffer,
} from "../../application/details/call-offers";
import type { Selection } from "../../application/details/selection";
import type { CallChoice } from "../../application/use-cases/call-choices";
import type { NewCallStart } from "../../application/use-cases/new-call";
import type { Project } from "../../domain/model/project";
import { useUseCases } from "../app/useUseCases";
import type { UseCases } from "../app/use-cases";
import type { EdgeOffer, OfferQuestion } from "../diagram/diagram-model";
import { findStep } from "../../application/edits/step-search";
import {
  OfferQuestionForm,
  type AuthorizerOption,
  type OfferAnswer,
} from "./OfferQuestionForm";
import type { Edit } from "./useProjectEdits";
import { useStepEdits, type StepEdits } from "./useStepEdits";
import type { ProjectSelection } from "./useSelection";

/** What an offer saves through, selects with, and says. */
export interface OfferingProps {
  readonly onEdit: (edit: Edit) => void;
  readonly onSelect: ProjectSelection["selectWithin"];
  /** Says a message in a polite region that is on the page from the start. */
  readonly announce: (message: string) => void;
}

/** What the offers are drawn from, and what they do. */
export interface EdgeOffersInput extends OfferingProps {
  readonly project: Project;
  readonly selection: Selection | undefined;
}

/**
 * The offers the canvas draws while a workflow, or one of its steps, is
 * selected: each edge leaving a box in its path carries a "+" that adds a
 * call along it (UX design §7). Using one runs the same `addCall` as the
 * outline's "Add a call from …", or `addAsyncWork` for a queue's empty
 * slot, so it is one saved undo step, named and announced as the outline's
 * is, and no edge is added. It asks only what it must: which step, when
 * several could take the call, and which action, when the target accepts
 * several.
 */
export function useEdgeOffers(input: EdgeOffersInput): EdgeOffer[] {
  const { project, selection, onEdit, onSelect, announce } = input;
  const { newCall, authorizerEdits } = useUseCases();
  const offers = useMemo(
    () => callOffersOf(project, selection),
    [project, selection],
  );
  const edits = useStepEdits({
    workflowId: offers[0]?.workflowId ?? "",
    onEdit,
    onSelect,
    announce,
  });
  return useMemo(
    () =>
      offers.map((offer) => ({
        edgeId: offer.edgeId,
        label: offer.label,
        onUse: () =>
          tryOffer({ newCall, authorizerEdits, project, offer, edits }),
      })),
    [offers, newCall, authorizerEdits, project, edits],
  );
}

/** Everything an offer reads and saves through when it's used. */
interface UsedOfferInput {
  readonly newCall: UseCases["newCall"];
  readonly authorizerEdits: UseCases["authorizerEdits"];
  readonly project: Project;
  readonly offer: CallOffer;
  readonly edits: StepEdits;
}

/** Uses the offer: reads what a call starts with, then adds it or asks first. */
function tryOffer({
  newCall,
  authorizerEdits,
  project,
  offer,
  edits,
}: UsedOfferInput): OfferQuestion | undefined {
  const start = startOf({ newCall, project, offer });
  if (start === undefined) return undefined;
  const authorizerOn = authorizerOnOf({
    authorizerEdits,
    project,
    offer,
    start,
  });
  return askOrAdd({ offer, start, edits, authorizerOn });
}

/** A call's id and its caller's choices, read when an offer is used. */
interface StartInput {
  readonly newCall: UseCases["newCall"];
  readonly project: Project;
  readonly offer: CallOffer;
}

/**
 * What a new call starts with, from any step that could take it: they're
 * all on the edge's source, so they offer the same choices.
 */
function startOf({
  newCall,
  project,
  offer,
}: StartInput): NewCallStart | undefined {
  const stepId = offer.steps[0]?.stepId;
  if (stepId === undefined) return undefined;
  return newCall.execute({ project, workflowId: offer.workflowId, stepId });
}

/** An offer being used, with what a call starts with. */
interface UseInput {
  readonly offer: CallOffer;
  readonly start: NewCallStart;
  readonly edits: StepEdits;
  /** What adding the call to a step as its authorizer is; undefined where it can't be one. */
  readonly authorizerOn: (stepId: string) => AuthorizerOption | undefined;
}

/** What the offer reads to say whether its call can be a step's authorizer. */
interface AuthorizerOnInput {
  readonly authorizerEdits: UseCases["authorizerEdits"];
  readonly project: Project;
  readonly offer: CallOffer;
  readonly start: NewCallStart;
}

/**
 * Whether the offer's call can be the authorizer of the step it goes under:
 * the step takes a call (not async work), has no authorizer step yet, and the
 * target's type can be one. Says the two things the call could be added as.
 */
function authorizerOnOf({
  authorizerEdits,
  project,
  offer,
  start,
}: AuthorizerOnInput): UseInput["authorizerOn"] {
  return (stepId) => {
    const taking = offer.steps.find((s) => s.stepId === stepId);
    if (taking?.kind !== "call") return undefined;
    const choices = authorizerEdits.choices({
      project,
      workflowId: offer.workflowId,
      stepId,
    });
    const choice = choices.find((c) => c.componentId === offer.targetId);
    if (choice === undefined) return undefined;
    const afterName = lastCallNameOf({ project, offer, stepId });
    return { choice, callerName: start.callerName, afterName };
  };
}

/** The step, in the offer's workflow, whose last call is wanted. */
interface LastCallInput {
  readonly project: Project;
  readonly offer: CallOffer;
  readonly stepId: string;
}

/** The name of the component of the step's last call, which an ordinary call goes after. */
function lastCallNameOf({
  project,
  offer,
  stepId,
}: LastCallInput): string | undefined {
  const workflow = project.workflows.find((w) => w.id === offer.workflowId);
  const last = workflow && findStep(workflow, stepId)?.calls?.at(-1);
  return project.architecture.components.find((c) => c.id === last?.componentId)
    ?.name;
}

/** What decides whether the offer must ask anything. */
interface AskedInput {
  readonly offer: CallOffer;
  readonly choice: CallChoice;
  readonly authorizerOn: UseInput["authorizerOn"];
}

/**
 * Whether the offer asks, given the step it goes under: more than one action,
 * or "Add as", when the step can take the call as its authorizer.
 */
function asksSomething({ offer, choice, authorizerOn }: AskedInput): boolean {
  if (choice.actions.length > 1) return true;
  return offer.stepId !== undefined && authorizerOn(offer.stepId) !== undefined;
}

/**
 * Adds the call at once if nothing needs asking, and returns no question;
 * otherwise returns the question to ask first. Nothing if the target is
 * gone, or accepts no action.
 */
function askOrAdd({
  offer,
  start,
  edits,
  authorizerOn,
}: UseInput): OfferQuestion | undefined {
  const choice = start.choices.find((c) => c.componentId === offer.targetId);
  if (choice === undefined || choice.actions.length === 0) return undefined;
  const save = (answer: OfferAnswer) => {
    saveCall({ offer, start, choice, edits }, answer);
  };
  const [only] = choice.actions;
  const asked = { offer, choice, authorizerOn };
  if (offer.stepId !== undefined && only && !asksSomething(asked)) {
    save({ stepId: offer.stepId, action: only });
    return undefined;
  }
  return (close) => (
    <OfferQuestionForm
      offer={offer}
      choice={choice}
      authorizerOn={authorizerOn}
      onAnswer={(answer) => {
        save(answer);
        close();
      }}
    />
  );
}

/** A call to save, and the edits that save it. */
interface SaveCallInput extends Omit<UseInput, "authorizerOn"> {
  readonly choice: CallChoice;
}

/**
 * Saves the call under the step answered: as its authorizer, as a call or,
 * in a queue's slot, as async work.
 */
function saveCall(
  { offer, start, choice, edits }: SaveCallInput,
  { stepId, action, authorizer }: OfferAnswer,
): void {
  if (authorizer !== undefined) {
    edits.addAuthorizer({ callerStepId: stepId, start, choice: authorizer });
    return;
  }
  const kind = offer.steps.find((s) => s.stepId === stepId)?.kind;
  const added = { callerStepId: stepId, start, choice, action };
  if (kind === "async") edits.addAsync(added);
  else edits.add(added);
}
