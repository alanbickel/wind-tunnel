import type { ComponentType } from "../../domain/components/component-registry";
import type { Component, Project } from "../../domain/model/project";
import type { Layout } from "../ports/project-record";
import { workflowsCalling } from "./called-by";
import { valueAt } from "./config-value";
import { connectTargets } from "./connect-targets";
import { accountGroupOf } from "../edits/account-group-edits";
import { accountLimitLines } from "./account-quotas";
import type {
  AccountLimitLine,
  ComponentDetails,
  SettingDetails,
} from "./details";
import type { ConfigFieldDescriptor, TypeFields } from "./field-descriptor";
import { componentAccounts, componentGroups } from "./group-details";
import { removalText } from "./removal-text";
import { defaultNote, settingValueText } from "./setting-text";

/** A component, and what's known about its type. */
export interface ComponentDetailsInput {
  readonly project: Project;
  /** The record's layout, whose visual groups say which group it's in. */
  readonly layout: Layout;
  readonly component: Component;
  /** Undefined if the registry has no such type. */
  readonly type: ComponentType | undefined;
  /** Undefined if the catalog has no descriptors for the type. */
  readonly fields: TypeFields | undefined;
  /** A type's display name, for the components "Connect to…" offers. */
  readonly displayNameOf: (type: string) => string;
}

/**
 * A component's details: its name and type, each setting as its descriptor
 * reads it, with the type's default, the workflows that call it, what
 * removing it would take, the components it can connect to, the
 * visual group it's in, with the ones it could move to, and its account,
 * with every account. A
 * setting with no descriptor is still listed, by its key, so none is hidden.
 */
export function componentDetails(
  input: ComponentDetailsInput,
): ComponentDetails {
  const { project, layout, component, type, displayNameOf } = input;
  return {
    kind: "component",
    componentId: component.id,
    name: component.name,
    typeName: type?.displayName ?? component.type,
    defaultConfig: type?.defaultConfig,
    settings: [...describedSettings(input), ...undescribedSettings(input)],
    calledBy: workflowsCalling(project, component.id),
    removal: removalText(project, component),
    connectTargets: connectTargets({
      project,
      componentId: component.id,
      displayNameOf,
    }),
    ...componentGroups(layout, component.id),
    ...componentAccounts(project.architecture, component.id),
    accountLimits: boxAccountLimits(input),
  };
}

/** The quotas the component's type takes from its account, one line each. */
function boxAccountLimits(input: ComponentDetailsInput): AccountLimitLine[] {
  const { project, component, type, fields } = input;
  const group = accountGroupOf(project.architecture, component.id);
  return accountLimitLines(
    {
      type: component.type,
      account: group && { groupId: group.id, name: group.name },
      quotas: group?.quotas ?? {},
    },
    { typeOf: () => type, fieldsOf: () => fields },
  );
}

function describedSettings(input: ComponentDetailsInput): SettingDetails[] {
  const { component, type, fields } = input;
  return (fields?.fields ?? []).map((field) =>
    describedSetting({
      field,
      value: valueAt(component.config, field.key),
      defaultValue: valueAt(type?.defaultConfig, field.key),
    }),
  );
}

interface DescribedSettingInput {
  readonly field: ConfigFieldDescriptor;
  readonly value: unknown;
  readonly defaultValue: unknown;
}

function describedSetting({
  field,
  value,
  defaultValue,
}: DescribedSettingInput): SettingDetails {
  return {
    key: field.key,
    label: field.label,
    value: settingValueText(field, value),
    help: field.help,
    defaultMark: undefined,
    defaultNote:
      defaultValue === undefined
        ? undefined
        : defaultNote({ field, value: defaultValue, evidence: field.evidence }),
    editor: { field, value, defaultValue },
  };
}

/** Settings in the config that no descriptor covers, by key. */
function undescribedSettings({
  component,
  fields,
}: ComponentDetailsInput): SettingDetails[] {
  const described = new Set(fields?.fields.map((field) => field.key));
  return Object.entries(component.config)
    .filter(([key]) => !described.has(key))
    .map(([key, value]) => ({
      key,
      label: key,
      value: JSON.stringify(value),
      help: "",
      defaultNote: undefined,
      defaultMark: undefined,
      editor: undefined,
    }));
}
