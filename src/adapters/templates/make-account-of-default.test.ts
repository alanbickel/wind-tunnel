import { describe, expect, it } from "vitest";
import { makeAccountOfDefault } from "../../application/edits/account-group-edits";
import type { ProjectRecord } from "../../application/ports/project-record";
import { simulateWithMetrics } from "../../domain/metrics/metrics-collector";
import type { Project } from "../../domain/model/project";
import templateA from "./template-a.json";
import templateB from "./template-b.json";
import { loadTemplate, registry } from "./testing/run-template";

// "Make it an account" moves every component of the default account into one
// new account with no quotas. The members share every quota at its default
// either way, so a run gives the same result.

/** The template with every component in the default account, and a short first workload. */
function inDefaultAccount(template: unknown): Project {
  const project = loadTemplate(template);
  const [first, ...others] = project.workloads;
  if (first === undefined) throw new Error("the template has no workload");
  return {
    ...project,
    architecture: { ...project.architecture, accountGroups: [] },
    workloads: [{ ...first, durationMs: 10_000 }, ...others],
  };
}

/** What a run says about each component, which an account's id doesn't change. */
function componentsOf(project: Project): unknown {
  const workloadId = project.workloads[0]?.id ?? "";
  const { snapshots } = simulateWithMetrics({ project, workloadId, registry });
  return snapshots.map((snapshot) => snapshot.components);
}

describe("makeAccountOfDefault on a bundled template", () => {
  // Fails if making an account of the default account changes a run, e.g. if
  // the new account's quotas weren't the types' defaults, or if it left a
  // component behind in the implicit account.
  it.each([
    ["Template A", templateA],
    ["Template B", templateB],
  ])("leaves %s's run as it was", (_name, template) => {
    const project = inDefaultAccount(template);
    const record = { project } as ProjectRecord;

    const made = makeAccountOfDefault(record, { groupId: "made" });

    expect(made.project.architecture.accountGroups).toHaveLength(1);
    expect(componentsOf(made.project)).toEqual(componentsOf(project));
  });
});
