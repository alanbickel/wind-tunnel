import { useId } from "react";
import type {
  GroupDetails,
  GroupMember,
} from "../../application/details/details";
import type { Layout } from "../../application/ports/project-record";
import type { Project } from "../../domain/model/project";
import { Button } from "../shared/Button";
import { GroupNameField } from "./fields/GroupNameField";
import styles from "./GroupSections.module.css";
import { PickAndAdd } from "./PickAndAdd";
import { useFocusAfterEdit, type FocusAfterEdit } from "./useFocusAfterEdit";
import type { GroupEdits } from "./useGroupEdits";
import type { Edit } from "./useProjectEdits";
import type { ProjectSelection } from "./useSelection";

export interface GroupBodyProps {
  readonly details: GroupDetails;
  /** The project whose accounts' names its name must differ from. */
  readonly project: Project;
  /** The layout whose other groups' names its name must differ from. */
  readonly layout: Layout;
  readonly onEdit: (edit: Edit) => void;
  readonly groupEdits: GroupEdits;
  /** Selects a component, from its name, without moving the opener. */
  readonly onSelect: ProjectSelection["selectWithin"];
  /** Says what an edit did, without moving the focus. */
  readonly announce: (message: string) => void;
  readonly takeFocus: ProjectSelection["takeFocus"];
}

/**
 * A group's inspector, under its heading and Remove (UX design §4,
 * "Groups"): its name field; its components, each of which selects its
 * box, with its own Remove from group; then Add a component.
 */
export function GroupBody(props: GroupBodyProps) {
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
    </div>
  );
}

interface FocusingProps extends GroupBodyProps {
  /** Where Remove from group sends the focus: the next box's, or the picker. */
  readonly focus: FocusAfterEdit;
}

/** The picker's key, among the elements that take the focus after an edit. */
const PICKER = "picker";

/** The group's components, a line each, in the group's order. */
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
  /** The key of what takes the focus after its Remove from group. */
  readonly next: string;
}

/**
 * A component of the group: its name, which selects its box, and Remove
 * from group, after which the focus moves to the next box's Remove from
 * group, or to the picker after the last. Taking out the last box takes
 * the group away, which `removeFrom` answers as a remove does.
 */
function MemberLine(props: MemberLineProps) {
  const { member, next, details, groupEdits, onSelect, announce, focus } =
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
          const said = groupEdits.removeFrom(componentId);
          if (said === undefined) return;
          focus.after(next);
          announce(said);
        }}
      >
        Remove from group
      </Button>
    </li>
  );
}

/**
 * "Add a component": every component not in the group, each saying the
 * group it's in, and Add, which moves it here, keeping the focus on Add.
 * A line says so when every component is in the group already; after a
 * Remove from group there's always one to add, so the picker is there.
 */
function AddComponent(props: FocusingProps) {
  const { details, groupEdits, announce, focus } = props;
  const { candidates, groupId } = details;
  if (candidates.length === 0) {
    return <p className={styles.line}>Every component is in this group.</p>;
  }
  return (
    <PickAndAdd
      label="Add a component"
      options={candidates.map((c) => ({ value: c.componentId, text: c.label }))}
      selectRef={focus.target(PICKER)}
      onAdd={(componentId) => {
        const said = groupEdits.add({ groupId, componentId });
        if (said !== undefined) announce(said);
      }}
    />
  );
}
