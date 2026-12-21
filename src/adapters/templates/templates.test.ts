import { describe, expect, it } from "vitest";
import { BUNDLED_PROJECTS } from "./testing/bundled-projects";

const [first, ...others] = BUNDLED_PROJECTS;
if (first === undefined) throw new Error("no bundled templates");

// That every template loads through every validation stage is checked where
// `BUNDLED_PROJECTS` is built, which throws on an invalid template.
describe.each(BUNDLED_PROJECTS)("$id", ({ record }) => {
  // Fails if a component of the template has no position in its layout, or
  // the layout places one the architecture doesn't have.
  it("places every component on the canvas", () => {
    const ids = record.project.architecture.components.map((c) => c.id).sort();
    expect(Object.keys(record.layout.nodes).sort()).toEqual(ids);
  });
});

describe("the templates", () => {
  // Fails if one template's workloads drift from the first's, e.g. a
  // different seed in Template B's long rush.
  it.each(others)(
    "share their workloads, so their results can be compared: $id",
    ({ project }) => {
      expect(project.workloads).toEqual(first.project.workloads);
    },
  );

  // Fails if a workload is added ahead of the lunch rush, which would make it
  // the default in the run panel and the CLI.
  it("start with the lunch rush, so it's the default", () => {
    expect(first.project.workloads.map((w) => w.id)).toEqual([
      "lunch-rush",
      "steady-day",
      "long-rush",
    ]);
  });
});
