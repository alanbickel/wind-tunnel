import { useId } from "react";
import type {
  AccountDetails,
  DefaultAccountDetails,
  GroupMember,
  QuotaLine,
} from "../../application/details/details";
import type { Layout } from "../../application/ports/project-record";
import type { Project } from "../../domain/model/project";
import { Button } from "../shared/Button";
import { AccountIssueNote } from "./fields/AccountIssueNote";
import { GroupNameField } from "./fields/GroupNameField";
import { QuotaSettings } from "./fields/QuotaSettings";
import styles from "./GroupSections.module.css";
import { PickAndAdd } from "./PickAndAdd";
import type { AccountGroupEdits } from "./useAccountGroupEdits";
import { useFocusAfterEdit, type FocusAfterEdit } from "./useFocusAfterEdit";
import type { Edit } from "./useProjectEdits";
import type { ProjectSelection } from "./useSelection";

export interface AccountBodyProps {
  readonly details: AccountDetails;
  /** The project and layout, whose other groups' names its name must differ from. */
  readonly project: Project;
  readonly layout: Layout;
  readonly onEdit: (edit: Edit) => void;
  readonly accountEdits: AccountGroupEdits;
  /** Selects a component, from its name, without moving the opener. */
  readonly onSelect: ProjectSelection["selectWithin"];
  /** Says what an edit did, without moving the focus. */
  readonly announce: (message: string) => void;
  readonly takeFocus: ProjectSelection["takeFocus"];
}

/**
 * An account's inspector, under its heading and Remove (UX design §4,
 * "Accounts"): its name field; its components, each of which selects its
 * box, with its own Remove from account; then Add a component, then its
 * Quotas.
 */
export function AccountBody(props: AccountBodyProps) {
  const { details, project, layout, onEdit, announce, takeFocus } = props;
  const focus = useFocusAfterEdit();
  return (
    <div>
      <GroupNameField
        homes={{ project, layout }}
        details={details}
        onEdit={onEdit}
        announce={announce}
        takeFocus={takeFocus}
      />
      <Members {...props} focus={focus} />
      <AddComponent {...props} focus={focus} />
      <QuotaSettings
        details={details}
        onEdit={onEdit}
        announce={announce}
        onSelect={props.onSelect}
        takeFocus={takeFocus}
      />
    </div>
  );
}

interface FocusingProps extends AccountBodyProps {
  /** Where Remove from account sends the focus: the next box's, or the picker. */
  readonly focus: FocusAfterEdit;
}

/** The picker's key, among the elements that take the focus after an edit. */
const PICKER = "picker";

/** The account's components, a line each, in the account's order. */
function Members(props: FocusingProps) {
  const headingId = useId();
  const { members } = props.details;
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h5 id={headingId} className={styles.heading}>
        Components
      </h5>
      <ul className={styles.members}>
        {members.map((member, index) => (
          <MemberLine
            key={member.componentId}
            {...props}
            member={member}
            next={members[index + 1]?.componentId ?? PICKER}
          />
        ))}
      </ul>
    </section>
  );
}

interface MemberLineProps extends FocusingProps {
  readonly member: GroupMember;
  /** The key of what takes the focus after its Remove from account. */
  readonly next: string;
}

/**
 * A component of the account: its name, which selects its box, and Remove
 * from account, which moves it to the default account, after which the
 * focus moves to the next box's Remove from account, or to the picker
 * after the last. Taking out the last box takes the account away, which
 * `removeFrom` answers as a remove does.
 */
function MemberLine(props: MemberLineProps) {
  const { member, next, details, accountEdits, onSelect, announce, focus } =
    props;
  const { componentId, name } = member;
  return (
    <li className={styles.member}>
      <Button
        variant="link"
        onClick={() => {
          onSelect({ kind: "component", componentId });
        }}
      >
        {name}
      </Button>
      <Button
        ref={focus.target(componentId)}
        label={`Remove ${name} from ${details.name}`}
        onClick={() => {
          const said = accountEdits.removeFrom(componentId);
          if (said === undefined) return;
          focus.after(next);
          announce(said);
        }}
      >
        Remove from account
      </Button>
    </li>
  );
}

/**
 * "Add a component": every component not in the account, each saying the
 * account it's in, and Add, which moves it here as one undo step, keeping
 * the focus on Add, or, when it was the last one, sending it to that box's
 * Remove from account as the picker goes. A line says so when every
 * component is in the account already; after a Remove from account there's
 * always one to add.
 */
