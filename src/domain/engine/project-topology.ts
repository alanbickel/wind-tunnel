import type { RequestSettings } from "../components/component-behavior";
import type {
  ComponentRegistry,
  ComponentType,
} from "../components/component-registry";
import {
  accountsWithMembers,
  membersByType,
} from "../model/accounts-with-members";
import {
  type Project,
  type Step,
  type Workflow,
  type Workload,
} from "../model/project";
import { stepsOfWorkflow } from "../model/step-tree";
import {
  buildGuardedCalls,
  type CachedCall,
  type GuardedCallPlan,
  type GuardedCalls,
} from "./guarded-calls";
import { resolveRetry } from "./resolve-retry";
import type {
  RuntimeAccount,
  RuntimeComponent,
  RuntimeEdge,
  Visit,
} from "./runtime-records";
import type { RandomStreams } from "./simulation-events";
import type { Topology } from "./topology";

export interface ProjectTopologyInput {
  readonly components: ReadonlyMap<string, RuntimeComponent>;
  /** Every account's shared limits, in the order the engine built them. */
  readonly accountLimits: readonly RuntimeAccount[];
  /** Each edge with its retries resolved against its target's type. */
  readonly edges: readonly RuntimeEdge[];
  readonly workflows: readonly Workflow[];
  /** Each step's parsed request settings, by step ID. */
  readonly settings: ReadonlyMap<string, RequestSettings>;
  /** The guarded calls the workload reaches, and their caches. */
  readonly guardedCalls: GuardedCalls;
  /**
   * The IDs of the components whose type's authorizer is checked by its
   * caller (ADR-0029 decision 3).
   */
  readonly checkedByCaller: ReadonlySet<string>;
}

/** A `Topology` over maps built once, at the start of a run. */
export class ProjectTopology implements Topology {
  private readonly components: ReadonlyMap<string, RuntimeComponent>;
  /** The shared limits of every account, for the run to read (ADR-0027 decision 6.1). */
  readonly accountLimits: readonly RuntimeAccount[];
  /** Keyed by `edgeKey(from, to)`. */
  private readonly edges: ReadonlyMap<string, RuntimeEdge>;
  private readonly workflows: ReadonlyMap<string, Workflow>;
  private readonly settings: ReadonlyMap<string, RequestSettings>;
  private readonly guardedCallPlans: readonly GuardedCallPlan[];
  private readonly cached: ReadonlyMap<string, CachedCall>;
  private readonly checkedByCallerIds: ReadonlySet<string>;

  constructor(input: ProjectTopologyInput) {
    this.checkedByCallerIds = input.checkedByCaller;
    this.components = input.components;
    this.accountLimits = input.accountLimits;
    this.edges = indexEdges(input.edges);
    this.workflows = new Map(input.workflows.map((w) => [w.id, w]));
    this.settings = input.settings;
    this.guardedCallPlans = input.guardedCalls.plans;
    this.cached = input.guardedCalls.cached;
  }

  component(id: string): RuntimeComponent {
    const component = this.components.get(id);
    if (component === undefined) throw new Error(`No component "${id}"`);
    return component;
  }

  allComponents(): Iterable<RuntimeComponent> {
    return this.components.values();
  }

  allAccounts(): Iterable<RuntimeAccount> {
    return this.accountLimits;
  }

  allGuardedCalls(): readonly GuardedCallPlan[] {
    return this.guardedCallPlans;
  }

  edgeFor(fromId: string | undefined, toId: string): RuntimeEdge | undefined {
    if (fromId === undefined) return undefined;
    const edge = this.edges.get(edgeKey(fromId, toId));
    if (edge === undefined) {
      throw new Error(`No edge from "${fromId}" to "${toId}"`);
    }
    return edge;
  }

  workflow(id: string): Workflow {
    const workflow = this.workflows.get(id);
    if (workflow === undefined) throw new Error(`No workflow "${id}"`);
    return workflow;
  }

  settingsFor(step: Step): RequestSettings {
    const settings = this.settings.get(step.id);
    if (settings === undefined) {
      throw new Error(`No request settings for step "${step.id}"`);
    }
    return settings;
  }

  cacheFor(step: Step): CachedCall | undefined {
    return this.cached.get(step.id);
  }

  checkedByCaller(step: Step): boolean {
    return (
      step.role === "authorizer" &&
      this.checkedByCallerIds.has(step.componentId)
    );
  }
}

export interface TopologyInput {
  readonly project: Project;
  readonly registry: ComponentRegistry;
  /** Each component gets the stream named `component:<id>`. */
  readonly random: RandomStreams;
  /**
   * The run's workload: the steps of its mix's workflows get settings, and
   * their guarded calls get caches. Each cache gets the stream `cache:<step id>`.
   */
  readonly workload: Workload;
}

/**
 * Builds each component's behavior from the registry, resolves each edge's
 * retries, parses the request settings of each step the workload can
 * reach, builds the caches of its guarded calls, then builds the topology.
 */
export function buildTopology(input: TopologyInput): ProjectTopology {
  const { workflows } = input.project;
  const accounts = buildAccounts(input);
  const components = buildComponents(input, accounts);
  return new ProjectTopology({
    components,
    accountLimits: accounts.limits,
    edges: resolveEdges(input),
    workflows,
    settings: parseStepSettings(input),
    guardedCalls: buildGuardedCalls(input),
    checkedByCaller: checkedByCallerIds(input),
  });
}

/** The components whose type declares its authorizer checked by its caller. */
function checkedByCallerIds({ project, registry }: TopologyInput): Set<string> {
  return new Set(
    project.architecture.components
      .filter((c) => registry.get(c.type)?.authorizer?.checkedByCaller === true)
      .map((c) => c.id),
  );
}

