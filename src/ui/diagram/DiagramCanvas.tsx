import {
  Background,
  ReactFlow,
  useReactFlow,
  useStore,
  type AriaLabelConfig,
  type FitViewOptions,
  type Node,
  type ReactFlowProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  canConnect,
  NO_MARKS,
  type DiagramConnection,
  type DiagramContent,
  type DiagramItem,
  type EdgeOffer,
  type DiagramMarks,
  type DiagramGroupMove,
  type DiagramMove,
  type DiagramNode,
} from "./diagram-model";
import { fitOptions } from "./fit-options";
import { groupIdOf, nodeIdOf } from "./node-id-of";
import { inTabOrder } from "./tab-order";
import type { ZoomActions } from "./zoom-actions";
import { toFlowEdge, toFlowNode, withOffer } from "./to-react-flow";
import { OFFER_EDGE_TYPE, OfferEdge } from "./OfferEdge";
import { NODE_TYPES as BOX_NODE_TYPES } from "./BoxNode";
import { flowGroupsOf } from "./flow-groups";
import { GROUP_NODE_TYPES } from "./GroupBoundaryNode";
import { groupIdOfNode } from "./group-node";
import { useMeasuredSizes, type MeasuredSizes } from "./useMeasuredSizes";
import type { HeldPositions } from "./node-moving";
import { useNodeMoves, type NodeMoves } from "./useNodeMoves";

/**
 * React Flow still points each box and arrow at a description, which by
 * default offers select, move, and delete. Say what's true instead: a
 * sentence for each thing the canvas lets a box do, in this order.
 */
const TEXT_VERSION = "The Components tab in the dock lists the same items.";
const READ_ONLY = "Read-only.";
const SELECT_SENTENCE = "Press Enter to show its details.";
const MOVE_SENTENCE = "Press the arrow keys, or drag it, to move it.";
const CONNECT_SENTENCE =
  "Drag from its right edge to another box to connect them.";

/** The canvas's dots, larger than React Flow's default of 1, so they show. */
const GRID_DOT_SIZE = 2;

/**
 * How the diagram fits, and whether the user has moved the view since the
 * last fit: a pan, a wheel or pinch zoom, or a zoom button. While they
 * have, a change of the box's size keeps their view.
 */
interface FitState {
  readonly fit: FitViewOptions;
  readonly viewMoved: RefObject<boolean>;
}

/**
 * Fits the diagram to its box again whenever the box changes size, or the
 * fit does (the rail's inset is measured after the first render), until
 * the user moves the view. React Flow's `fitView` fits only once, when
 * the diagram opens, but the box grows and shrinks with the window, the
 * dock, and the inspector. Render it inside `<ReactFlow>`.
 */
function FitViewOnResize({ fit, viewMoved }: FitState) {
  const { fitView } = useReactFlow();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);

  useEffect(() => {
    if (viewMoved.current) return;
    void fitView(fit);
  }, [fitView, fit, viewMoved, width, height]);

  return null;
}

interface ReportZoomProps extends FitState {
  readonly onZoom: DiagramCanvasProps["onZoom"];
}

/**
 * Hands the zoom actions to whoever draws the buttons, which can't use React
 * Flow's hooks from outside it. Zooming in or out is a move of the view, so
 * resizes keep it; Fit uses the automatic fit's options, and resizes fit
 * again after it. Render it inside `<ReactFlow>`.
 */
function ReportZoom({ onZoom, fit, viewMoved }: ReportZoomProps) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();

  useEffect(() => {
    const moved = (zoom: () => unknown) => () => {
      viewMoved.current = true;
      void zoom();
    };
    onZoom?.({
      zoomIn: moved(zoomIn),
      zoomOut: moved(zoomOut),
      fit: () => {
        viewMoved.current = false;
        void fitView(fit);
      },
    });
  }, [onZoom, zoomIn, zoomOut, fitView, fit, viewMoved]);

  useEffect(
    () => () => {
      onZoom?.(undefined);
    },
    [onZoom],
  );

  return null;
}

/** The boxes, and the groups' boundaries behind them. */
const NODE_TYPES = { ...BOX_NODE_TYPES, ...GROUP_NODE_TYPES };

/** The arrows with an offer are drawn by the offer edge; the rest are React Flow's own. */
const EDGE_TYPES = { [OFFER_EDGE_TYPE]: OfferEdge };

