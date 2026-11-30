import type { Node, NodeProps } from "@xyflow/react";
import styles from "./GroupBoundary.module.css";

/** What a group's boundary carries: the name for its band. */
interface GroupBoundaryData extends Record<string, unknown> {
  readonly label: string;
}

/** A group's boundary as React Flow holds it. */
export type GroupBoundaryFlowNode = Node<GroupBoundaryData>;

/** The node type of a group's boundary: ours, not React Flow's own `group`. */
export const GROUP_NODE_TYPE = "group-boundary";

/**
 * The class on a boundary's wrapper, which Diagram.module.css uses to keep
 * it from taking clicks.
 */
export const GROUP_BOUNDARY_CLASS = "group-boundary";

/**
 * A group's boundary: a dashed line round its boxes, with the name in a
 * band along the top. It's a picture only, so nothing in it takes a click or
 * a tab stop (a later slice of the groups work makes it selectable). The
 * wrapper, which React Flow sizes, is hidden from screen readers by
 * `toFlowGroup`.
 */
export function GroupBoundaryNode({ data }: NodeProps<GroupBoundaryFlowNode>) {
  return (
    <div className={styles.boundary}>
      <div className={styles.name}>{data.label}</div>
    </div>
  );
}

/** The boundary's node type. */
export const GROUP_NODE_TYPES = { [GROUP_NODE_TYPE]: GroupBoundaryNode };
