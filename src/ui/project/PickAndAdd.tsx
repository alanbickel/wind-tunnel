import { useId, useState, type Ref } from "react";
import { Button } from "../shared/Button";
import fieldStyles from "./fields/Fields.module.css";
import type { PickerOption } from "./fields/Picker";

export interface PickAndAddProps {
  readonly label: string;
  /** At least one: a caller with nothing to offer says so instead. */
  readonly options: readonly PickerOption[];
  /** Adds the option chosen, by its value. */
  readonly onAdd: (value: string) => void;
  /** The `<select>`, for a screen that moves the focus to it. */
  readonly selectRef?: Ref<HTMLSelectElement>;
}

/**
 * A labeled picker, then Add, which adds what it shows: the first option
 * until another is picked, or once the one picked has gone from the
 * options. The focus stays on Add, so the next can follow.
 */
export function PickAndAdd(props: PickAndAddProps) {
  const { label, options, onAdd, selectRef } = props;
  const id = useId();
  const [picked, pick] = useState<string>();
  const chosen = options.find((o) => o.value === picked) ?? options[0];
  return (
    <div className={fieldStyles.field}>
      <label htmlFor={id} className={fieldStyles.label}>
        {label}
      </label>
      <select
        ref={selectRef}
        id={id}
        value={chosen?.value}
        onChange={(event) => {
          pick(event.target.value);
        }}
      >
        <Options options={options} />
      </select>
      <Button
        onClick={() => {
          if (chosen !== undefined) onAdd(chosen.value);
        }}
      >
        Add
      </Button>
    </div>
  );
}

interface OptionsProps {
  readonly options: readonly PickerOption[];
}

/** One option per choice. */
function Options({ options }: OptionsProps) {
  return options.map(({ value, text }) => (
    <option key={value} value={value}>
      {text}
    </option>
  ));
}
