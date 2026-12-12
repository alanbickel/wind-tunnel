import type { Ref } from "react";
import type { NumberFieldDescriptor } from "../../../application/details/field-descriptor";
import {
  checkNumberDraft,
  numberDraft,
  type DraftCheck,
  settingRule,
} from "../../../application/details/number-draft";
import type { FieldProps } from "./field-parts";
import { TextField } from "./TextField";
import { useDraft } from "./useDraft";

export interface NumberFieldProps extends FieldProps {
  readonly field: NumberFieldDescriptor;
  /** As stored. */
  readonly value: unknown;
  /** The id of the setting's help, which also describes the field. */
  readonly helpId: string;
  /** The input, for a field that takes the focus when it's made. */
  readonly inputRef?: Ref<HTMLInputElement>;
}

/**
 * A number setting (UX design §2.2 step 2): what's typed is a draft,
 * checked against the descriptor's range as it's typed. On Enter, or on
 * leaving the field, a passing draft saves; a failing one stays, with its
 * message, and is announced as the focus leaves.
 */
export function NumberField(props: NumberFieldProps) {
  const { field, value, helpId, inputRef } = props;
  const draft = useDraft(numberDraft(value));
  const clearing = field.optional !== undefined && draft.value.trim() === "";
  const check = checkNumberDraft(draft.value, settingRule(field));
  const commit = () => {
    commitNumber({ ...props, check: clearing ? CLEARED : check });
  };

  return (
    <TextField
      label={field.label}
      unit={field.unit}
      inputMode={INPUT_MODES[field.kind]}
      draft={draft}
      placeholder={field.optional?.placeholder}
      message={
        check.status === "fails" && !clearing ? check.message : undefined
      }
      onCommit={commit}
      helpId={helpId}
      inputRef={inputRef}
    />
  );
}

/** What an optional field's empty draft stands for: no value. */
const CLEARED: DraftCheck<undefined> = { status: "passes", value: undefined };

interface CommitNumberInput extends NumberFieldProps {
  readonly check: DraftCheck<number | undefined>;
}

/** Saves a passing draft that changed the value, or says what's wrong with a failing one. */
function commitNumber({ check, value, save, announce }: CommitNumberInput) {
  if (check.status === "fails") {
    announce(check.message);
    return;
  }
  if (check.value === value) return;
  save(check.value);
}

/** The keyboard a phone shows for each kind of number. */
const INPUT_MODES: Record<
  NumberFieldDescriptor["kind"],
  "numeric" | "decimal"
> = {
  number: "decimal",
  "whole-number": "numeric",
};