export interface DiagramCanvasProps {
  readonly content: DiagramContent;
  readonly marks?: DiagramMarks | undefined;
  readonly offers?: readonly EdgeOffer[] | undefined;
  readonly onSelect?: ((item: DiagramItem | undefined) => void) | undefined;
  readonly onConnect?: ((connection: DiagramConnection) => void) | undefined;
  readonly onMove?: ((move: DiagramMove) => void) | undefined;
  readonly onGroupMove?: ((move: DiagramGroupMove) => void) | undefined;
  /** Called with the zoom actions once they work, and with undefined when they go. */
  readonly onZoom?: ((zoom: ZoomActions | undefined) => void) | undefined;
  /**
   * How far from the canvas's left edge something covers it (the tool
   * rail), which a fit leaves clear. None by default.
   */
  readonly fitLeftInsetPx?: number | undefined;
}

/**
 * The boxes and arrows, drawn by React Flow. Only `Diagram` renders it, and
 * loads it lazily, so React Flow stays out of the app's first chunk.
 */
export function DiagramCanvas(props: DiagramCanvasProps) {
  const { content, onSelect, onConnect, onMove, onZoom } = props;
  const items = useFlowItems(props);
  const fitting = useFitState(props.fitLeftInsetPx ?? 0);
  return (
    <ReactFlow
      nodes={items.nodes}
      edges={items.edges}
      nodeTypes={NODE_TYPES}
      edgeTypes={EDGE_TYPES}
      // React Flow's own selection stays off: the diagram shows the
      // selection it's given, and reports clicks through onSelect.
      elementsSelectable={false}
      // Arrows never take a tab stop; the text version is the keyboard's
      // way to select them.
      edgesFocusable={false}
      {...selectionProps(onSelect)}
      {...connectionProps({ edges: content.edges, onConnect })}
      {...items.nodeProps}
      ariaLabelConfig={descriptionsOf({ onSelect, onConnect, onMove })}
      fitView
      fitViewOptions={fitting.state.fit}
      onMoveStart={fitting.onMoveStart}
    >
      <Background size={GRID_DOT_SIZE} />
      <FitViewOnResize {...fitting.state} />
      <ReportZoom onZoom={onZoom} {...fitting.state} />
    </ReactFlow>
  );
}

/** The fit state, and what React Flow calls when the view starts to move. */
interface Fitting {
  readonly state: FitState;
  readonly onMoveStart: NonNullable<ReactFlowProps["onMoveStart"]>;
}

/**
 * The fit for the inset, and whether the user has moved the view, which
 * starts false and is set by the user's moves: React Flow passes no event
 * when the code moves the view, as a fit does, and only the user's moves
 * have one.
 */
function useFitState(leftInsetPx: number): Fitting {
  const fit = useMemo(() => fitOptions(leftInsetPx), [leftInsetPx]);
  const viewMoved = useRef(false);
  const onMoveStart = useCallback<Fitting["onMoveStart"]>((event) => {
    if (event !== null) viewMoved.current = true;
  }, []);
  return { state: { fit, viewMoved }, onMoveStart };
}

/** What the canvas draws, and what a move and a selection are reported to. */
type FlowItemsInput = Pick<
  DiagramCanvasProps,
  "content" | "marks" | "offers" | "onMove" | "onGroupMove" | "onSelect"
>;

/** What the nodes are drawn from, once the moves are held and the sizes measured. */
interface FlowNodesInput {
  readonly content: DiagramContent;
  readonly marks: DiagramMarks;
  readonly positions: HeldPositions;
  readonly sizes: MeasuredSizes;
  /** What a screen reader is told to do with a group; undefined if groups can't be selected. */
  readonly groupDescription: string | undefined;
  /** The same for a group that can't be moved, which leaves out the move sentence. */
  readonly fixedGroupDescription: string | undefined;
  /** Whether a group's boundary can be dragged, which moves the group. */
  readonly groupsMovable: boolean;
}

/**
 * The groups' boundaries and the boxes as React Flow takes them, in Tab
 * order, with each box drawn where it's held and at the size measured.
 */
