import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../domain/components/aws";
import type {
  AccountGroup,
  Project,
  Workflow,
} from "../../domain/model/project";
import { validateArchitecture } from "../../domain/model/validate-architecture";
import { projectWithRunIssue } from "../testing/project-with-run-issue";
import { sampleRecord } from "../testing/sample-record";
import { workloadRunChecks } from "./workload-run-checks";

const registry = createAwsComponentRegistry();

const checksOf = (project: Project) => workloadRunChecks({ project, registry });

/** "Write item" under another ID and name: the same missing component. */
function writeAgain(): Workflow {
  const [, write] = projectWithRunIssue.workflows;
  if (write === undefined) throw new Error("The fixture has Write item");
  return { ...write, id: "write-again", name: "Write again" };
}

describe("workloadRunChecks", () => {
  // Fails if a workload's check leaves out its mix's workflows' issues, or
  // one workload's issues stop another.
  it("gives a workload its workflows' issues, and leaves a sound one alone", () => {
    const checks = checksOf(projectWithRunIssue);

    expect(checks.get("steady")).toEqual({
      workloadId: "steady",
      canRun: true,
      ownIssues: [],
      problems: undefined,
      issues: [],
      reasons: [],
      summary: "",
      ownSummary: "",
      cantRunLead: "",
      ownReasons: [],
      accountIssues: [],
    });
    expect(checks.get("write-rush")).toEqual({
      workloadId: "write-rush",
      canRun: false,
      // The workflow's step issue isn't the workload's own.
      ownIssues: [],
      problems: undefined,
      issues: [
        {
          path: ["workflows", 1, "root", "calls", 0, "calls", 0, "componentId"],
          message:
            "Write item calls a component that isn't in the architecture any more.",
        },
      ],
      reasons: [
        "Write item calls a component that isn't in the architecture any more.",
      ],
      summary:
        "Write rush can't run yet: Write item calls a component that isn't in the architecture any more.",
      ownSummary:
        "Write rush can't run yet: Write item calls a component that isn't in the architecture any more.",
      cantRunLead: "Write rush can't run yet:",
      // Fails if the reason stops naming its step, or the link selects
      // another step than the one with the issue.
      ownReasons: [
        {
          lead: "",
          step: {
            name: "Write item's step",
            selection: {
              kind: "step",
              workflowId: "write",
              stepId: "write-orders-db-write",
            },
          },
          tail: " calls a component that isn't in the architecture any more.",
        },
      ],
      accountIssues: [],
    });
  });

  // Fails if a broken workflow that no workload runs stops one.
  it("ignores a workflow that isn't in the workload's mix", () => {
    const project = {
      ...projectWithRunIssue,
      workloads: sampleRecord.project.workloads,
    };
    expect(checksOf(project).get("steady")?.canRun).toBe(true);
  });

  // Fails if groupByIssue stops grouping, or the workload's own issues are
  // left out or put after its workflows'.
  it("says an issue workflows share once, after the workload's own", () => {
    const [steady, writeRush] = projectWithRunIssue.workloads;
    if (steady === undefined || writeRush === undefined) {
      throw new Error("The fixture has two workloads");
    }
    const mix = [...writeRush.mix, { workflowId: "write-again", weight: 1 }];
    const project = {
      ...projectWithRunIssue,
      workflows: [...projectWithRunIssue.workflows, writeAgain()],
      workloads: [steady, { ...writeRush, mix, profile: [] }],
    };

    const check = checksOf(project).get("write-rush");

    expect(check?.summary).toBe(
      "Write rush can't run yet: The profile has no points. Write item and Write again call a component that isn't in the architecture any more.",
    );
    // Fails if the problem count includes the workflows' step issues: the
    // workload's row would count problems Details shows on its steps.
    expect(check?.problems).toBe("1 problem");
    expect(check?.ownIssues.map((issue) => issue.message)).toEqual([
      "The profile has no points.",
    ]);
    expect(check?.issues.map((issue) => issue.message)).toEqual([
      "The profile has no points.",
      "Write item calls a component that isn't in the architecture any more.",
      "Write again calls a component that isn't in the architecture any more.",
    ]);
  });

  // Fails if step issues are grouped by anything the sentence doesn't say,
  // such as the removed component's ID: the two calls read the same.
  it("says a reason once, however many issues read as it", () => {
    const [, write] = projectWithRunIssue.workflows;
    if (write === undefined) throw new Error("The fixture has Write item");
    const twoGone: Workflow = {
      ...write,
      root: {
        id: "api-invoke",
        componentId: "api",
        action: "invoke",
        calls: [
          { id: "gone-1-invoke", componentId: "gone-1", action: "invoke" },
          { id: "gone-2-invoke", componentId: "gone-2", action: "invoke" },
        ],
      },
    };
    const [read] = projectWithRunIssue.workflows;
    if (read === undefined) throw new Error("The fixture has Read item");
    const project = { ...projectWithRunIssue, workflows: [read, twoGone] };

    const check = checksOf(project).get("write-rush");

    expect(check?.issues).toHaveLength(2);
    expect(check?.reasons).toEqual([
      "Write item calls a component that isn't in the architecture any more.",
    ]);
  });

  // Fails if step issues are grouped by the removed component's ID: Write
  // item would be named again, in a second sentence for gone-2.
  it("names each workflow once when their removed components overlap", () => {
    const calling = (id: string, name: string, componentIds: string[]) => ({
      id,
      name,
      root: {
        id: `${id}-api`,
        componentId: "api",
        action: "invoke" as const,
        calls: componentIds.map((componentId) => ({
          id: `${id}-${componentId}`,
          componentId,
          action: "invoke" as const,
        })),
      },
    });
    const project: Project = {
      ...projectWithRunIssue,
      workflows: [
        calling("read", "Read item", ["gone-1"]),
        calling("write", "Write item", ["gone-1", "gone-2"]),
      ],
      workloads: [
        {
          id: "both",
          name: "Both",
          durationMs: 5_000,
          seed: 1,
          mix: [
            { workflowId: "read", weight: 1 },
            { workflowId: "write", weight: 1 },
          ],
          profile: [{ atMs: 0, requestsPerSec: 20 }],
        },
      ],
    };

    expect(checksOf(project).get("both")?.summary).toBe(
      "Both can't run yet: Read item and Write item call a component that isn't in the architecture any more.",
    );
  });

  // Fails if the phrases name components by ID.
  it("names components by name", () => {
    const [read] = sampleRecord.project.workflows;
    if (read === undefined) throw new Error("The sample has a workflow");
    const skipsFn: Workflow = {
      ...read,
      root: {
        id: "api-invoke-3",
        componentId: "api",
        action: "invoke",
        calls: [{ id: "table-read", componentId: "table", action: "read" }],
      },
    };
    const project = { ...sampleRecord.project, workflows: [skipsFn] };

    expect(checksOf(project).get("steady")?.reasons).toEqual([
      "Read item calls Table from API, which has no edge to it.",
    ]);
  });

  describe("over-reserved concurrency", () => {
    /** The sample project, its function `fn` reserving `n`, in the given groups. */
    const reserving = (
      n: number,
      accountGroups: AccountGroup[] = [],
    ): Project => {
      const { architecture } = sampleRecord.project;
      return {
        ...sampleRecord.project,
        architecture: {
          ...architecture,
          accountGroups,
          components: architecture.components.map((c) =>
            c.id === "fn"
              ? {
                  ...c,
                  config: { ...(c.config as object), reservedConcurrency: n },
                }
              : c,
          ),
        },
      };
    };

    // Fails if reservations leaving under 100 unreserved don't stop a run in
    // the implicit account, or if they stop a save.
    it("stops every run in the implicit account, but not a save", () => {
      const project = reserving(950);

      expect(validateArchitecture(project)).toEqual([]);
      const check = checksOf(project).get("steady");
      expect(check?.canRun).toBe(false);
      expect(check?.reasons).toEqual([
        "In the default account, the Lambda functions reserve 950 in all, but at most 900 can be reserved: AWS keeps 100 unreserved.",
      ]);
      expect(check?.issues[0]?.path).toEqual(["architecture", "components"]);
    });

    // Fails if the check uses the default quota for a group, or names the
    // account by anything but its group's name.
    it("uses an account group's quota and name", () => {
      const group: AccountGroup = {
        id: "g",
        name: "Prod",
        componentIds: ["fn"],
        quotas: { lambda: { concurrency: 500 } },
      };

      expect(checksOf(reserving(400, [group])).get("steady")?.canRun).toBe(
        true,
      );
      expect(checksOf(reserving(401, [group])).get("steady")?.reasons).toEqual([
        "In Prod, the Lambda functions reserve 401 in all, but at most 400 can be reserved: AWS keeps 100 unreserved.",
      ]);
    });

    // Fails if an account's reason leaks into a workload's own summary, which
    // would list the workload in the overview's problems beside the account
    // issue, or if the issue stays out of the workload's account issues.
    it("keeps an account's reason out of the workload's own summary", () => {
      const check = checksOf(reserving(950)).get("steady");

      expect(check?.canRun).toBe(false);
      expect(check?.summary).toContain("reserve 950 in all");
      expect(check?.ownSummary).toBe("");
      expect(check?.accountIssues.map((i) => i.reasonText)).toEqual([
        "the default account's functions reserve too much",
      ]);
    });

    // Fails if a workload with a problem of its own loses it from its own
    // summary when an account issue is there too, or says the account's in it.
    it("lists a workload's own reasons only, beside an account issue", () => {
      const project = reserving(950);
      const broken = {
        ...project,
        workloads: project.workloads.map((w) => ({ ...w, mix: [] })),
      };

      const check = checksOf(broken).get("steady");

      expect(check?.ownSummary).toBe(
        "Steady can't run yet: The mix has no workflows.",
      );
      expect(check?.accountIssues).toHaveLength(1);
    });

    // Fails if a quota that doesn't parse makes the check throw, as it would
    // from a loaded project whose quotas weren't checked on edit.
    it("finds no over-reservation, and doesn't throw, for invalid quotas", () => {
      const group: AccountGroup = {
        id: "g",
        name: "Prod",
        componentIds: ["fn"],
        quotas: { lambda: { concurrency: -1 } },
      };

      expect(() => checksOf(reserving(950, [group]))).not.toThrow();
      expect(
        checksOf(reserving(950, [group])).get("steady")?.reasons,
      ).not.toContainEqual(expect.stringContaining("reserve"));
    });

    // Fails if a reservation that fits stops a run.
    it("lets a run go when the reservations leave 100 unreserved", () => {
      expect(checksOf(reserving(900)).get("steady")?.canRun).toBe(true);
    });
  });
});
