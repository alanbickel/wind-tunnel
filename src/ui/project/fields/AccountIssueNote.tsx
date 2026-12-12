import type { AccountIssueView } from "../../../application/run-checks/account-issue-views";
import { Button } from "../../shared/Button";
import type { ProjectSelection } from "../useSelection";
import styles from "./Fields.module.css";

export interface AccountIssueNoteProps {
  /** The id the field's `aria-describedby` names. */
  readonly id: string;
  readonly issue: AccountIssueView;
  /** Selects the account from its name, without moving the opener; left out, the name is plain text. */
  readonly onSelect: ProjectSelection["selectWithin"] | undefined;
}

/** What goes under a field about its account: a note, and an issue. */
export interface NoteAndIssueProps {
  /** A setting or a quota line, which may carry a note and an issue. */
  readonly about: {
    readonly note?: string | undefined;
    readonly issue?: AccountIssueView | undefined;
  };
  /** The ids the field's `aria-describedby` names for each. */
  readonly ids: NoteAndIssueIds;
  readonly onSelect: AccountIssueNoteProps["onSelect"];
}

/** The ids of a note and an issue. */
export interface NoteAndIssueIds {
  readonly noteId: string;
  readonly issueId: string;
}

/** A field's note on what it does to its account, then its account issue if it's part of one; nothing for neither. */
export function NoteAndIssue({ about, ids, onSelect }: NoteAndIssueProps) {
  const { note, issue } = about;
  return (
    <>
      {note !== undefined && (
        <p id={ids.noteId} className={styles.default}>
          {note}
        </p>
      )}
      {issue !== undefined && (
        <AccountIssueNote id={ids.issueId} issue={issue} onSelect={onSelect} />
      )}
    </>
  );
}

/**
 * An account issue under the field that causes it, in warning style: the
 * issue's sentence with the account's name as a link that selects it, and
 * that runs stop until it's fixed. The field's value saved, so the field
 * isn't `aria-invalid`; it points here with `aria-describedby`.
 */
export function AccountIssueNote({
  id,
  issue,
  onSelect,
}: AccountIssueNoteProps) {
  const { lead, accountName, tail } = issue.sentence;
  return (
    <p id={id} className={styles.warning}>
      <span aria-hidden="true">▲ </span>
      {lead}
      {onSelect === undefined ? (
        accountName
      ) : (
        <Button
          variant="link"
          onClick={() => {
            onSelect(issue.selection, "heading");
          }}
        >
          {accountName}
        </Button>
      )}
      {tail} Runs stop until it's fixed.
    </p>
  );
}