function flowNodesOf(input: FlowNodesInput): Node[] {
  const { content, marks, positions, sizes, groupDescription } = input;
  const { fixedGroupDescription } = input;
  const boxes = content.nodes.map((node) => placed(node, positions));
  const groupNodes = flowGroupsOf({
    groups: content.groups,
    nodes: boxes,
    sizes,
    marks,
    description: groupDescription,
    fixedDescription: fixedGroupDescription,
    movable: input.groupsMovable,
  });
  const boxNodes = boxes.map((box) => sized(toFlowNode(box, marks), sizes));
  return inTabOrder({ groups: content.groups, groupNodes, boxNodes });
}

/**
 * The boxes and arrows as React Flow takes them, and the props that take
 * React Flow's changes to the boxes and move them.
 */
interface FlowItems {
  readonly nodes: NonNullable<ReactFlowProps["nodes"]>;
  readonly edges: NonNullable<ReactFlowProps["edges"]>;
  readonly nodeProps: NodeMoves["props"];
}

/**
 * The boxes and arrows as React Flow takes them, marking the selection and
 * the path, drawing each box being moved where it was put, and giving each
 * box the size React Flow measured, so it stays shown when its node is new.
 */
function useFlowItems({
  content,
  marks = NO_MARKS,
  offers,
  onMove,
  onGroupMove,
  onSelect,
}: FlowItemsInput): FlowItems {
  const { nodes: boxes, groups } = content;
  const moves = useNodeMoves({ nodes: boxes, groups, onMove, onGroupMove });
  const { positions, props } = moves;
  const { sizes, remember } = useMeasuredSizes();
  const nodes = useFlowNodes({
    content,
    marks,
    positions,
    sizes,
    ...groupPropsOf({ onSelect, onGroupMove }),
  });
  const edges = useMemo(
    () => edgesOf({ content, marks, offers }),
    [content, marks, offers],
  );
  const onNodesChange: NodeMoves["props"]["onNodesChange"] = (changes) => {
    remember(changes);
    props.onNodesChange?.(changes);
  };
  return { nodes, edges, nodeProps: { ...props, onNodesChange } };
}

/** The nodes as `flowNodesOf` draws them, drawn again only when what they're drawn from changes. */
function useFlowNodes(input: FlowNodesInput): Node[] {
  const { content, marks, positions, sizes } = input;
  const { groupDescription, fixedGroupDescription, groupsMovable } = input;
  return useMemo(
    () =>
      flowNodesOf({
        content,
        marks,
        positions,
        sizes,
        groupDescription,
        fixedGroupDescription,
        groupsMovable,
      }),
    [
      content,
      marks,
      positions,
      sizes,
      groupDescription,
      fixedGroupDescription,
      groupsMovable,
    ],
  );
}

/** The arrows as React Flow takes them: marked, numbered, and with their offers. */
function edgesOf({
  content,
  marks,
  offers,
}: Pick<FlowItemsInput, "content" | "offers"> & { marks: DiagramMarks }) {
  return content.edges.map((edge) =>
    withOffer(
      toFlowEdge(edge, marks),
      offers?.find((offer) => offer.edgeId === edge.id),
    ),
  );
}

/** The React Flow node, with the size React Flow measured it at, if it has. */
function sized(node: Node, sizes: MeasuredSizes): Node {
  const measured = sizes.get(node.id);
  return measured === undefined ? node : { ...node, measured };
}

/** The node, at its held position if it's being moved. */
function placed(node: DiagramNode, positions: HeldPositions): DiagramNode {
  const position = positions.get(node.id);
  return position === undefined ? node : { ...node, position };
}

/** What the canvas reports to, which decides what a box can do. */
type Abilities = Pick<DiagramCanvasProps, "onSelect" | "onConnect" | "onMove">;

/**
 * The descriptions React Flow points each box and arrow at. React Flow
 * shows `keyboardDisabled` while the keyboard is enabled, and `default`
 * while it isn't, so both say the same.
 */
function descriptionsOf(abilities: Abilities): Partial<AriaLabelConfig> {
  const node = nodeDescription(abilities);
  return {
    "node.a11yDescription.default": node,
    "node.a11yDescription.keyboardDisabled": node,
    "edge.a11yDescription.default": `${READ_ONLY} ${TEXT_VERSION}`,
  };
}

/** What the canvas reports to, which decides what a group can do. */
type GroupAbilities = Pick<DiagramCanvasProps, "onSelect" | "onGroupMove">;

