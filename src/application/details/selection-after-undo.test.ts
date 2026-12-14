import { describe, expect, it } from "vitest";
import { renameComponent, removeComponent } from "../edits/component-edits";
import { removeEdge } from "../edits/edge-edits";
import { addWorkflow } from "../edits/workflow-edits";
import { addWorkload, removeWorkload } from "../edits/workload-edits";
import {
  addToGroup,
  makeGroup,
  removeFromGroup,
  removeGroup,
} from "../edits/group-edits";
import type { ProjectRecord } from "../ports/project-record";
import { sampleRecord } from "../testing/sample-record";
import type { Selection } from "./selection";
import { selectionAfterUndo } from "./selection-after-undo";

const sample = sampleRecord;
const withoutTable = removeComponent(sampleRecord, {
  componentId: "table",
});
/** The sample record with another project, its layout as it was. */
function withProject(project: ProjectRecord["project"]): ProjectRecord {
  return { ...sample, project };
}

const withoutEdge = removeEdge(sampleRecord, { edgeId: "api-fn" });

describe("selectionAfterUndo", () => {
  // Fails if an undo that brings a component back, or takes the finding's
  // component away, moves or clears a selected finding: it's of the run,
  // not the project.
  it("keeps a selected finding through any undo", () => {
    const finding: Selection = {
      kind: "finding",
      key: {
        kind: "k",
        componentId: "table",
        reason: undefined,
        limitName: undefined,
      },
      accounts: { accountIds: [], memberIds: [] },
    };

    const changes = [
      selectionAfterUndo({
        from: withoutTable,
        to: sample,
        selection: finding,
      }),
      selectionAfterUndo({
        from: sample,
        to: withoutTable,
        selection: finding,
      }),
    ];

    expect(changes).toEqual([{ kind: "keep" }, { kind: "keep" }]);
  });

  // Fails if bringing back a component and its edges selects an edge, or
  // nothing, so the undone remove isn't selected again (UX §4.1).
  it("selects a component brought back with its edges", () => {
    const change = selectionAfterUndo({
      from: withoutTable,
      to: sample,
      selection: undefined,
    });

    expect(change).toEqual({
      kind: "select",
      selection: { kind: "component", componentId: "table" },
    });
  });

  // Fails if bringing back only an edge leaves the selection as it was.
  it("selects an edge brought back on its own", () => {
    const change = selectionAfterUndo({
      from: withoutEdge,
      to: sample,
      selection: { kind: "component", componentId: "fn" },
    });

    expect(change).toEqual({
      kind: "select",
      selection: { kind: "edge", edgeId: "api-fn" },
    });
  });

  // Fails if bringing a workload back, as undoing its remove does, leaves
  // nothing selected, or a redo of its add doesn't select it.
  it("selects a workload brought back", () => {
    const added = addWorkload(sampleRecord, { workloadId: "new" });
    const removed = removeWorkload(sampleRecord, {
      workloadId: "steady",
    });

    expect(
      selectionAfterUndo({ from: removed, to: sample, selection: undefined }),
    ).toEqual({
      kind: "select",
      selection: { kind: "workload", workloadId: "steady" },
    });
    expect(
      selectionAfterUndo({ from: sample, to: added, selection: undefined }),
    ).toEqual({
      kind: "select",
      selection: { kind: "workload", workloadId: "new" },
    });
  });

  // Fails if an undo that brings a workload back moves a selected
  // workflow, or a step in it, off what the user is reading (UX §4.1).
  it("keeps a selected workflow or step through an undo that brings a workload back", () => {
    const removed = removeWorkload(sampleRecord, {
      workloadId: "steady",
    });
    const workflow = { kind: "workflow", workflowId: "read" } as const;
    const step = {
      kind: "step",
      workflowId: "read",
      stepId: "table-read",
    } as const;

    const changes = [workflow, step].map((selection) =>
      selectionAfterUndo({ from: removed, to: sample, selection }),
    );

    expect(changes).toEqual([{ kind: "keep" }, { kind: "keep" }]);
  });

  // Fails if undoing the add of the selected workload keeps the selection,
  // so Details would show a workload that isn't there.
  it("clears a selected workload the undo takes away", () => {
    const added = addWorkload(sampleRecord, { workloadId: "new" });

    expect(
      selectionAfterUndo({
        from: added,
        to: sample,
        selection: { kind: "workload", workloadId: "new" },
      }),
    ).toEqual({ kind: "clear" });
  });

  // Fails if taking away the selected component or edge keeps the
  // selection, so Details would show something that isn't there.
  it("clears a selection the undo or redo takes away", () => {
    const component = { kind: "component", componentId: "table" } as const;
    const edge = { kind: "edge", edgeId: "api-fn" } as const;

    const changes = [
      selectionAfterUndo({
        from: sample,
        to: withoutTable,
        selection: component,
      }),
      selectionAfterUndo({ from: sample, to: withoutEdge, selection: edge }),
    ];

    expect(changes).toEqual([{ kind: "clear" }, { kind: "clear" }]);
  });

  // Fails if a step or a workflow is kept once the undo or redo takes it
  // away, or a step is looked for in another workflow than its own. No
  // edit removes a step yet (#117), so the projects are built here.
  it("clears a selected step or workflow the undo or redo takes away", () => {
    const [read] = sample.project.workflows;
    if (read === undefined) throw new Error("sample has no workflow");
    const withoutWorkflow = withProject({ ...sample.project, workflows: [] });
    const withoutStep = withProject({
      ...sample.project,
      workflows: [{ ...read, root: { ...read.root, calls: [] } }],
    });
    const step = {
      kind: "step",
      workflowId: "read",
      stepId: "table-read",
    } as const;
    const elsewhere = { ...step, workflowId: "other" };
    const workflow = { kind: "workflow", workflowId: "read" } as const;

    const changes = [
      selectionAfterUndo({ from: sample, to: withoutStep, selection: step }),
      selectionAfterUndo({
        from: sample,
        to: withoutWorkflow,
        selection: step,
      }),
      selectionAfterUndo({ from: sample, to: sample, selection: elsewhere }),
      selectionAfterUndo({
        from: sample,
        to: withoutWorkflow,
        selection: workflow,
      }),
    ];

    expect(changes).toEqual([
      { kind: "clear" },
      { kind: "clear" },
      { kind: "clear" },
      { kind: "clear" },
    ]);
  });

  // Fails if an edit that leaves a selected step or workflow in the
  // project clears it, as Undo after a rename would.
  it("keeps a selected step or workflow that's still there", () => {
    const renamed = renameComponent(sampleRecord, {
      componentId: "table",
      name: "Orders",
    });

    const changes = [
      selectionAfterUndo({
        from: renamed,
        to: sample,
        selection: { kind: "step", workflowId: "read", stepId: "table-read" },
      }),
      selectionAfterUndo({
        from: renamed,
        to: sample,
        selection: { kind: "workflow", workflowId: "read" },
      }),
    ];

    expect(changes).toEqual([{ kind: "keep" }, { kind: "keep" }]);
  });

  // Fails if undoing a remove takes the selection off a step or workflow
  // that's still there, to the component it brought back, so the outline
  // that shows the step's issue going would close.
  it("keeps a selected step or workflow through an undo that brings a component back", () => {
    const step = {
      kind: "step",
      workflowId: "read",
      stepId: "table-read",
    } as const;
    const workflow = { kind: "workflow", workflowId: "read" } as const;

    const changes = [
      selectionAfterUndo({ from: withoutTable, to: sample, selection: step }),
      selectionAfterUndo({
        from: withoutTable,
        to: sample,
        selection: workflow,
      }),
    ];

    expect(changes).toEqual([{ kind: "keep" }, { kind: "keep" }]);
  });

  // Fails if a change that leaves the selected thing in the project, or a
  // remove of something else, clears or changes the selection.
  it("keeps a selection that's still there", () => {
    const renamed = renameComponent(sampleRecord, {
      componentId: "table",
      name: "Orders",
    });
    const fn = { kind: "component", componentId: "fn" } as const;

    const changes = [
      selectionAfterUndo({ from: renamed, to: sample, selection: fn }),
      selectionAfterUndo({ from: sample, to: withoutTable, selection: fn }),
      selectionAfterUndo({
        from: sample,
        to: withoutTable,
        selection: undefined,
      }),
    ];

    expect(changes).toEqual([
      { kind: "keep" },
      { kind: "keep" },
      { kind: "keep" },
    ]);
  });
});

