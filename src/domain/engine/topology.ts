import type { RequestSettings } from "../components/component-behavior";
import type { Step, Workflow } from "../model/project";
import type { CachedCall, GuardedCallPlan } from "./guarded-calls";
import type {
  RuntimeAccount,
  RuntimeComponent,
  RuntimeEdge,
} from "./runtime-records";

/**
 * The parts of a project a run looks up as it goes: components with their
 * behaviors, the edges between them, and workflows. Each lookup throws if
 * the part is missing, which validation should have ruled out.
 */
export interface Topology {
  /** The component with this ID. */
  component(id: string): RuntimeComponent;
  /** Every component, in the project's order. */
  allComponents(): Iterable<RuntimeComponent>;
  /** Every account's shared limits, in the order the engine built them. */
  allAccounts(): Iterable<RuntimeAccount>;
  /**
   * Every guarded call the workload reaches, off caches included, in the
   * project's workflow and step order (ADR-0028 decision 4.2).
   */
  allGuardedCalls(): readonly GuardedCallPlan[];
  /**
   * The edge a call travels along, its retries resolved; the user's call
   * (no `fromId`) has none.
   */
  edgeFor(fromId: string | undefined, toId: string): RuntimeEdge | undefined;
  /** The workflow with this ID. */
  workflow(id: string): Workflow;
  /**
   * The request settings `step`'s component gets with each arrival from
   * it, parsed when the run was built (ADR-0024). Only the steps of the
   * workload's workflows have them.
   */
  settingsFor(step: Step): RequestSettings;
  /**
   * The cache that guards `step`, with its plan, if it's a guarded call
   * whose cache looks up (ADR-0028). Undefined for any other step, and for
   * a guarded call whose cache is off: every call is made.
   */
  cacheFor(step: Step): CachedCall | undefined;
  /**
   * Whether `step` is an authorizer step that the calling component checks
   * itself, because its authorizer's type says `checkedByCaller`: the step
   * succeeds at once, with no call (ADR-0029 decision 3).
   */
  checkedByCaller(step: Step): boolean;
}
