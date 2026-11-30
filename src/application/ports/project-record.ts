import type { Project } from "../../domain/model/project";

// What the application stores and loads: a domain `Project` plus the facts
// about it that aren't part of the simulation model (ADR-0008). Adapters map
// a record to and from the persisted document format; the application never
// sees that format.

/** A canvas position. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * A visual group (ADR-0026): a labeled boundary on the canvas, drawn to
 * fit the components it lists. It changes nothing in a run.
 */
export interface Group {
  /** Unique among the project's groups, from the `IdGenerator` port. */
  readonly id: string;
  /** Unique among groups, ignoring case and the spaces around it. */
  readonly name: string;
  /**
   * The components in it, in the order they joined. At least one, since a
   * group can't be empty, and a component is in at most one group.
   */
  readonly componentIds: readonly string[];
}

/** The canvas: where each component sits, and the visual groups. */
export interface Layout {
  /** Each component's box's top left, keyed by component ID. */
  readonly nodes: Readonly<Record<string, Point>>;
  /** In the order they were made. */
  readonly groups: readonly Group[];
}

/** The template a project was created from. */
export interface ProjectSource {
  readonly templateId: string;
  readonly templateVersion: number;
}

export interface ProjectRecord {
  readonly project: Project;
  /** ISO 8601, in the `Clock` port's format. */
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly source?: ProjectSource;
  readonly layout: Layout;
}

/** Enough to show a project in a list without loading it. */
export interface ProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly updatedAt: string;
}

/** The list entry for a saved record. Repositories use it to build `list()`. */
export function summaryOf({
  project,
  updatedAt,
}: ProjectRecord): ProjectSummary {
  return {
    id: project.id,
    name: project.name,
    ...(project.description === undefined
      ? {}
      : { description: project.description }),
    updatedAt,
  };
}