describe("selectionAfterUndo of an added workflow", () => {
  // Fails if undoing an add keeps a selection that points at the workflow
  // it took away, so Details would show a workflow that isn't there.
  it("clears a selection that pointed at the workflow", () => {
    const added = addWorkflow(sampleRecord, {
      workflowId: "wf-new",
      rootStepId: "step-new",
      name: "Get order",
      componentId: "table",
      action: "read",
    });

    const change = selectionAfterUndo({
      from: added,
      to: sample,
      selection: { kind: "workflow", workflowId: "wf-new" },
    });

    expect(change).toEqual({ kind: "clear" });
  });

  // Fails if undoing an add clears a draft: it isn't in the project, so no
  // undo takes it away.
  it("keeps a new-workflow draft", () => {
    const change = selectionAfterUndo({
      from: sample,
      to: sample,
      selection: { kind: "new-workflow" },
    });

    expect(change).toEqual({ kind: "keep" });
  });

  // Fails if a workload that's still in the project is cleared, or one the
  // project no longer has is kept, so Details would show what isn't there.
  it("keeps a selected workload that's still there, and clears one that isn't", () => {
    const withoutWorkloads = withProject({ ...sample.project, workloads: [] });
    const workload = { kind: "workload", workloadId: "steady" } as const;

    const changes = [
      selectionAfterUndo({ from: sample, to: sample, selection: workload }),
      selectionAfterUndo({
        from: sample,
        to: withoutWorkloads,
        selection: workload,
      }),
    ];

    expect(changes).toEqual([{ kind: "keep" }, { kind: "clear" }]);
  });
});

