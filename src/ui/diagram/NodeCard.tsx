import type { DiagramNode } from "./diagram-model";
import { ComponentIcon } from "./ComponentIcon";
import styles from "./NodeCard.module.css";
import { StatusBadge } from "./StatusBadge";

export interface NodeCardProps {
  readonly node: DiagramNode;
  /** What the ▲ on the box's corner says; none for no ▲. It's apart from the run badge. */
  readonly problem?: string | undefined;
}

/**
 * A box's content: the type's icon, the name, the type in words, and after
 * a run a badge saying how the component did.
 */
export function NodeCard({ node, problem }: NodeCardProps) {
  return (
    <div className={styles.card}>
      {problem !== undefined && (
        <span
          className={styles.problem}
          role="img"
          aria-label={problem}
          title={problem}
        >
          ▲
        </span>
      )}
      <div className={styles.heading}>
        <ComponentIcon type={node.icon} />
        <div className={styles.text}>
          <strong className={styles.name}>{node.label}</strong>
          <small className={styles.type}>{node.caption}</small>
        </div>
      </div>
      {node.status && <StatusBadge status={node.status} />}
    </div>
  );
}
