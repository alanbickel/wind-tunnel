import type { AccountSample } from "../engine/simulation-events";
import { AccountTally } from "./account-tally";
import { ComponentTally } from "./component-tally";
import type {
  AccountLimitUse,
  AccountMetrics,
  ComponentMetrics,
  MetricsSnapshot,
  WorkflowMetrics,
} from "./metrics-snapshot";
import { WorkflowTally } from "./workflow-tally";

/** Which account's limits, of which type, an `AccountTally` holds. */
type AccountKey = Pick<AccountSample, "accountId" | "type">;

/** Running counts for every component and workflow, and every account's limits. */
export class Tally {
  private readonly components = new Map<string, ComponentTally>();
  /** Keyed by account and type; an account's limits of each type with a shared limit. */
  private readonly accounts = new Map<string, AccountTally>();
  private readonly workflows = new Map<string, WorkflowTally>();

  constructor(componentIds: string[], workflowIds: string[]) {
    for (const id of componentIds) this.component(id);
    for (const id of workflowIds) this.workflow(id);
  }

  component(id: string): ComponentTally {
    let tally = this.components.get(id);
    if (tally === undefined) {
      tally = new ComponentTally();
      this.components.set(id, tally);
    }
    return tally;
  }

  workflow(id: string): WorkflowTally {
    let tally = this.workflows.get(id);
    if (tally === undefined) {
      tally = new WorkflowTally();
      this.workflows.set(id, tally);
    }
    return tally;
  }

  /** The tally for one account's limits of one type, in the order first seen. */
  account({ accountId, type }: AccountKey): AccountTally {
    const key = `${accountId}\u0000${type}`;
    let tally = this.accounts.get(key);
    if (tally === undefined) {
      tally = new AccountTally();
      this.accounts.set(key, tally);
    }
    return tally;
  }

  add(window: Tally): void {
    for (const [id, tally] of window.components) this.component(id).add(tally);
    for (const [id, tally] of window.workflows) this.workflow(id).add(tally);
    for (const tally of window.accounts.values()) {
      this.account(tally).add(tally);
    }
  }

  reset(): void {
    for (const tally of this.components.values()) tally.reset();
    for (const tally of this.workflows.values()) tally.reset();
  }

  snapshot(startMs: number, endMs: number): MetricsSnapshot {
    const components: Record<string, ComponentMetrics> = {};
    for (const [id, tally] of this.components) components[id] = tally.metrics();
    const workflows: Record<string, WorkflowMetrics> = {};
    for (const [id, tally] of this.workflows) workflows[id] = tally.metrics();
    return {
      startMs,
      endMs,
      components,
      accounts: this.accountMetrics(),
      workflows,
    };
  }

  /** Each account's limits of every type, keyed by account ID. */
  private accountMetrics(): Record<string, AccountMetrics> {
    const byAccount: Record<string, AccountLimitUse[]> = {};
    for (const tally of this.accounts.values()) {
      const limits = byAccount[tally.accountId] ?? [];
      limits.push(...tally.limits());
      byAccount[tally.accountId] = limits;
    }
    return Object.fromEntries(
      Object.entries(byAccount).map(([id, limits]) => [id, { limits }]),
    );
  }
}