/**
 * The workload a run uses. Separate from the topology because the workload's
 * seed is needed to build the components' random streams.
 */
export function findWorkload(project: Project, workloadId: string): Workload {
  const workload = project.workloads.find((w) => w.id === workloadId);
  if (workload === undefined) throw new Error(`No workload "${workloadId}"`);
  return workload;
}

/** The state each account's members share, by type, and where to find it. */
interface BuiltAccounts {
  /** The state a component takes from its account, by component ID. */
  readonly stateOf: ReadonlyMap<string, unknown>;
  /** The account each component shares limits of, by component ID. */
  readonly accountOf: ReadonlyMap<string, RuntimeAccount>;
  /** The views of every shared limit, in build order. */
  readonly limits: readonly RuntimeAccount[];
}

/**
 * Builds one shared state for each account and each type with members in it
 * that declares account limits, before any member is built. The engine
 * never looks inside a state; it hands it to the members' `build`.
 */
function buildAccounts(input: TopologyInput): BuiltAccounts {
  const { registry } = input;
  const stateOf = new Map<string, unknown>();
  const accountOf = new Map<string, RuntimeAccount>();
  const limits: RuntimeAccount[] = [];
  for (const { accountId, type, members, state } of buildStates(input)) {
    const account: RuntimeAccount = {
      accountId,
      type,
      memberIds: takersOf(registry.get(type), members),
      limits: state.limits,
      limitPeaks: state.limits.map(() => 0),
    };
    for (const member of members) {
      stateOf.set(member.id, state.state);
      accountOf.set(member.id, account);
    }
    limits.push(account);
  }
  return { stateOf, accountOf, limits };
}

/** One account's members of a type that declares limits, and the state they share. */
function buildStates({ project, registry }: TopologyInput) {
  return accountsWithMembers(project.architecture).flatMap((account) =>
    [...membersByType(account.components)].flatMap(([type, members]) => {
      const state = registry.get(type)?.buildAccountState(
        account.quotas[type] ?? {},
        members.map((m) => m.config),
      );
      return state === undefined
        ? []
        : [{ accountId: account.accountId, type, members, state }];
    }),
  );
}

/** The IDs of the members that take from their account's shared limits. */
function takersOf(
  type: ComponentType | undefined,
  members: readonly { id: string; config: unknown }[],
): string[] {
  return members
    .filter((m) => type?.takesFromAccount(m.config) ?? true)
    .map((m) => m.id);
}

/** Builds each component's behavior from its type in the registry. */
function buildComponents(
  { project, registry, random }: TopologyInput,
  accounts: BuiltAccounts,
): Map<string, RuntimeComponent> {
  const components = new Map<string, RuntimeComponent>();
  for (const component of project.architecture.components) {
    const type = registry.get(component.type);
    if (type === undefined) {
      throw new Error(`Unknown component type "${component.type}"`);
    }
    const behavior = type.build<Visit>(component.config, {
      random: random(`component:${component.id}`),
      accountState: accounts.stateOf.get(component.id),
    });
    components.set(component.id, {
      id: component.id,
      behavior,
      rejectionReasons: type.rejectionReasons,
      peakInProgress: 0,
      peakQueueDepth: 0,
      limits: behavior.limits ?? [],
      limitPeaks: (behavior.limits ?? []).map(() => 0),
      account: accounts.accountOf.get(component.id),
    });
  }
  return components;
}

/**
 * Each step's request settings, parsed by its component's type with the
 * defaults filled in, by step ID: once per step, not per arrival
 * (ADR-0024 decision 3.2). Only the workload's workflows are parsed, since
 * a workflow it doesn't run may have run issues. Throws on settings that
 * don't fit, which the run checks rule out.
 */
function parseStepSettings({
  project,
  registry,
  workload,
}: TopologyInput): Map<string, RequestSettings> {
  const typeById = new Map(
    project.architecture.components.map((c) => [c.id, registry.get(c.type)]),
  );
  const typeOf = (step: Step): ComponentType => {
    const type = typeById.get(step.componentId);
    if (type === undefined)
      throw new Error(`No component "${step.componentId}"`);
    return type;
  };
  const inMix = new Set(workload.mix.map((m) => m.workflowId));
  const steps = project.workflows
    .filter((w) => inMix.has(w.id))
    .flatMap(stepsOfWorkflow);
  return new Map(
    steps.map((step) => [
      step.id,
      typeOf(step).parseSettings(step.action, step.settings),
    ]),
  );
}

/**
 * Each edge with its retries resolved against its target's type, once per
 * run: an edge's ends never change, so neither does what it resolves to
 * (ADR-0025 decision 3.3).
 */
function resolveEdges({ project, registry }: TopologyInput): RuntimeEdge[] {
  const { components, edges } = project.architecture;
  const typeById = new Map(components.map((c) => [c.id, c.type]));
  return edges.map((edge): RuntimeEdge => {
    const type = registry.get(typeById.get(edge.to) ?? "");
    if (type === undefined) {
      throw new Error(`No component type for edge "${edge.id}"'s target`);
    }
    const sdkDefaults = type.sdkRetryDefaults;
    return { ...edge, retry: resolveRetry({ retry: edge.retry, sdkDefaults }) };
  });
}

/** Edges by their endpoints. Validation rejects duplicates; the first wins. */
function indexEdges(edges: readonly RuntimeEdge[]): Map<string, RuntimeEdge> {
  const byEnds = new Map<string, RuntimeEdge>();
  for (const edge of edges) {
    const key = edgeKey(edge.from, edge.to);
    if (!byEnds.has(key)) byEnds.set(key, edge);
  }
  return byEnds;
}

function edgeKey(from: string, to: string): string {
  return `${from}\u0000${to}`;
}
