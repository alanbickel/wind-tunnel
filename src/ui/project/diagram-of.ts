import type {
  Layout,
  ProjectRecord,
} from "../../application/ports/project-record";
import type { AccountIssueView } from "../../application/run-checks/account-issue-views";
import { STATUS_WORDS } from "../../application/run-analysis/component-status";
import type { Architecture, Component } from "../../domain/model/project";
import type { RunBadges } from "../run/run-badges";
import type {
  DiagramContent,
  DiagramGroup,
  DiagramStatus,
  DiagramNode,
  DiagramPoint,
} from "../diagram/diagram-model";

/** Spacing for components the layout doesn't place. */
const SPARE_COLUMN_WIDTH_PX = 250;
const SPARE_ROW_GAP_PX = 150;

/** What a diagram draws besides the architecture. */
export interface DiagramOfOptions {
  /** A component type's name in words, e.g. "API Gateway" for `api-gateway`. */
  readonly displayNameOf: (type: string) => string;
  /** The run on screen's status badges; none to draw none. */
  readonly badges?: RunBadges | undefined;
  /** The accounts' problems; an account with one says so on its band. */
  readonly accountIssues?: readonly AccountIssueView[] | undefined;
}

/**
 * A project's architecture as a diagram: a node per component, at its place
 * in the layout, with its type in words and, after a run, its status badge;
 * and an arrow per edge. Components the layout doesn't place go in a row of
 * their own under all the others, so they're still shown.
 */
export function diagramOf(
  { project, layout }: ProjectRecord,
  options: DiagramOfOptions,
): DiagramContent {
  const { components, edges } = project.architecture;
  const spareRowY = spareRowYOf(layout);
  const unplaced = components.filter((c) => !Object.hasOwn(layout.nodes, c.id));
  const positionOf = (component: Component): DiagramPoint =>
    layout.nodes[component.id] ?? {
      x: unplaced.indexOf(component) * SPARE_COLUMN_WIDTH_PX,
      y: spareRowY,
    };
  return {
    nodes: components.map((component) =>
      nodeOf({
        component,
        position: positionOf(component),
        groupLabel: groupLabelOf(layout, component.id),
        ...accountPlaceOf(project.architecture, component.id),
        ...options,
      }),
    ),
    edges: edges.map(({ id, from, to }) => ({ id, source: from, target: to })),
    groups: groupsOf({
      architecture: project.architecture,
      layout,
      ...options,
    }),
  };
}

/** What the diagram's groups are drawn from: the architecture, the layout, and the diagram's options. */
interface GroupsOfInput extends DiagramOfOptions {
  readonly architecture: Architecture;
  readonly layout: Layout;
}

/** The layout's visual groups, then the architecture's accounts, as the diagram draws them. */
function groupsOf({
  architecture: { accountGroups },
  layout,
  accountIssues = [],
  badges,
}: GroupsOfInput): DiagramGroup[] {
  const over = new Set(accountIssues.map((issue) => issue.accountId));
  const visual = layout.groups.map(({ id, name, componentIds }) => ({
    id,
    label: name,
    kind: "visual" as const,
    nodeIds: componentIds,
  }));
  const accounts = accountGroups.map(({ id, name, componentIds }) => ({
    id,
    label: name,
    kind: "account" as const,
    overReserved: over.has(id) ? (true as const) : undefined,
    status: badgeOf(badges?.accounts.get(id), badges),
    nodeIds: componentIds,
  }));
  return [...visual, ...accounts];
}

interface NodeOfInput extends DiagramOfOptions {
  readonly component: Component;
  readonly position: DiagramPoint;
  readonly groupLabel: string | undefined;
  readonly accountLabel: string | undefined;
  readonly inDefaultAccount: true | undefined;
}

function nodeOf(input: NodeOfInput): DiagramNode {
  const { component, position, displayNameOf, badges } = input;
  return {
    id: component.id,
    label: component.name,
    caption: displayNameOf(component.type),
    icon: component.type,
    status: statusOf(component.id, badges),
    position,
    groupLabel: input.groupLabel,
    accountLabel: input.accountLabel,
    inDefaultAccount: input.inDefaultAccount,
  };
}

/**
 * The name of the first group in the layout that holds the component, the
 * one it's tabbed under; none if it's in no group.
 */
function groupLabelOf(layout: Layout, componentId: string): string | undefined {
  return layout.groups.find((group) => group.componentIds.includes(componentId))
    ?.name;
}

/** Where a component is among the accounts: the first one that holds it, or the default account once the project has any. */
function accountPlaceOf(
  { accountGroups }: Architecture,
  componentId: string,
): Pick<NodeOfInput, "accountLabel" | "inDefaultAccount"> {
  const account = accountGroups.find((g) =>
    g.componentIds.includes(componentId),
  );
  return {
    accountLabel: account?.name,
    inDefaultAccount:
      account === undefined && accountGroups.length > 0 ? true : undefined,
  };
}

/** The component's badge, or undefined if there's no run or it has no status. */
function statusOf(
  componentId: string,
  badges: RunBadges | undefined,
): DiagramStatus | undefined {
  return badgeOf(badges?.statuses.get(componentId), badges);
}

/** The badge for a status, drawn hollow when the run is out of date. */
function badgeOf(
  kind: DiagramStatus["kind"] | undefined,
  badges: RunBadges | undefined,
): DiagramStatus | undefined {
  if (badges === undefined || kind === undefined) return undefined;
  return { kind, word: STATUS_WORDS[kind], outOfDate: badges.outOfDate };
}

/** Just below the lowest placed component, or 0 if none is placed. */
function spareRowYOf(layout: Layout): number {
  const ys = Object.values(layout.nodes).map((point) => point.y);
  if (ys.length === 0) return 0;
  return Math.max(...ys) + SPARE_ROW_GAP_PX;
}