describe("selectionAfterUndo of a group", () => {
  const backend = { kind: "group", groupId: "backend" } as const;
  const withoutBackend = removeGroup(sampleRecord, { groupId: "backend" });

  // Fails if undoing a group's remove leaves nothing selected, so the
  // group the user removed isn't selected again (UX §5).
  it("selects a group brought back", () => {
    const change = selectionAfterUndo({
      from: withoutBackend,
      to: sample,
      selection: undefined,
    });

    expect(change).toEqual({ kind: "select", selection: backend });
  });

  // Fails if an undo that takes away the selected group keeps it, so the
  // inspector would show a group that isn't there; or one that leaves it
  // there, as undoing a move does, clears it.
  it("clears a selected group the undo takes away, and keeps one that stays", () => {
    const made = makeGroup(sampleRecord, {
      groupId: "solo",
      componentId: "api",
    });

    const changes = [
      selectionAfterUndo({
        from: sample,
        to: withoutBackend,
        selection: backend,
      }),
      selectionAfterUndo({ from: made, to: sample, selection: backend }),
    ];

    expect(changes).toEqual([{ kind: "clear" }, { kind: "keep" }]);
  });

  // Fails if undoing a move that emptied another group, and so brings it
  // back, moves the selection off the group the user was working in.
  it("keeps the selected group when the undo brings back an emptied one", () => {
    const made = makeGroup(sampleRecord, {
      groupId: "solo",
      componentId: "api",
    });
    const moved = addToGroup(made, { groupId: "backend", componentId: "api" });

    const change = selectionAfterUndo({
      from: moved,
      to: made,
      selection: backend,
    });

    expect(change).toEqual({ kind: "keep" });
  });

  // Fails if a component brought back with the group it was the last in
  // selects the group: the component is what the user removed.
  it("selects a component brought back with its group, not the group", () => {
    const alone = removeFromGroup(sampleRecord, { componentId: "fn" });
    const gone = removeComponent(alone, { componentId: "table" });

    const change = selectionAfterUndo({
      from: gone,
      to: alone,
      selection: undefined,
    });

    expect(change).toEqual({
      kind: "select",
      selection: { kind: "component", componentId: "table" },
    });
  });
});