/** What the groups' nodes are drawn from that depends on what the canvas reports to. */
function groupPropsOf(
  abilities: GroupAbilities,
): Pick<
  FlowNodesInput,
  "groupDescription" | "fixedGroupDescription" | "groupsMovable"
> {
  return {
    groupDescription: groupDescriptionOf(abilities),
    fixedGroupDescription: groupDescriptionOf({ onSelect: abilities.onSelect }),
    groupsMovable: abilities.onGroupMove !== undefined,
  };
}

/**
 * What a group's tab stop is described as: it can be selected, and moved
 * if `onGroupMove` is given, but not connected. Undefined without
 * `onSelect`, where a group is inert.
 */
function groupDescriptionOf({
  onSelect,
  onGroupMove,
}: GroupAbilities): string | undefined {
  if (onSelect === undefined) return undefined;
  const sentences = [SELECT_SENTENCE, onGroupMove && MOVE_SENTENCE];
  return [...sentences, TEXT_VERSION].filter(Boolean).join(" ");
}

/** A sentence for each thing a box can do, or "Read-only.", then the text version. */
function nodeDescription({ onSelect, onConnect, onMove }: Abilities): string {
  const sentences = [
    onSelect && SELECT_SENTENCE,
    onMove && MOVE_SENTENCE,
    onConnect && CONNECT_SENTENCE,
  ].filter((sentence) => sentence !== undefined);
  if (sentences.length === 0) sentences.push(READ_ONLY);
  return [...sentences, TEXT_VERSION].join(" ");
}

/** The props that select, if `onSelect` is given, or keep the canvas read-only. */
type SelectionProps = Pick<
  ReactFlowProps,
  "nodesFocusable" | "onNodeClick" | "onEdgeClick" | "onPaneClick" | "onKeyDown"
>;

function selectionProps(
  onSelect: DiagramCanvasProps["onSelect"],
): SelectionProps {
  if (onSelect === undefined) {
    // Otherwise each box is a tab stop whose description offers select,
    // move, and delete, none of which a read-only view supports.
    return { nodesFocusable: false };
  }
  return {
    // A box takes a tab stop, so Enter can select it, and the arrow keys
    // move it if the canvas moves boxes.
    nodesFocusable: true,
    onNodeClick: (_event, node) => {
      onSelect(itemOfNode(node));
    },
    onEdgeClick: (_event, edge) => {
      onSelect({ kind: "edge", id: edge.id });
    },
    onPaneClick: () => {
      onSelect(undefined);
    },
    onKeyDown: (event) => {
      selectNodeByKey(event, onSelect);
    },
  };
}

/** The arrows already drawn, and what a new one is reported to. */
interface ConnectionInput {
  readonly edges: DiagramContent["edges"];
  readonly onConnect: DiagramCanvasProps["onConnect"];
}

/** The props that let a drag between boxes draw an arrow, if `onConnect` is given. */
type ConnectionProps = Pick<
  ReactFlowProps,
  "nodesConnectable" | "onConnect" | "isValidConnection"
>;

function connectionProps({
  edges,
  onConnect,
}: ConnectionInput): ConnectionProps {
  if (onConnect === undefined) return { nodesConnectable: false };
  return {
    nodesConnectable: true,
    // Refuses a loop or a second arrow the same way before it's dropped,
    // so React Flow never draws one.
    isValidConnection: ({ source, target }) =>
      canConnect(edges, { source, target }),
    onConnect: ({ source, target }) => {
      onConnect({ source, target });
    },
  };
}

/** The group a node is the boundary of, if it is one, else the box it is. */
function itemOfNode(node: Node): DiagramItem {
  const groupId = groupIdOfNode(node);
  return groupId === undefined
    ? { kind: "node", id: node.id }
    : { kind: "group", id: groupId };
}

/** Selects the focused box or group when Enter is pressed on it; other keys pass. */
function selectNodeByKey(
  event: KeyboardEvent,
  onSelect: (item: DiagramItem) => void,
): void {
  if (event.key !== "Enter") return;
  const groupId = groupIdOf(event.target);
  if (groupId !== undefined) {
    onSelect({ kind: "group", id: groupId });
    return;
  }
  const id = nodeIdOf(event.target);
  if (id === undefined) return;
  onSelect({ kind: "node", id });
}
