import type { Node, NodeProps } from "@xyflow/react";
import styles from "./GroupBoundary.module.css";
import { GROUP_NODE_TYPE, groupDescriptionIdOf } from "./group-node";

/** What a group's boundary carries: the group, its name for the band, and what a screen reader is told to do with it. */
interface GroupBoundaryData extends Record<string, unknown> {
  readonly groupId: string;
  readonly label: string;
  /** Undefined for a boundary that can't be selected (a read-only diagram's). */
  readonly description: string | undefined;
}

/** A group's boundary as React Flow holds it. */
export type GroupBoundaryFlowNode = Node<GroupBoundaryData>;

/**
 * A group's boundary: a dashed line round its boxes, with the name in a
 * band along the top. A click on it selects the group. When it can be
 * selected it also holds the description the wrapper points
 * `aria-describedby` at, since React Flow's own describes a box.
 */
export function GroupBoundaryNode({ data }: NodeProps<GroupBoundaryFlowNode>) {
  return (
    <div className={styles.boundary}>
      <div className={styles.name}>{data.label}</div>
      {data.description !== undefined && (
        <span hidden id={groupDescriptionIdOf(data.groupId)}>
          {data.description}
        </span>
      )}
    </div>
  );
}

/** The boundary's node type. */
export const GROUP_NODE_TYPES = { [GROUP_NODE_TYPE]: GroupBoundaryNode };
