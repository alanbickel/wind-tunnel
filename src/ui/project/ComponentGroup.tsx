import { useId } from "react";
import type {
  ComponentDetails,
  GroupName,
} from "../../application/details/details";
import { Button } from "../shared/Button";
import { AccountMenu } from "./AccountMenu";
import type { AccountGroupEdits } from "./useAccountGroupEdits";
import type { PickerOption } from "./fields/Picker";
import styles from "./GroupSections.module.css";
import { PickAndAdd } from "./PickAndAdd";
import { useFocusAfterEdit, type FocusAfterEdit } from "./useFocusAfterEdit";
import type { GroupEdits } from "./useGroupEdits";
import type { ProjectSelection } from "./useSelection";

export interface ComponentGroupProps {
  readonly details: ComponentDetails;
  readonly groupEdits: GroupEdits;
  readonly accountEdits: AccountGroupEdits;
  /** Selects the group, from its name, without moving the opener. */
  readonly onSelect: ProjectSelection["selectWithin"];
  /** Says what an edit did, without moving the focus. */
  readonly announce: (message: string) => void;
}

/** The picker's key, among the elements that take the focus after an edit. */
const PICKER = "picker";

/**
 * A component's groups (UX design §4, "Groups" and "Accounts"): its
 * visual group, "In auth", which selects the group, and Remove from group,
 * then Add to a group, a picker of the other groups, then New group; then
 * its account, a menu button that moves it to another.
 */
export function ComponentGroup(props: ComponentGroupProps) {
  const headingId = useId();
  const focus = useFocusAfterEdit();
  const { group } = props.details;
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h5 id={headingId} className={styles.heading}>
        Groups
      </h5>
      {group === undefined ? (
        <p className={styles.line}>In no group.</p>
      ) : (
        <InGroup {...props} group={group} focus={focus} />
      )}
      <AddToGroup {...props} focus={focus} />
      <div className={styles.line}>
        <span>Account</span>
        <AccountMenu {...props} />
      </div>
    </section>
  );
}

interface FocusingProps extends ComponentGroupProps {
  /** Where the picker is found, to take the focus after Remove from group. */
  readonly focus: FocusAfterEdit;
}

interface InGroupProps extends FocusingProps {
  readonly group: GroupName;
}

/**
 * "In auth", whose name selects the group, and Remove from group, after
 * which the focus moves to the picker once it's drawn again: it may only
 * be there now, for a component that was alone in the only group.
 */
function InGroup(props: InGroupProps) {
  const { details, group, groupEdits, onSelect, announce, focus } = props;
  const { componentId, name } = details;
  return (
    <p className={styles.line}>
      <span>
        In{" "}
        <Button
          variant="link"
          onClick={() => {
            onSelect({ kind: "group", groupId: group.groupId });
          }}
        >
          {group.name}
        </Button>
      </span>
      <Button
        label={`Remove ${name} from ${group.name}`}
        onClick={() => {
          const said = groupEdits.removeFrom(componentId);
          if (said === undefined) return;
          focus.after(PICKER);
          announce(said);
        }}
      >
        Remove from group
      </Button>
    </p>
  );
}

/** The value the picker gives New group: an id is never empty. */
const NEW_GROUP = "";

/**
 * "Add to a group": the other groups, then New group, and Add. Adding to a
 * group keeps the focus on Add and says what moved; New group selects the
 * group it makes. With nothing to offer, as for a component alone in the
 * only group, a line says so.
 */
function AddToGroup(props: FocusingProps) {
  const { details, groupEdits, announce, focus } = props;
  const { otherGroups, offersNewGroup, componentId } = details;
  const options = optionsOf(otherGroups, offersNewGroup);
  if (options.length === 0) {
    return <p className={styles.line}>There's no other group to move it to.</p>;
  }
  return (
    <PickAndAdd
      label="Add to a group"
      options={options}
      selectRef={focus.target(PICKER)}
      onAdd={(groupId) => {
        if (groupId === NEW_GROUP) {
          groupEdits.make(componentId);
          return;
        }
        const said = groupEdits.add({ groupId, componentId });
        if (said !== undefined) announce(said);
      }}
    />
  );
}

/** The other groups, by name, then New group, if it's offered. */
function optionsOf(
  groups: readonly GroupName[],
  offersNewGroup: boolean,
): PickerOption[] {
  const options = groups.map((g) => ({ value: g.groupId, text: g.name }));
  if (!offersNewGroup) return options;
  return [...options, { value: NEW_GROUP, text: "New group" }];
}
