import type { ComponentRegistry } from "../../domain/components/component-registry";
import {
  setAccountQuota,
  type SetAccountQuotaInput,
} from "../edits/account-quota-edits";
import type { ProjectRecord } from "../ports/project-record";

export interface SetAccountQuotaDependencies {
  /** Each type's quota schema and defaults. */
  readonly registry: ComponentRegistry;
}

/** The change, without the registry the use case brings. */
export type AccountQuotaChange = Omit<SetAccountQuotaInput, "registry">;

/**
 * The edit command for one of an account's quotas, over the registered
 * types (ADR-0027): the UI can't reach the registry, so it runs
 * `setAccountQuota` through this, as a step's setting goes through
 * `SetStepSetting`.
 */
export class SetAccountQuota {
  private readonly deps: SetAccountQuotaDependencies;

  constructor(deps: SetAccountQuotaDependencies) {
    this.deps = deps;
  }

  execute(record: ProjectRecord, change: AccountQuotaChange): ProjectRecord {
    return setAccountQuota(record, { ...change, registry: this.deps.registry });
  }
}
