// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CallOffer } from "../../application/details/call-offers";
import type { AuthorizerChoice } from "../../application/use-cases/authorizer-edits";
import type { CallChoice } from "../../application/use-cases/call-choices";
import {
  OfferQuestionForm,
  type AuthorizerOption,
  type OfferAnswer,
} from "./OfferQuestionForm";

// The target is in the path twice: step "a" can't take an authorizer (it has
// one already), and step "b" can.

const offer: CallOffer = {
  workflowId: "w",
  edgeId: "e",
  targetId: "fn",
  label: "Add a call from API to Function",
  steps: [
    { stepId: "a", number: "1", label: "API · invoke", kind: "call" },
    { stepId: "b", number: "2", label: "API · invoke", kind: "call" },
  ],
  stepId: undefined,
};

const authorizer: AuthorizerChoice = {
  componentId: "fn",
  name: "Function",
  label: "Function",
  action: "invoke",
  cached: false,
};

const option: AuthorizerOption = {
  choice: authorizer,
  callerName: "API",
  afterName: "Table",
};

function choiceWith(actions: CallChoice["actions"]): CallChoice {
  return { componentId: "fn", name: "Function", label: "Function", actions };
}

function renderForm(actions: CallChoice["actions"]) {
  const onAnswer = vi.fn<(answer: OfferAnswer) => void>();
  render(
    <OfferQuestionForm
      offer={offer}
      choice={choiceWith(actions)}
      authorizerOn={(stepId) => (stepId === "b" ? option : undefined)}
      onAnswer={onAnswer}
    />,
  );
  return onAnswer;
}

function pick(label: string, value: string): void {
  fireEvent.change(screen.getByRole("combobox", { name: label }), {
    target: { value },
  });
}

describe("OfferQuestionForm", () => {
  afterEach(cleanup);

  // Fails if "Add as" is asked before a step is chosen, asked for a step that
  // can't take an authorizer, or not asked once a step that can is chosen.
  it("asks 'Add as' only once the chosen step can take an authorizer", () => {
    renderForm(["invoke"]);
    expect(screen.queryByRole("combobox", { name: "Add as" })).toBeNull();

    pick("Under step", "a");
    expect(screen.queryByRole("combobox", { name: "Add as" })).toBeNull();

    pick("Under step", "b");
    expect(screen.getByRole("combobox", { name: "Add as" })).toBeTruthy();
  });

  // Fails if choosing the authorizer saves under another step than the one
  // picked (the authorizer would go on the wrong step), saves a call, or asks
  // for an action the authorizer doesn't need.
  it("saves the authorizer under the step that was picked", () => {
    const onAnswer = renderForm(["invoke", "read"]);
    pick("Under step", "b");

    pick("Add as", "authorizer");

    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      stepId: "b",
      action: "invoke",
      authorizer,
    });
  });

  // Fails if a call with several actions saves before "Action" is answered,
  // or "Action" isn't asked after "Add as" is answered "call".
  it("asks which action after 'Add as' is a call, then saves under the picked step", () => {
    const onAnswer = renderForm(["invoke", "read"]);
    pick("Under step", "b");

    pick("Add as", "call");

    expect(onAnswer).not.toHaveBeenCalled();
    pick("Action", "read");
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      stepId: "b",
      action: "read",
    });
  });

  // Fails if "Add as" stays chosen, or the authorizer saves, after the step
  // changes to one that can't take an authorizer: the call would be an
  // authorizer where none can go.
  it("saves an ordinary call when the step changes to one that can't take an authorizer", () => {
    const onAnswer = renderForm(["invoke"]);
    pick("Under step", "b");
    expect(onAnswer).not.toHaveBeenCalled();

    pick("Under step", "a");

    expect(screen.queryByRole("combobox", { name: "Add as" })).toBeNull();
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      stepId: "a",
      action: "invoke",
    });
  });
});
