import { useId } from "react";
import type {
  AccountDetails,
  DefaultAccountDetails,
  GroupMember,
} from "../../application/details/details";
import { Button } from "../shared/Button";
import styles from "./GroupSections.module.css";
import type { ProjectSelection } from "./useSelection";

/** What an account's or the default account's inspector needs. */
interface AccountBodyProps<D> {
  readonly details: D;
  /** Selects a component, from its name, without moving the opener. */
  readonly onSelect: ProjectSelection["selectWithin"];
}

/**
 * An account's inspector, under its heading (UX design §4, "Accounts"): its
 * name, as text, and its components, each of which selects its box. Its
 * edits and quotas come in later parts.
 */
export function AccountBody({
  details,
  onSelect,
}: AccountBodyProps<AccountDetails>) {
  return (
    <div>
      <p className={styles.line}>
        <span>Name</span>
        <strong>{details.name}</strong>
      </p>
      <Members members={details.members} onSelect={onSelect} />
    </div>
  );
}

/**
 * The default account's inspector (UX design §4, "Accounts"): what it is,
 * and the components in it, each of which selects its box; or a line that
 * says every component is in an account.
 */
export function DefaultAccountBody({
  details,
  onSelect,
}: AccountBodyProps<DefaultAccountDetails>) {
  return (
    <div>
      <p className={styles.line}>Components in no account share this one.</p>
      {details.members.length === 0 ? (
        <p className={styles.line}>Every component is in an account.</p>
      ) : (
        <Members members={details.members} onSelect={onSelect} />
      )}
    </div>
  );
}

interface MembersProps {
  readonly members: readonly GroupMember[];
  readonly onSelect: ProjectSelection["selectWithin"];
}

/** The components, a line each: its name, which selects its box. */
function Members({ members, onSelect }: MembersProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h5 id={headingId} className={styles.heading}>
        Components
      </h5>
      <ul className={styles.members}>
        {members.map(({ componentId, name }) => (
          <li key={componentId} className={styles.member}>
            <Button
              variant="link"
              onClick={() => {
                onSelect({ kind: "component", componentId });
              }}
            >
              {name}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
