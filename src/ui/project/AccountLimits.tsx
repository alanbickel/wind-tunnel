import { useId } from "react";
import { SHARED_IN_DEFAULT_ACCOUNT } from "../../application/details/account-quotas";
import type {
  AccountLimitLine,
  ComponentDetails,
} from "../../application/details/details";
import { Button } from "../shared/Button";
import styles from "./GroupSections.module.css";
import type { AccountGroupEdits } from "./useAccountGroupEdits";
import type { ProjectSelection } from "./useSelection";

export interface AccountLimitsProps {
  readonly details: ComponentDetails;
  readonly accountEdits: AccountGroupEdits;
  /** Selects the account, from its name, without moving the opener. */
  readonly onSelect: ProjectSelection["selectWithin"];
}

/**
 * What a box takes from its account (UX design §4, "A box shows what it
 * takes"): a read-only line for each quota of its type. In a named account,
 * each names the account, as a link that selects it. In the default account,
 * each has Change…, which makes an account of it and focuses that quota's
 * field, and one line says the quotas are shared there at AWS's default.
 * Nothing for a type without account limits.
 */
export function AccountLimits(props: AccountLimitsProps) {
  const headingId = useId();
  const { accountLimits } = props.details;
  if (accountLimits.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h5 id={headingId} className={styles.heading}>
        Account limits
      </h5>
      <ul className={styles.members}>
        {accountLimits.map((line) => (
          <li key={line.key} className={styles.member}>
            <LimitLine {...props} line={line} />
          </li>
        ))}
      </ul>
      {accountLimits[0]?.account === undefined && (
        <p className={styles.line}>{SHARED_IN_DEFAULT_ACCOUNT}</p>
      )}
    </section>
  );
}

interface LimitLineProps extends AccountLimitsProps {
  readonly line: AccountLimitLine;
}

/** One quota: "Concurrency 1,000 · shared in prod", or with Change… in the default account. */
function LimitLine(props: LimitLineProps) {
  const { line, onSelect } = props;
  const { account } = line;
  if (account === undefined) return <ChangeLine {...props} />;
  return (
    <span>
      {line.lead}
      <Button
        variant="link"
        onClick={() => {
          onSelect({ kind: "group", groupId: account.groupId }, "heading");
        }}
      >
        {account.name}
      </Button>
      {line.tail}
    </span>
  );
}

/**
 * A quota in the default account: its value, and Change…, which makes an
 * account of the default account and focuses this quota's field there.
 */
function ChangeLine({ line, accountEdits }: LimitLineProps) {
  return (
    <>
      <span>{line.lead}</span>
      <Button
        label={`Change ${line.label}`}
        onClick={() => {
          accountEdits.makeOfDefault({ type: line.type, key: line.key });
        }}
      >
        Change…
      </Button>
    </>
  );
}
