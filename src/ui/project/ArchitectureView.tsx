import { useCallback, useId, useMemo, useState } from "react";
import type {
  Point,
  ProjectRecord,
} from "../../application/ports/project-record";
import type { Selection } from "../../application/details/selection";
import type { MoveGroupInput } from "../../application/edits/group-edits";
import {
  selectionOnArchitecture,
  type ArchitectureParts,
  type SelectionOnArchitecture,
} from "../../application/details/selection-on-architecture";
import type { AccountIssueView } from "../../application/run-checks/account-issue-views";
import type { RunBadges } from "../run/run-badges";
import { Diagram } from "../diagram/Diagram";
import type {
  DiagramContent,
  DiagramItem,
  DiagramMarks,
} from "../diagram/diagram-model";
import type { ZoomActions } from "../diagram/zoom-actions";
import { useUseCases } from "../app/useUseCases";
import { selectionOf } from "./diagram-items";
import { useDisplayNames } from "./useDisplayNames";
import { ToolRail } from "./ToolRail";
import { useEdgeOffers, type OfferingProps } from "./useEdgeOffers";
import styles from "./ArchitectureView.module.css";
import { diagramOf } from "./diagram-of";

export interface ArchitectureViewProps {
  readonly record: ProjectRecord;
  readonly selection: Selection | undefined;
  readonly onSelect: (selection: Selection) => void;
  /** Called when the user clicks the diagram's empty space. */
  readonly onClear: () => void;
  /** Connects two components, as drawn on the diagram: caller, then callee. */
  readonly onConnect: (from: string, to: string) => void;
  /** Moves a component to where it was put on the diagram. */
  readonly onMove: (componentId: string, position: Point) => void;
  /** Moves every component in a group by how far the group was moved on the diagram. */
  readonly onGroupMove: (move: MoveGroupInput) => void;
  /** The run on screen's status badges, drawn on the boxes; none before the first run. */
  readonly badges?: RunBadges | undefined;
  /** The accounts' problems, which mark each account's band. */
  readonly accountIssues?: readonly AccountIssueView[] | undefined;
  /**
   * What a "+" on an arrow saves through, selects with, and says: it adds a
   * call to the selected workflow along that arrow.
   */
  readonly offering: OfferingProps;
}

/**
 * The canvas: the project's components and connections as a diagram that
 * fills the room it's given, with a tool rail down its left edge (zoom
 * out, zoom in, and fit). A click on the diagram selects a
 * component or a connection; the dock's Components tab has the same facts
 * as lists, which every user can rely on. The diagram marks
 * the selection, and a selected workflow's path, or a selected step's and
 * its workflow's. A drag from a box's handle to another box connects them,
 * as each handle's tooltip says, and as a line on the canvas says while
 * there are boxes to connect but no arrows; "Connect to…" in a component's
 * Details is the keyboard's way. With a
 * workflow selected, each arrow leaving a box in its path has a "+" that adds
 * a call along it; the outline's "Add a call from …" is the keyboard's way. A
 * box moves by dragging it, or with the arrow keys once it has the focus,
 * and a group, with its boxes, by its boundary the same way; a place is
 * only visual, so the lists don't change. With no
 * components, a line on the canvas says what to do instead (UX design
 * §2.1 step 1), and zoom is unusable. The workflows are the dock's
 * Workflows tab. The rail comes first in the tab order.
 */
export function ArchitectureView(props: ArchitectureViewProps) {
  const displayNameOf = useDisplayNames();
  const { record, badges, accountIssues } = props;
  const content = useMemo(
    () => diagramOf(record, { displayNameOf, badges, accountIssues }),
    [record, displayNameOf, badges, accountIssues],
  );
  const headingId = useId();
  const selecting = useDiagramSelection(props);
  const empty = content.nodes.length === 0;
  const [zoom, setZoom] = useState<ZoomActions>();
  const [railInsetPx, setRailInsetPx] = useState(0);
  const drawn = { ...props, content, selecting, onZoom: setZoom, railInsetPx };
  return (
    <section aria-labelledby={headingId} className={styles.canvas}>
      <h3 id={headingId} className={styles.heading}>
        Architecture
      </h3>
      <ToolRail zoom={empty ? undefined : zoom} onInset={setRailInsetPx} />
      {empty ? <EmptyCanvas /> : <Drawing {...drawn} />}
      {unconnected(content) && <ConnectLine />}
    </section>
  );
}

