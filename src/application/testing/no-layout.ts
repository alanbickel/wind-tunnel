import type { Layout } from "../ports/project-record";

/**
 * A layout that places no box and has no groups: for a test that
 * describes a project whose layout it doesn't read, such as a workflow's.
 */
export const NO_LAYOUT: Layout = { nodes: {}, groups: [] };
