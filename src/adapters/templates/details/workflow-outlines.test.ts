import { describe, expect, it } from "vitest";
import type { WorkflowDetails } from "../../../application/details/details";
import { usedByLine } from "../../../application/details/workflow-details";
import { workflowPathText } from "../../../application/details/workflow-path-text";
import { awsDescribeSelection } from "../../../application/testing/aws-describe-selection";
import type { Project, Workflow } from "../../../domain/model/project";
import { BUNDLED_PROJECTS } from "../testing/bundled-projects";
import { outlineLines } from "./outline-lines";
import { NO_LAYOUT } from "../../../application/testing/no-layout";

// The worked example in docs/architecture/workflow-editor.md: each
// template's workflows as Details outlines them, with "Used by", laid out
// as UX design §2.5 step 3 draws an outline, then each one's path line in
// the diagram's text version. Accept an intended change with
// `npx vitest run src/adapters/templates/details --update`, then check the
// guide still matches.

const describeSelection = awsDescribeSelection();

/** A workflow of the project, as Details describes it. */
function detailsOf(project: Project, { id }: Workflow): WorkflowDetails {
  const details = describeSelection.execute({
    project,
    layout: NO_LAYOUT,
    selection: { kind: "workflow", workflowId: id },
  });
  if (details?.kind !== "workflow") throw new Error(`No workflow ${id}`);
  return details;
}

/**
 * A template's workflows, one block each: its name, "Used by", and its
 * outline, then its line in the diagram's text version.
 */
function trace(title: string, project: Project): string {
  const blocks = project.workflows.map((workflow) => {
    const details = detailsOf(project, workflow);
    return [
      details.name,
      usedByLine(details.usedBy),
      ...outlineLines(details.outline, ""),
      `Text version: ${workflowPathText(project, workflow)}`,
    ].join("\n");
  });
  return [`${title}: ${project.name}`, ...blocks].join("\n\n");
}

describe("traces", () => {
  // Fails if a template's outline, its numbers, its labels, its "Used by",
  // or its path line change without the guide's trace changing too.
  it("each template's workflows, as Details outlines them", async () => {
    const traces = BUNDLED_PROJECTS.map((t) => trace(t.title, t.project));
    const text = `${traces.join("\n\n")}\n`;

    await expect(text).toMatchFileSnapshot("workflow-outlines.txt");
  });
});