/** What the canvas says while there are no components to draw. */
function EmptyCanvas() {
  return (
    <p className={styles.empty}>
      No components yet. Add one to start describing your system.
    </p>
  );
}

/**
 * Whether the canvas has boxes to connect and no arrows yet: two boxes at
 * least, since a lone box has nothing to connect to.
 */
function unconnected({ nodes, edges }: DiagramContent): boolean {
  return nodes.length >= 2 && edges.length === 0;
}

/**
 * How to connect boxes, in the empty canvas's voice, along the canvas's
 * bottom edge. It's text, not a control, so it takes no tab stop, and a
 * drag passes through it to the diagram.
 */
function ConnectLine() {
  return (
    <p className={styles.connect}>
      Drag from a box&rsquo;s handle to another box to connect them
    </p>
  );
}

/** What the diagram draws, and its selection. */
interface DrawingProps extends ArchitectureViewProps {
  readonly content: DiagramContent;
  readonly selecting: DiagramSelection;
  /** Called with the diagram's zoom actions once it has loaded. */
  readonly onZoom: (zoom: ZoomActions | undefined) => void;
  /** How much of the canvas's left the tool rail covers, which a fit leaves clear. */
  readonly railInsetPx: number;
}

/** The diagram of a project with components. */
function Drawing(props: DrawingProps) {
  const { record, content, onConnect, onMove, selecting } = props;
  const offers = useEdgeOffers({
    project: record.project,
    selection: props.selection,
    ...props.offering,
  });
  return (
    <Diagram
      content={content}
      label={`Architecture diagram of ${record.project.name}`}
      marks={selecting.marks}
      offers={offers}
      onSelect={selecting.onItem}
      onConnect={({ source, target }) => {
        onConnect(source, target);
      }}
      onMove={({ id, position }) => {
        onMove(id, position);
      }}
      onGroupMove={props.onGroupMove}
      onZoom={props.onZoom}
      fitLeftInsetPx={props.railInsetPx}
    />
  );
}

/** The screen's selection in the diagram's terms, and what an item selects. */
interface DiagramSelection {
  /** What the diagram marks: the selection, and a workflow's path. */
  readonly marks: DiagramMarks;
  /** Selects the item's component or connection, or clears for none. */
  readonly onItem: (item: DiagramItem | undefined) => void;
}

/** The screen's selection in the diagram's terms, both ways. */
function useDiagramSelection({
  record,
  selection,
  onSelect,
  onClear,
}: ArchitectureViewProps): DiagramSelection {
  const { project } = record;
  const { describeSelection } = useUseCases();
  const marks = useMemo(
    () => ({
      ...marksOf(selectionOnArchitecture(project, selection)),
      numbers: describeSelection.callNumbers(project, selection),
      problems: describeSelection
        .boxProblems(project, selection)
        .map(({ componentId, text }) => ({ nodeId: componentId, text })),
    }),
    [project, selection, describeSelection],
  );
  const onItem = useCallback(
    (item: DiagramItem | undefined) => {
      if (item === undefined) {
        onClear();
        return;
      }
      onSelect(selectionOf(item));
    },
    [onSelect, onClear],
  );
  return { marks, onItem };
}

/** A selection's ringed parts and path as the diagram's marks, before its numbers. */
function marksOf({
  ringed,
  path,
}: SelectionOnArchitecture): Pick<DiagramMarks, "selected" | "path"> {
  return { selected: itemsOf(ringed), path: itemsOf(path) };
}

/** Components as nodes, edges as edges, and groups as groups. */
function itemsOf({
  componentIds,
  edgeIds,
  groupIds,
}: ArchitectureParts): DiagramItem[] {
  return [
    ...componentIds.map((id) => ({ kind: "node", id }) as const),
    ...edgeIds.map((id) => ({ kind: "edge", id }) as const),
    ...groupIds.map((id) => ({ kind: "group", id }) as const),
  ];
}
