import { useMemo, type ReactNode } from "react";
import { defaultAccountIds } from "../../../application/details/account-details";
import type { BoxProblem } from "../../../application/details/box-problems";
import { useUseCases } from "../../app/useUseCases";
import {
  DEFAULT_ACCOUNT_ITEM,
  isSelected,
  OUT_OF_DATE_NOTE,
  type DiagramContent,
  type DiagramItem,
  type DiagramMarks,
  type DiagramNode,
} from "../../diagram/diagram-model";
import { diagramOf } from "../diagram-of";
import { itemOf, selectionOf } from "../diagram-items";
import { useDisplayNames } from "../useDisplayNames";
import styles from "./ComponentsOverlay.module.css";
import type { OverlayProps } from "./overlay";

/**
 * The dock's Components tab, always there: the project's components, each
 * with its type and, after a run, its status, then its connections, with
 * their call numbers while a workflow is selected, then its visual groups,
 * each with its components, if it has any, then its accounts, each with its
 * components, and the default account, always. It's the diagram's text
 * version, read from the same content and marks, so the two can't disagree.
 * Each row is a button that selects what it names, as a click on the
 * canvas does, and the focus stays on it. The list is the place the focus
 * goes after a component's or a connection's remove (`listRef`).
 */
export function ComponentsOverlay({
  listRef,
  record,
  projectRun,
  selecting,
}: OverlayProps) {
  return (
    <div
      ref={listRef}
      role="group"
      aria-label="Components, connections, groups, and accounts"
      tabIndex={-1}
    >
      <Lists record={record} projectRun={projectRun} selecting={selecting} />
    </div>
  );
}

type ListsProps = Pick<OverlayProps, "record" | "projectRun" | "selecting">;

/** The lists, or the line that says there's nothing to list. */
function Lists({ record, projectRun, selecting }: ListsProps) {
  const displayNameOf = useDisplayNames();
  const { badges, accountIssues } = projectRun;
  const content = useMemo(
    () => diagramOf(record, { displayNameOf, badges, accountIssues }),
    [record, displayNameOf, badges, accountIssues],
  );
  if (content.nodes.length === 0) return <EmptyList />;
  return <AllLists record={record} content={content} selecting={selecting} />;
}

interface AllListsProps extends Pick<OverlayProps, "record" | "selecting"> {
  readonly content: DiagramContent;
}

/** Components, connections, groups, and accounts, each a list of buttons. */
function AllLists({ record, content, selecting }: AllListsProps) {
  const { selection, select } = selecting;
  const lists = {
    selected: selection && itemOf(selection),
    onSelect: (item: DiagramItem) => {
      select(selectionOf(item));
    },
  };
  const marked = useMarkedEntries({ record, content, selection });
  return (
    <>
      <ItemList label="Components" entries={marked.components} {...lists} />
      <ItemList label="Connections" entries={marked.connections} {...lists} />
      <GroupList entries={groupsOf({ record, content })} {...lists} />
      <ItemList
        label="Accounts"
        entries={accountsOf({ record, content })}
        {...lists}
      />
    </>
  );
}

/** The rows that say what the canvas marks on boxes and arrows while a workflow is selected. */
interface MarkedEntries {
  readonly components: ItemEntry[];
  readonly connections: ItemEntry[];
}

type MarkedEntriesInput = Pick<AllListsProps, "record" | "content"> & {
  readonly selection: AllListsProps["selecting"]["selection"];
};

function useMarkedEntries({
  record,
  content,
  selection,
}: MarkedEntriesInput): MarkedEntries {
  const { describeSelection } = useUseCases();
  const { project } = record;
  const numbers = describeSelection.callNumbers(project, selection);
  const problems = describeSelection.boxProblems(project, selection);
  return {
    components: componentsOf({ content, problems }),
    connections: connectionsOf({ content, numbers }),
  };
}

/** What the tab says while there are no components. */
function EmptyList() {
  return (
    <p className={styles.empty}>
      No components yet. Add one to start describing your system.
    </p>
  );
}

/** A diagram item, and how the list names it. */
interface ItemEntry {
  readonly item: DiagramItem;
  readonly text: string;
}

interface ComponentsInput {
  readonly content: DiagramContent;
  /** The ▲s the canvas draws on boxes, which a row says in words. */
  readonly problems: readonly BoxProblem[];
}

/** Each component's row, in project order, with the ▲ its box has. */
function componentsOf({ content, problems }: ComponentsInput): ItemEntry[] {
  return content.nodes.map((node) => {
    const problem = problems.find((p) => p.componentId === node.id)?.text;
    const note = problem === undefined ? "" : ` ▲ ${problem}`;
    return {
      item: { kind: "node", id: node.id },
      text: `${componentLine(node)}${note}`,
    };
  });
}

interface ConnectionsInput {
  readonly content: DiagramContent;
  readonly numbers: DiagramMarks["numbers"];
}

