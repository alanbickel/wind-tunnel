import type { AccountGroup, Component, Project } from "../../model/project";
import { ComponentRegistryMap } from "../component-registry-map";
import type { ComponentRegistry } from "../component-registry";
import {
  messageQueueDefinition,
  workerPoolDefinition,
} from "./fake-definitions";

// A project for tests of account groups (ADR-0027): two worker pools, a
// type that declares account limits, and a queue, a type that declares
// none, with no edges or workflows. Its account groups are the test's.

/** The worker pool and queue types, as the project's components need. */
export function accountsRegistry(): ComponentRegistry {
  return new ComponentRegistryMap()
    .register(workerPoolDefinition)
    .register(messageQueueDefinition);
}

const pool = (id: string): Component => ({
  id,
  type: workerPoolDefinition.type,
  name: id,
  config: workerPoolDefinition.defaultConfig,
});

/** Worker pools "a" and "b", and queue "q", in these account groups. */
export function accountsProject(accountGroups: AccountGroup[] = []): Project {
  return {
    id: "accounts",
    name: "Accounts",
    architecture: {
      components: [
        pool("a"),
        pool("b"),
        {
          id: "q",
          type: messageQueueDefinition.type,
          name: "q",
          config: messageQueueDefinition.defaultConfig,
        },
      ],
      edges: [],
      accountGroups,
    },
    workflows: [],
    workloads: [],
  };
}

/** An account group with these components and no quotas. */
export function accountGroup(
  id: string,
  componentIds: readonly string[],
): AccountGroup {
  return { id, name: id, componentIds, quotas: {} };
}
