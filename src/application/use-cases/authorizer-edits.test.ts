import { describe, expect, it } from "vitest";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../domain/components/testing/authorizer-project";
import { sampleRecord } from "../testing/sample-record";
import { AuthorizerEdits } from "./authorizer-edits";

// The fixture's api has edges to auth-fn (Lambda), pool (Cognito), handler
// (Lambda) and queue (SQS), in that order; SQS can't authorize.

const edits = new AuthorizerEdits({ registry: authorizerRegistry() });

describe("AuthorizerEdits", () => {
  // Fails if a neighbour whose type declares no authorizer is offered, the
  // edge order is lost, or a choice's action isn't its type's authorizer
  // action.
  it("offers the caller's neighbours that can authorize, in edge order", () => {
    const project = authorizerProject(apiCalling(HANDLER));

    const choices = edits.choices({
      project,
      workflowId: "w",
      stepId: "api-invoke",
    });

    expect(choices).toEqual([
      {
        componentId: "auth-fn",
        name: "auth-fn",
        label: "auth-fn (Lambda)",
        action: "invoke",
        cached: true,
      },
      {
        componentId: "pool",
        name: "pool",
        label: "pool (Cognito)",
        action: "check-token",
        cached: false,
      },
      {
        componentId: "handler",
        name: "handler",
        label: "handler (Lambda)",
        action: "invoke",
        cached: true,
      },
    ]);
  });

  // Fails if a step that already has an authorizer step is offered another.
  it("offers nothing once the step has an authorizer", () => {
    const project = authorizerProject(apiCalling(LAMBDA_AUTHORIZER, HANDLER));

    expect(
      edits.choices({ project, workflowId: "w", stepId: "api-invoke" }),
    ).toEqual([]);
  });

  // Fails if the use case doesn't hand its registry to the command, which
  // then can't find the authorizer's action and changes nothing.
  it("adds an authorizer with the registry's facts", () => {
    const record = {
      ...sampleRecord,
      project: authorizerProject(apiCalling(HANDLER)),
    };

    const next = edits.add(record, {
      workflowId: "w",
      stepId: "api-invoke",
      callId: "new",
      componentId: "pool",
    });

    expect(next.project.workflows[0]?.root.calls?.[0]).toMatchObject({
      componentId: "pool",
      action: "check-token",
      role: "authorizer",
    });
  });
});