/** Each connection's row, "api → orders-db", in project order. */
function connectionsOf({ content, numbers }: ConnectionsInput): ItemEntry[] {
  const names = new Map(content.nodes.map((node) => [node.id, node.label]));
  const nameOf = (id: string) => names.get(id) ?? id;
  return content.edges.map(({ id, source, target }) => ({
    item: { kind: "edge", id },
    text: `${nameOf(source)} → ${nameOf(target)}${callsNote(numbers, id)}`,
  }));
}

interface GroupsInput {
  readonly record: OverlayProps["record"];
  readonly content: DiagramContent;
}

/**
 * Each visual group's row, "auth: API Gateway, fn-authorizer", in the
 * layout's order: its name, then its components by name, in its order.
 */
function groupsOf({ record, content }: GroupsInput): ItemEntry[] {
  const names = new Map(content.nodes.map((node) => [node.id, node.label]));
  return record.layout.groups.map(({ id, name, componentIds }) => ({
    item: { kind: "group", id },
    text: `${name}: ${componentIds.map((c) => names.get(c) ?? c).join(", ")}`,
  }));
}

/**
 * Each account's row, "prod: API Gateway, fn-authorizer", in the
 * architecture's order, then always, last, the default account's:
 * "Default account: orders-db · AWS defaults", its components being those in
 * no account.
 */
function accountsOf({ record, content }: GroupsInput): ItemEntry[] {
  const names = new Map(content.nodes.map((node) => [node.id, node.label]));
  const listed = (ids: readonly string[]) =>
    ids.map((id) => names.get(id) ?? id).join(", ");
  const accounts = record.project.architecture.accountGroups.map(
    ({ id, name, componentIds }) => ({
      item: { kind: "group" as const, id },
      text: `${name}: ${listed(componentIds)}`,
    }),
  );
  const inNone = defaultAccountIds(record.project);
  const members = inNone.length === 0 ? "none" : listed(inNone);
  return [
    ...accounts,
    {
      item: DEFAULT_ACCOUNT_ITEM,
      text: `Default account: ${members} · AWS defaults`,
    },
  ];
}

/**
 * What a connection's row adds while a workflow's calls are numbered on the
 * canvas: " (call 2)", or " (calls 1, 4)" for an edge several calls follow,
 * the same numbers the arrow shows, a call with a problem followed by "▲ has
 * a problem".
 */
function callsNote(numbers: DiagramMarks["numbers"], edgeId: string): string {
  const calls = numbers.find((n) => n.edgeId === edgeId)?.calls;
  if (calls === undefined) return "";
  const listed = calls
    .map((c) =>
      c.problem === true
        ? `${String(c.number)} ▲ has a problem`
        : String(c.number),
    )
    .join(", ");
  return ` (${calls.length === 1 ? "call" : "calls"} ${listed})`;
}

/**
 * A component's row: its name and type, then its status if it has one, and
 * when the status is from an earlier version of the project, that.
 */
function componentLine({ label, caption, status }: DiagramNode): string {
  const line = `${label} (${caption})`;
  if (status === undefined) return line;
  const note = status.outOfDate ? `, ${OUT_OF_DATE_NOTE}` : "";
  return `${line}: ${status.word}${note}`;
}

type GroupListProps = Omit<ItemListProps, "label">;

/** The Groups list, only while there are groups. */
function GroupList(props: GroupListProps) {
  if (props.entries.length === 0) return null;
  return <ItemList label="Groups" {...props} />;
}

interface ItemListProps {
  /** Names the list for screen readers. */
  readonly label: string;
  readonly entries: readonly ItemEntry[];
  readonly selected: DiagramItem | undefined;
  readonly onSelect: (item: DiagramItem) => void;
}

/** One list, a button per item. */
function ItemList({ label, entries, selected, onSelect }: ItemListProps) {
  return (
    <ul aria-label={label} className={styles.items}>
      {entries.map(({ item, text }) => (
        <li key={item.id}>
          <ItemButton item={item} selected={selected} onSelect={onSelect}>
            {text}
          </ItemButton>
        </li>
      ))}
    </ul>
  );
}

interface ItemButtonProps {
  readonly item: DiagramItem;
  readonly selected: DiagramItem | undefined;
  readonly onSelect: (item: DiagramItem) => void;
  readonly children: ReactNode;
}

/**
 * One row, marked current while it's the selection. Not `aria-pressed`:
 * pressing it again selects it again, it doesn't switch it off, so it isn't
 * a toggle.
 */
function ItemButton({ item, selected, onSelect, children }: ItemButtonProps) {
  return (
    <button
      type="button"
      className={styles.item}
      aria-current={isSelected(selected, item) || undefined}
      onClick={() => {
        onSelect(item);
      }}
    >
      {children}
    </button>
  );
}
