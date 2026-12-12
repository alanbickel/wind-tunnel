import { useId, useLayoutEffect, useRef } from "react";
import type {
  AccountDetails,
  QuotaLine,
  QuotaSection,
} from "../../../application/details/details";
import { useUseCases } from "../../app/useUseCases";
import { Button } from "../../shared/Button";
import { Explained } from "../../shared/Explained";
import { inSentence } from "../../shared/in-sentence";
import styles from "../GroupSections.module.css";
import type { Edit } from "../useProjectEdits";
import { quotaFocusTarget, type ProjectSelection } from "../useSelection";
import type { FieldProps } from "./field-parts";
import fieldStyles from "./Fields.module.css";
import { NoteAndIssue, type NoteAndIssueIds } from "./AccountIssueNote";
import { NumberField } from "./NumberField";

export interface QuotaSettingsProps {
  readonly details: AccountDetails;
  /** Saves a change to a quota, or its reset to AWS's default. */
  readonly onEdit: (edit: Edit) => void;
  readonly announce: FieldProps["announce"];
  /** Selects an account from the link in an issue under a quota. */
  readonly onSelect: ProjectSelection["selectWithin"];
  /** Whether a quota's field takes the focus, as Change… on a box asks. */
  readonly takeFocus: ProjectSelection["takeFocus"];
}

/**
 * An account's Quotas (UX design §4, "Quotas live on the account"): a
 * section for each type it has members of that has account limits, each
 * quota a field with its info control. An unchanged one says "AWS default";
 * a changed one offers "Reset to <default>". Nothing if no type applies.
 */
export function QuotaSettings(props: QuotaSettingsProps) {
  const headingId = useId();
  const { quotaSections } = props.details;
  if (quotaSections.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h5 id={headingId} className={styles.heading}>
        Quotas
      </h5>
      {quotaSections.map((section) => (
        <TypeQuotas key={section.type} {...props} section={section} />
      ))}
    </section>
  );
}

interface TypeQuotasProps extends QuotaSettingsProps {
  readonly section: QuotaSection;
}

/** One type's quotas, under "Lambda · 2 functions". */
function TypeQuotas(props: TypeQuotasProps) {
  const { section } = props;
  return (
    <div role="group" aria-label={section.heading}>
      <h6 className={styles.subheading}>{section.heading}</h6>
      {section.lines.map((line) => (
        <QuotaRow key={line.key} {...props} line={line} />
      ))}
    </div>
  );
}

interface QuotaRowProps extends TypeQuotasProps {
  readonly line: QuotaLine;
}

/** One quota: its field, "AWS default" or Reset, and its help behind an info control. */
function QuotaRow(props: QuotaRowProps) {
  const { line } = props;
  const ids = useQuotaIds();
  const inputRef = useFocusWhenAsked(props);
  const { save, reset } = useQuotaCommands(props);
  return (
    <div className={fieldStyles.setting}>
      <Explained
        title={
          <>
            <NumberField
              field={line.field}
              value={line.value}
              helpId={describedByQuota(line, ids)}
              inputRef={inputRef}
              save={save}
              announce={props.announce}
            />
            <DefaultOrReset line={line} reset={reset} />
          </>
        }
        subject={line.field.label}
      >
        <QuotaHelp line={line} id={ids.helpId} />
      </Explained>
      <NoteAndIssue about={line} ids={ids} onSelect={props.onSelect} />
    </div>
  );
}

interface QuotaHelpProps {
  readonly line: QuotaLine;
  readonly id: string;
}

/** What a quota's info control opens. */
function QuotaHelp({ line, id }: QuotaHelpProps) {
  return (
    <p id={id} className={fieldStyles.help}>
      {line.field.help}
    </p>
  );
}

/** The ids of what describes a quota's field. */
interface QuotaIds extends NoteAndIssueIds {
  readonly helpId: string;
}

function useQuotaIds(): QuotaIds {
  return { helpId: useId(), noteId: useId(), issueId: useId() };
}

/** Its help, then its note and its issue, if it has them: what describes a quota's field. */
function describedByQuota(line: QuotaLine, ids: QuotaIds): string {
  return [
    ids.helpId,
    line.note === undefined ? undefined : ids.noteId,
    line.issue === undefined ? undefined : ids.issueId,
  ]
    .filter((id) => id !== undefined)
    .join(" ");
}

/**
 * The quota field's ref, which takes the focus, with its text selected, when
 * Change… on a box asked for this quota. A layout effect, as a new
 * account's name field takes the focus.
 */
function useFocusWhenAsked({ section, line, takeFocus }: QuotaRowProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const target = quotaFocusTarget({ type: section.type, key: line.key });
  useLayoutEffect(() => {
    if (!takeFocus(target)) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [takeFocus, target]);
  return inputRef;
}

interface DefaultOrResetProps {
  readonly line: QuotaLine;
  readonly reset: () => void;
}

/** "AWS default" for an unchanged quota; "Reset to 1,000" for a changed one. */
function DefaultOrReset({ line, reset }: DefaultOrResetProps) {
  if (line.isDefault) {
    return <span className={fieldStyles.mark}>AWS default</span>;
  }
  return (
    <Button
      label={`Reset ${line.field.label} to ${line.defaultText}`}
      onClick={reset}
    >
      Reset to {line.defaultText}
    </Button>
  );
}

/** A quota's save, and its reset to the default. */
interface QuotaCommands {
  readonly save: (value: unknown) => void;
  readonly reset: () => void;
}

/**
 * A quota's save and Reset: one command each, so one undo step, named for
 * the account and the quota, "Change prod's request rate". Reset saves the
 * default, which the command stores by dropping the key.
 */
function useQuotaCommands(props: QuotaRowProps): QuotaCommands {
  const { setAccountQuota } = useUseCases();
  const { details, section, line, onEdit, announce } = props;
  const { groupId, name } = details;
  const what = `${name}'s ${inSentence(line.field.label)}`;
  const saveAs = (verb: string) => (value: unknown) => {
    onEdit({
      command: (record) =>
        setAccountQuota.execute(record, {
          groupId,
          type: section.type,
          key: line.key,
          value,
        }),
      describe: () => `${verb} ${what}`,
    });
    announce(`Set ${what} to ${String(value)}.`);
  };
  return {
    save: saveAs("Change"),
    reset: () => {
      saveAs("Reset")(line.defaultValue);
    },
  };
}
