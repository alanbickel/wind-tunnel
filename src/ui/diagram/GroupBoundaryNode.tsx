import type { ReactNode } from "react";
import type { Node, NodeProps } from "@xyflow/react";
import styles from "./GroupBoundary.module.css";
import type { DiagramGroupKind, DiagramStatus } from "./diagram-model";
import { StatusBadge } from "./StatusBadge";
import { GROUP_NODE_TYPE, groupDescriptionIdOf } from "./group-node";

/** What a group's boundary carries: the group, its kind and name for the band, and what a screen reader is told to do with it. */
interface GroupBoundaryData extends Record<string, unknown> {
  readonly groupId: string;
  readonly label: string;
  readonly kind: DiagramGroupKind;
  /** Whether an account's band says "▲ over-reserved". */
  readonly overReserved: boolean;
  /** An account's badge from the run on screen; undefined for none. */
  readonly status: DiagramStatus | undefined;
  /** Undefined for a boundary that can't be selected (a read-only diagram's). */
  readonly description: string | undefined;
}

/** A group's boundary as React Flow holds it. */
export type GroupBoundaryFlowNode = Node<GroupBoundaryData>;

/** A cloud, drawn as strokes in `currentColor`; decorative, so hidden from screen readers. */
function CloudIcon() {
  return (
    <svg
      className={styles.cloud}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6.657 18c-2.572 0-4.657-2.007-4.657-4.483s2.085-4.482 4.657-4.482c.393-1.762 1.794-3.2 3.675-3.773 1.88-.572 3.956-.193 5.444 1 1.488 1.19 2.162 3.007 1.77 4.769h.99c1.913 0 3.464 1.56 3.464 3.486 0 1.927-1.551 3.487-3.465 3.487z" />
    </svg>
  );
}

/** The band's contents: a visual group's name, or an account's icon, name, and "Account". */
const BANDS: Record<DiagramGroupKind, (data: GroupBoundaryData) => ReactNode> =
  {
    visual: ({ label }) => label,
    account: ({ label, overReserved, status }) => (
      <>
        <CloudIcon />
        {label} <span className={styles.accountKind}>· Account</span>
        {status !== undefined && (
          <>
            {" "}
            <StatusBadge status={status} />
          </>
        )}
        {overReserved && (
          <>
            {" "}
            <span className={styles.overReserved}>
              <span aria-hidden="true">▲ </span>over-reserved
            </span>
          </>
        )}
      </>
    ),
  };

/** The class each kind's boundary adds to the base one. */
const KIND_CLASSES: Record<DiagramGroupKind, string> = {
  visual: "",
  account: styles.account ?? "",
};

/** The class each kind's band adds to the base one. */
const BAND_CLASSES: Record<DiagramGroupKind, string> = {
  visual: "",
  account: styles.accountName ?? "",
};

/**
 * A group's boundary: a dashed line round a visual group's boxes, or a solid
 * tinted one round an account's, with the name in a band along the top. A
 * click on it selects the group. When it can be selected it also holds the
 * description the wrapper points `aria-describedby` at, since React Flow's
 * own describes a box.
 */
export function GroupBoundaryNode({ data }: NodeProps<GroupBoundaryFlowNode>) {
  return (
    <div
      className={[styles.boundary, KIND_CLASSES[data.kind]].join(" ")}
      data-kind={data.kind}
    >
      <div className={[styles.name, BAND_CLASSES[data.kind]].join(" ")}>
        {BANDS[data.kind](data)}
      </div>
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
