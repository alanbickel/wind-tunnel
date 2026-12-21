import type { ProjectRecord } from "../../../application/ports/project-record";
import type { Project } from "../../../domain/model/project";
import { loadProject } from "../../persistence/load-project";
import {
  BUNDLED_TEMPLATES,
  type BundledTemplate,
} from "../bundled-template-catalog";
import { registry } from "./run-template";

/** A bundled template, loaded, for the tests that check every template. */
export interface BundledProject {
  /** The template's id, `template-a`. */
  readonly id: string;
  /** The name the traces give it, `Template A`. */
  readonly title: string;
  /** Its JSON, as it ships. */
  readonly document: unknown;
  readonly record: ProjectRecord;
  readonly project: Project;
}

/** Every bundled template, loaded, in the order users see them. */
export const BUNDLED_PROJECTS: readonly BundledProject[] =
  BUNDLED_TEMPLATES.map(toBundledProject);

function toBundledProject({ document }: BundledTemplate): BundledProject {
  const loaded = loadProject(document, registry);
  if (!loaded.ok) throw new Error(JSON.stringify(loaded.issues, null, 2));
  const { record } = loaded;
  const { id } = record.project;
  return {
    id,
    title: titleOf(id),
    document,
    record,
    project: record.project,
  };
}

/** `Template A` for `template-a`. */
function titleOf(id: string): string {
  return `Template ${id.replace(/^template-/, "").toUpperCase()}`;
}
