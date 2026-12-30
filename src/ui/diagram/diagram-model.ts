import type { ReactNode } from "react";

// The diagram's own types (ADR-0010). Consumers describe a diagram in these
// terms; only this folder knows they become React Flow nodes and edges.

/** A position on the canvas, in pixels from the top left. */
export interface DiagramPoint {
  readonly x: number;
  readonly y: number;
}

/** What a box's status badge says, and how it's drawn. */
export type DiagramStatusKind = "refused" | "waited" | "ok";

/** A box's status badge: a shape and a word, never color alone. */
export interface DiagramStatus {
  readonly kind: DiagramStatusKind;
  /**
   * The words on the badge (a status word, or with its count in In this
   * run), and its accessible name.
   */
  readonly word: string;
  /** Whether it's from a run of an earlier version of the project: drawn hollow. */
  readonly outOfDate: boolean;
}

/**
 * Said after a badge from a run of an earlier version of the project. Kept
 * here, not in `NodeCard`, so the text version can say it without loading
 * the icons, which belong to the lazy chunk.
 */
export const OUT_OF_DATE_NOTE = "from an earlier version of the project";

/** A box on the diagram, such as one component. */
export interface DiagramNode {
  readonly id: string;
  /** The main text, e.g. the component's name. */
  readonly label: string;
  /** Smaller text under the label, e.g. the component's type in words. */
  readonly caption: string;
  /** What picks the icon, e.g. the component's type ID; an unknown one has no icon. */
  readonly icon: string;
  /** How the box did in the run on screen; none with no run, or none for it. */
  readonly status?: DiagramStatus | undefined;
  readonly position: DiagramPoint;
  /** The name of the group the box is in, said in its accessible name; none for a box in no group. */
  readonly groupLabel?: string | undefined;
  /** The name of the account the box is in, said in its accessible name; none for a box in no account. */
  readonly accountLabel?: string | undefined;
  /** Whether the box is in the default account while the project has an account, which its accessible name says. */
  readonly inDefaultAccount?: boolean | undefined;
}

/** An arrow from one node to another. */
export interface DiagramEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
}

/**
 * How a group's boundary looks: a visual group's dashed line, or an account's
 * solid line, tint, and cloud icon.
 */
export type DiagramGroupKind = "visual" | "account";

/**
 * A group of boxes, drawn as a boundary round them (ADR-0010's addendum on
 * groups). Membership is this list of ids; the boundary fits the boxes
 * wherever they are.
 */
export interface DiagramGroup {
  readonly id: string;
  /** The name in the band along the boundary's top. */
  readonly label: string;
  readonly kind: DiagramGroupKind;
  /** True for an account whose members reserve too much: its band says "▲ over-reserved". */
  readonly overReserved?: true | undefined;
  /** How the account did in the run on screen, as its band's badge; none for a visual group, or an account with no status. */
  readonly status?: DiagramStatus | undefined;
  /** The boxes in the group, by node id. */
  readonly nodeIds: readonly string[];
}

/** Everything a `Diagram` shows. */
export interface DiagramContent {
  readonly nodes: readonly DiagramNode[];
  readonly edges: readonly DiagramEdge[];
  /** Drawn behind the boxes and the arrows. */
  readonly groups: readonly DiagramGroup[];
}

/** What can be selected on a diagram: a box, an arrow, or a group; and the default account, in the Components tab. */
export type DiagramItemKind = "node" | "edge" | "group" | "default-account";

/**
 * The default account's item: it has no boundary or id of its own, and is
 * only a row in the Components tab, so its id is fixed.
 */
export const DEFAULT_ACCOUNT_ITEM: DiagramItem = {
  kind: "default-account",
  id: "default-account",
};

/** A node, an edge, or a group, by its id. */
export interface DiagramItem {
  readonly kind: DiagramItemKind;
  readonly id: string;
}

/** Whether `item` is the selected one: the same kind, and the same id. */
export function isSelected(
  selected: DiagramItem | undefined,
  item: DiagramItem,
): boolean {
  return selected?.kind === item.kind && selected.id === item.id;
}

/**
 * What the diagram marks: the selection, ringed boxes and thickened
 * arrows, a path, such as a workflow's, drawn so it reads apart from the
 * selection, with everything off a path faded, and the numbers on the
 * path's arrows.
 */
export interface DiagramMarks {
  readonly selected: readonly DiagramItem[];
  /** With a path, whatever isn't on it is faded; with none, nothing is. */
  readonly path: readonly DiagramItem[];
  readonly numbers: readonly EdgeNumbers[];
  /** Boxes that carry a ▲ for a step of the path with no arrow to show it on; none for no such box. */
  readonly problems?: readonly BoxProblemMark[] | undefined;
}

/** A box's ▲, and what it says: "Get order's step 1 has a problem". */
export interface BoxProblemMark {
  readonly nodeId: string;
  readonly text: string;
}

/** The numbers shown on one arrow: each call along it, in the order made. */
export interface EdgeNumbers {
  readonly edgeId: string;
  readonly calls: readonly CallMark[];
}

/** A call's number, and the marks drawn beside it. */
export interface CallMark {
  readonly number: number;
  /** A shield: the call is its caller's authorizer. */
  readonly authorizer: boolean;
  /** A chip with the authorizer's cache in a word, such as "cache 120 s". */
  readonly cache: string | undefined;
  /** A ▲, "has a problem": the call's step has a run issue. */
  readonly problem?: boolean | undefined;
}

/** No selection, no path, and no numbers. */
export const NO_MARKS: DiagramMarks = { selected: [], path: [], numbers: [] };

/** Whether `item` is among `items`: the same kind, and the same id. */
export function isAmong(
  items: readonly DiagramItem[],
  item: DiagramItem,
): boolean {
  return items.some((marked) => isSelected(marked, item));
}

/** An arrow the user draws, from one node to another. */
export interface DiagramConnection {
  readonly source: string;
  readonly target: string;
}

/**
 * Whether `connection` may be drawn: not from a node to itself, and not a
 * second arrow from the same node to the same node.
 */
export function canConnect(
  edges: readonly DiagramEdge[],
  { source, target }: DiagramConnection,
): boolean {
  if (source === target) return false;
  return !edges.some((e) => e.source === source && e.target === target);
}

/** A node the user moved, and where it ended up. */
export interface DiagramMove {
  readonly id: string;
  /** The box's new top left. */
  readonly position: DiagramPoint;
}

/** A group the user moved, and how far its boxes went. */
export interface DiagramGroupMove {
  readonly groupId: string;
  /** How far each of the group's boxes moved, in canvas pixels. */
  readonly offset: DiagramPoint;
}

/**
 * What an arrow's offer asks the user, drawn in a popover at the arrow:
 * given a way to close the popover, whatever it shows. Closing it returns
 * the focus to the offer's button.
 */
export type OfferQuestion = (close: () => void) => ReactNode;

/**
 * An arrow's offer: a button at its middle that does something along that
 * arrow, such as adding a call to a workflow (UX design §7).
 */
export interface EdgeOffer {
  readonly edgeId: string;
  /** The button's name and its tooltip, e.g. "Add a call from fn-orders to orders-db". */
  readonly label: string;
  /**
   * Called when the user uses the button. Returns the question to ask in a
   * popover, or undefined when the offer needed to ask nothing and has done
   * its work.
   */
  readonly onUse: () => OfferQuestion | undefined;
}
