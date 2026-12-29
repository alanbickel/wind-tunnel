import type {
  CacheSection,
  SettingDetails,
  StepDetails,
} from "../../../application/details/details";
import { storedCacheValue } from "../../../application/details/cache-details";
import { addStepCache } from "../../../application/edits/step-cache-edits";
import type { UseCases } from "../../app/use-cases";
import { useUseCases } from "../../app/useUseCases";
import { Button } from "../../shared/Button";
import { inSentence } from "../../shared/in-sentence";
import styles from "../SelectionDetails.module.css";
import type { Edit } from "../useProjectEdits";
import type { ProjectSelection } from "../useSelection";
import type { FieldProps } from "./field-parts";
import fieldStyles from "./Fields.module.css";
import { Setting } from "./Setting";

export interface StepCacheProps {
  readonly details: StepDetails;
  /** Saves a change to a cache setting, or an added cache. */
  readonly onEdit: (edit: Edit) => void;
  /** Selects another step the same cache guards, from its link. */
  readonly onSelect: ProjectSelection["selectWithin"];
  readonly announce: FieldProps["announce"];
}

/**
 * The cache that guards a step (UX design §7, "An authorizer's cache"):
 * whose it is, its TTL and expected hit ratio, a state line that says what a
 * run will do (a live region, so a change is announced), the owner's other
 * guarded steps, and Add a cache where it's offered. An invoked authorizer
 * step's settings are fields; any other step's are read-only. Nothing for a
 * step with no cache and no offer.
 */
export function StepCache(props: StepCacheProps) {
  const section = props.details.cache;
  if (section === undefined) return null;
  return (
    <section aria-label="Cache" className={styles.callers}>
      {section.sentence !== undefined && <p>{section.sentence}</p>}
      <p aria-live="polite" data-testid="cache-state">
        {section.stateLine}
      </p>
      <CacheSettings {...props} section={section} />
      <Siblings {...props} section={section} />
      <AddCache {...props} section={section} />
    </section>
  );
}

/** The owner's other guarded steps, each a sentence that links to its step. */
function Siblings({ section, onSelect }: SectionProps) {
  return section.siblings.map(({ workflowId, stepId, sentence }) => (
    <p key={stepId}>
      <Button
        variant="link"
        onClick={() => {
          onSelect({ kind: "step", workflowId, stepId }, "heading");
        }}
      >
        {sentence}
      </Button>
    </p>
  ));
}

/** A cache section, and what its fields save through. */
interface SectionProps extends StepCacheProps {
  readonly section: CacheSection;
}

/** The TTL and the expected hit ratio, each a field with Reset and an info control. */
function CacheSettings(props: SectionProps) {
  const { section, announce } = props;
  const { setCacheSetting } = useUseCases();
  if (section.settings.length === 0) return null;
  return (
    <div className={fieldStyles.settings}>
      {section.settings.map((setting) => (
        <Setting
          key={setting.key}
          setting={setting}
          announce={announce}
          {...commandsOf({ ...props, setting, setCacheSetting })}
        />
      ))}
    </div>
  );
}

/** What a setting's field and its Reset save. */
interface SettingCommands {
  readonly save: (value: unknown) => void;
  readonly reset: () => void;
}

/** A setting of the step's cache, and the command that saves it. */
interface CommandsInput extends StepCacheProps {
  readonly setting: SettingDetails;
  readonly setCacheSetting: UseCases["setCacheSetting"];
}

/** A cache setting's save and Reset: one undo step each, named for the step and the setting. */
function commandsOf({
  details,
  onEdit,
  setting,
  setCacheSetting,
}: CommandsInput): SettingCommands {
  const { workflowId, step } = details;
  const key = setting.key === "hitRatio" ? "hitRatio" : "ttlSeconds";
  const what = `${step.label}'s cache ${inSentence(setting.label)}`;
  const saveAs = (verb: string) => (shown: unknown) => {
    onEdit({
      command: (record) =>
        setCacheSetting.execute(record, {
          workflowId,
          stepId: step.stepId,
          key,
          value: storedCacheValue(key, shown),
        }),
      describe: () => `${verb} ${what}`,
    });
  };
  return {
    save: saveAs("Change"),
    reset: () => {
      saveAs("Reset")(setting.editor?.defaultValue);
    },
  };
}

/** Add a cache, where the section offers it; the state line then says what's missing. */
function AddCache({ section, details, onEdit, announce }: SectionProps) {
  const { offer } = section;
  if (offer === undefined) return null;
  return (
    <Button
      onClick={() => {
        onEdit({
          command: (record) =>
            addStepCache(record, {
              workflowId: details.workflowId,
              stepId: details.step.stepId,
              ownerId: offer.ownerId,
            }),
          describe: () => offer.undoName,
        });
        announce(offer.announcement);
      }}
    >
      {offer.label}
    </Button>
  );
}
