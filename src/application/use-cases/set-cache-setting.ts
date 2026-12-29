import type { ComponentRegistry } from "../../domain/components/component-registry";
import {
  setCacheSetting,
  type CacheSettingChange,
} from "../edits/step-cache-edits";
import type { ProjectRecord } from "../ports/project-record";

export interface SetCacheSettingDependencies {
  /** Each type's cache settings: their defaults and their schemas. */
  readonly registry: ComponentRegistry;
}

/**
 * The edit command for one of a step's cache settings, over the registered
 * types (ADR-0028): the UI can't reach the registry, so it runs
 * `setCacheSetting` through this. Like any command, it's a function from
 * record to record: the screen saves it as one undo step.
 */
export class SetCacheSetting {
  private readonly deps: SetCacheSettingDependencies;

  constructor(deps: SetCacheSettingDependencies) {
    this.deps = deps;
  }

  execute(record: ProjectRecord, change: CacheSettingChange): ProjectRecord {
    return setCacheSetting(record, { ...change, registry: this.deps.registry });
  }
}
