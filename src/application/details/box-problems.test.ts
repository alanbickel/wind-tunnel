import { describe, expect, it } from "vitest";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  HANDLER,
} from "../../domain/components/testing/authorizer-project";
import type { Step } from "../../domain/model/project";
import { boxProblemsOf } from "./box-problems";
import type { Selection } from "./selection";

const registry = authorizerRegistry();
const WORKFLOW = { kind: "workflow", workflowId: "w" } as const;

const apiAgain = (id: string): Step => ({
  id,
  componentId: "api",
  action: "invoke",
});

function problemsOf(root: Step, selection: Selection = WORKFLOW) {
  const project = authorizerProject(root);
  return boxProblemsOf({ project, registry }, selection);
}

describe("boxProblemsOf", () => {
  // Fails if three marked steps of one box aren't joined "1, 1.1 and 1.2",
  // or the box gets more than one mark.
  it("names every marked step of a box in one text", () => {
    const root: Step = {
      ...apiCalling(apiAgain("a-1"), apiAgain("a-2")),
      role: "authorizer",
    };

    expect(problemsOf(root)).toEqual([
      { componentId: "api", text: "W's steps 1, 1.1 and 1.2 have problems" },
    ]);
  });

  // Fails if a step with an arrow, or one without an issue, gets a mark on
  // its box.
  it("marks no box for a workflow whose steps have arrows or no issues", () => {
    expect(problemsOf(apiCalling(HANDLER))).toEqual([]);
  });

  // Fails if a step's selection loses its workflow's marks, or any other
  // selection, or none, shows them.
  it("marks for the selected workflow's steps only", () => {
    const root: Step = { ...apiCalling(HANDLER), role: "authorizer" };
    const step = {
      kind: "step",
      workflowId: "w",
      stepId: "table-read",
    } as const;

    expect(problemsOf(root, step)).toHaveLength(1);
    const project = authorizerProject(root);
    const context = { project, registry };
    expect(boxProblemsOf(context, undefined)).toEqual([]);
    const component = { kind: "component", componentId: "api" } as const;
    expect(boxProblemsOf(context, component)).toEqual([]);
  });
});
