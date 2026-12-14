import { firstFreeName } from "../details/first-free-name";
import type { Component, Step, Workflow } from "../../domain/model/project";
import { mapSteps, stepsBelow } from "../../domain/model/step-tree";
import { valueAt } from "../details/config-value";
import type { ProjectRecord } from "../ports/project-record";
import { withoutAccountMember } from "./account-group-edits";
import { withoutGroupMember } from "./group-edits";

// Edit commands (ADR-0019): each takes the project record and returns the
// next one, doing the whole change, so it's one undo step. They don't
// check the change: a field checks its draft first, and `SaveProject`
// checks the record it saves. A command for a component the project
// doesn't have returns the record unchanged, except `addComponent`.

/** One setting of one component, and its new value. */
export interface SetComponentSettingInput {
  readonly componentId: string;
  /** The config key, e.g. `"queryWorkers"`. */
  readonly key: string;
  readonly value: unknown;
}

/** Sets one of a component's settings. */
export function setComponentSetting(
  record: ProjectRecord,
  { componentId, key, value }: SetComponentSettingInput,
): ProjectRecord {
  return changeComponent(record, {
    componentId,
    change: (component) => ({
      ...component,
      config: { ...component.config, [key]: value },
    }),
  });
}

/** A component, and its new name. */
export interface RenameComponentInput {
  readonly componentId: string;
  readonly name: string;
}

/**
 * Renames a component. Steps and edges refer to it by id, so nothing else
 * changes.
 */
export function renameComponent(
  record: ProjectRecord,
  { componentId, name }: RenameComponentInput,
): ProjectRecord {
  return changeComponent(record, {
    componentId,
    change: (component) => ({ ...component, name }),
  });
}

/** One setting of one component, and its type's defaults. */
export interface ResetComponentSettingInput {
  readonly componentId: string;
  readonly key: string;
  /** The component type's `defaultConfig`. */
  readonly defaultConfig: unknown;
}

/**
 * Sets a component's setting to its type's default. A setting the defaults
 * don't have is unset by default (an optional one), so its key is dropped.
 */
export function resetComponentSetting(
  record: ProjectRecord,
  { componentId, key, defaultConfig }: ResetComponentSettingInput,
): ProjectRecord {
  const value = valueAt(defaultConfig, key);
  if (value !== undefined) {
    return setComponentSetting(record, { componentId, key, value });
  }
  return changeComponent(record, {
    componentId,
    change: (component) =>
      Object.hasOwn(component.config, key)
        ? { ...component, config: withoutKey(component.config, key) }
        : component,
  });
}

/** The config without `key`. */
function withoutKey(
  config: Component["config"],
  key: string,
): Component["config"] {
  return Object.fromEntries(
    Object.entries(config).filter(([name]) => name !== key),
  );
}

/** A new component: its id, its type, and the type's defaults. */
export interface AddComponentInput {
  /** A new id, from the `IdGenerator` port. */
  readonly componentId: string;
  /** The component definition's type, e.g. `"lambda"`. */
  readonly type: string;
  /** The type's `defaultConfig`, which becomes the component's settings. */
  readonly defaultConfig: Readonly<Record<string, unknown>>;
}

/**
 * Adds a component with its type's default settings, named for its type
 * and the lowest number that no component of the type uses in its name
 * ("lambda-2" beside "lambda-1" and "lambda-3"). The layout doesn't place
 * it, so the diagram puts it in its spare row.
 */
export function addComponent(
  record: ProjectRecord,
  { componentId, type, defaultConfig }: AddComponentInput,
): ProjectRecord {
  const { project } = record;
  const { architecture } = project;
  const component: Component = {
    id: componentId,
    type,
    name: nextFreeName(architecture.components, type),
    config: defaultConfig,
  };
  const components = [...architecture.components, component];
  return {
    ...record,
    project: { ...project, architecture: { ...architecture, components } },
  };
}

/** `type-1`, `type-2`, …: the first that no component of `type` is named. */
function nextFreeName(components: readonly Component[], type: string): string {
  const taken = components.filter((c) => c.type === type).map((c) => c.name);
  return firstFreeName({ prefix: type, taken });
}

/** A component to remove. */
export interface RemoveComponentInput {
  readonly componentId: string;
}

/**
 * Removes a component, every edge to or from it, its place in the layout
 * (ADR-0019, decision 3), and its place in its visual group and its
 * account group, removing either if it was the last in it (ADR-0026), and
 * the account group's quotas for its type if it was the last of its type
 * there (ADR-0027). Workflow steps that call it stay as they
 * are; they become run issues, which stop only the workloads that use them.
 * The caches it holds go with it: every step it guards loses its `cache`
 * (ADR-0028 decision 1.3).
 */
export function removeComponent(
  record: ProjectRecord,
  { componentId }: RemoveComponentInput,
): ProjectRecord {
  const { project, layout } = record;
  const { architecture } = project;
  if (!architecture.components.some((c) => c.id === componentId)) return record;
  const components = architecture.components.filter(
    (c) => c.id !== componentId,
  );
  const edges = architecture.edges.filter(
    (e) => e.from !== componentId && e.to !== componentId,
  );
  const nodes = Object.fromEntries(
    Object.entries(layout.nodes).filter(([id]) => id !== componentId),
  );
  return {
    ...record,
    project: {
      ...project,
      workflows: withoutGuardsOf(project.workflows, componentId),
      architecture: {
        ...withoutAccountMember(architecture, componentId),
        components,
        edges,
      },
    },
    layout: withoutGroupMember({ ...layout, nodes }, componentId),
  };
}

/**
 * The workflows without the cache guards `ownerId` holds. A workflow with
 * none stays as it was, and so do the workflows if none has one.
 */
function withoutGuardsOf(
  workflows: readonly Workflow[],
  ownerId: string,
): readonly Workflow[] {
  const guarded = (step: Step) => step.cache?.ownerId === ownerId;
  const hasGuard = ({ root }: Workflow) =>
    [root, ...stepsBelow(root)].some(guarded);
  if (!workflows.some(hasGuard)) return workflows;
  const drop = (step: Step) => (guarded(step) ? withoutCache(step) : step);
  return workflows.map((workflow) =>
    hasGuard(workflow)
      ? { ...workflow, root: mapSteps(workflow.root, drop) }
      : workflow,
  );
}

/** The step without its cache, naming every field it keeps. */
function withoutCache(step: Step): Step {
  const { id, componentId, action, settings, calls, async } = step;
  return {
    id,
    componentId,
    action,
    ...(settings && { settings }),
    ...(calls && { calls }),
    ...(async && { async }),
  };
}

interface ChangeComponentInput {
  readonly componentId: string;
  readonly change: (component: Component) => Component;
}

/** The record with one component changed, or as it was if there's no such component or the change leaves it as it was. */
function changeComponent(
  record: ProjectRecord,
  { componentId, change }: ChangeComponentInput,
): ProjectRecord {
  const { project } = record;
  const { architecture } = project;
  const target = architecture.components.find((c) => c.id === componentId);
  if (target === undefined) return record;
  const changed = change(target);
  if (changed === target) return record;
  const components = architecture.components.map((component) =>
    component === target ? changed : component,
  );
  return {
    ...record,
    project: { ...project, architecture: { ...architecture, components } },
  };
}