function AddComponent(props: FocusingProps) {
  const { details, accountEdits, announce, focus } = props;
  const { candidates, groupId } = details;
  if (candidates.length === 0) {
    return <p className={styles.line}>Every component is in this account.</p>;
  }
  return (
    <PickAndAdd
      label="Add a component"
      options={candidates.map((c) => ({ value: c.componentId, text: c.label }))}
      selectRef={focus.target(PICKER)}
      onAdd={(componentId) => {
        const said = accountEdits.add({ groupId, componentId });
        if (said === undefined) return;
        // The last candidate takes the picker away with it: the focus goes
        // to the added box's Remove from account, not to <body>.
        if (candidates.length === 1) focus.after(componentId);
        announce(said);
      }}
    />
  );
}

/** What the default account's inspector needs. */
interface DefaultAccountBodyProps {
  readonly details: DefaultAccountDetails;
  readonly accountEdits: AccountGroupEdits;
  /** Selects a component, from its name, without moving the opener. */
  readonly onSelect: ProjectSelection["selectWithin"];
}

/**
 * The default account's inspector (UX design §4, "Accounts"): what it is,
 * and the components in it, each of which selects its box; or a line that
 * says every component is in an account. Then its quotas, read-only at
 * AWS's defaults, and Make it an account, which moves its components into a
 * new account where the quotas can change.
 */
export function DefaultAccountBody({
  details,
  accountEdits,
  onSelect,
}: DefaultAccountBodyProps) {
  return (
    <div>
      <p className={styles.line}>Components in no account share this one.</p>
      {details.members.length === 0 ? (
        <p className={styles.line}>Every component is in an account.</p>
      ) : (
        <>
          <DefaultMembers members={details.members} onSelect={onSelect} />
          <DefaultQuotas details={details} onSelect={onSelect} />
          <MakeAccount details={details} accountEdits={accountEdits} />
        </>
      )}
    </div>
  );
}

interface DefaultDetailsProps {
  readonly details: DefaultAccountDetails;
}

interface DefaultQuotasProps extends DefaultDetailsProps {
  readonly onSelect: ProjectSelection["selectWithin"];
}

/** "Quotas · AWS defaults": each type's quotas as plain text, no fields. */
function DefaultQuotas({ details, ...rest }: DefaultQuotasProps) {
  const headingId = useId();
  if (details.quotaSections.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h5 id={headingId} className={styles.heading}>
        Quotas · AWS defaults
      </h5>
      {details.quotaSections.map((section) => (
        <div key={section.type} role="group" aria-label={section.heading}>
          <h6 className={styles.subheading}>{section.heading}</h6>
          <ul className={styles.members}>
            {section.lines.map((line) => (
              <DefaultQuotaLine key={line.key} line={line} {...rest} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

interface DefaultQuotaLineProps {
  readonly line: QuotaLine;
  readonly onSelect: ProjectSelection["selectWithin"];
}

/** A default-account quota as text, with what its members reserve and any issue under it. */
function DefaultQuotaLine({ line, onSelect }: DefaultQuotaLineProps) {
  const issueId = useId();
  return (
    <li>
      {line.field.label} {line.valueText}
      {line.note !== undefined && <p className={styles.line}>{line.note}</p>}
      {line.issue !== undefined && (
        <AccountIssueNote id={issueId} issue={line.issue} onSelect={onSelect} />
      )}
    </li>
  );
}

interface MakeAccountProps extends DefaultDetailsProps {
  readonly accountEdits: AccountGroupEdits;
}

/**
 * "Make it an account", and what it does: it moves every component here
 * into a new account, selected with its name field focused.
 */
function MakeAccount({ details, accountEdits }: MakeAccountProps) {
  const count = details.members.length;
  const noun = count === 1 ? "component" : "components";
  return (
    <section className={styles.section}>
      <Button
        onClick={() => {
          accountEdits.makeOfDefault();
        }}
      >
        Make it an account
      </Button>
      <p className={styles.line}>
        Moves its {count === 1 ? "" : `${String(count)} `}
        {noun} into a new account, where you can change its quotas.
      </p>
    </section>
  );
}

interface DefaultMembersProps {
  readonly members: readonly GroupMember[];
  readonly onSelect: ProjectSelection["selectWithin"];
}

/** The default account's components, a line each: its name, which selects its box. */
function DefaultMembers({ members, onSelect }: DefaultMembersProps) {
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
