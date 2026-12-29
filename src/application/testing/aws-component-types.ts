import { createAwsComponentRegistry } from "../../domain/components/aws";
import { createFieldCatalog } from "../details/create-field-catalog";
import type { IdGenerator } from "../ports/id-generator";
import { ListComponentTypes } from "../use-cases/list-component-types";
import { NewComponent } from "../use-cases/new-component";
import { ChangeStep } from "../use-cases/change-step";
import { NewCall } from "../use-cases/new-call";
import { NewEdge } from "../use-cases/new-edge";
import { NewWorkflow } from "../use-cases/new-workflow";
import { NewWorkload } from "../use-cases/new-workload";
import { NewAccountGroup } from "../use-cases/new-account-group";
import { NewGroup } from "../use-cases/new-group";
import { SetCacheSetting } from "../use-cases/set-cache-setting";
import { SetStepSetting } from "../use-cases/set-step-setting";
import { AuthorizerEdits } from "../use-cases/authorizer-edits";
import { NewAccountOfDefault } from "../use-cases/new-account-of-default";
import { SetAccountQuota } from "../use-cases/set-account-quota";
import { SequentialIds } from "./sequential-ids";

/**
 * `ListComponentTypes` over the AWS registry and the default descriptors,
 * as the browser wires it, for tests in layers that can't build a registry.
 */
export function awsListComponentTypes(): ListComponentTypes {
  return new ListComponentTypes({
    registry: createAwsComponentRegistry(),
    fields: createFieldCatalog(),
  });
}

/**
 * `NewComponent` over the AWS registry, with ids `new-1`, `new-2`, …
 * unless given others.
 */
export function awsNewComponent(
  ids: IdGenerator = new SequentialIds("new"),
): NewComponent {
  return new NewComponent({ registry: createAwsComponentRegistry(), ids });
}

/** `ChangeStep` over the AWS registry. */
export function awsChangeStep(): ChangeStep {
  return new ChangeStep({ registry: createAwsComponentRegistry() });
}

/** `SetStepSetting` over the AWS registry. */
export function awsSetStepSetting(): SetStepSetting {
  return new SetStepSetting({ registry: createAwsComponentRegistry() });
}

/** `SetCacheSetting` over the AWS registry. */
export function awsSetCacheSetting(): SetCacheSetting {
  return new SetCacheSetting({ registry: createAwsComponentRegistry() });
}

/** `AuthorizerEdits` over the AWS registry. */
export function awsAuthorizerEdits(): AuthorizerEdits {
  return new AuthorizerEdits({ registry: createAwsComponentRegistry() });
}

/**
 * `NewCall` over the AWS registry, with ids `call-1`, `call-2`, …
 * unless given others.
 */
export function awsNewCall(
  ids: IdGenerator = new SequentialIds("call"),
): NewCall {
  return new NewCall({ registry: createAwsComponentRegistry(), ids });
}

/**
 * `NewEdge` over the AWS registry, with ids `edge-1`, `edge-2`, …
 * unless given others.
 */
export function awsNewEdge(
  ids: IdGenerator = new SequentialIds("edge"),
): NewEdge {
  return new NewEdge({ registry: createAwsComponentRegistry(), ids });
}

/**
 * `NewWorkflow` over the AWS registry, with ids `wf-1`, `wf-2`, … (a
 * workflow's, then its first step's) unless given others.
 */
export function awsNewWorkflow(
  ids: IdGenerator = new SequentialIds("wf"),
): NewWorkflow {
  return new NewWorkflow({ registry: createAwsComponentRegistry(), ids });
}

/** `NewWorkload` with ids `wl-1`, `wl-2`, … unless given others. */
export function newWorkload(
  ids: IdGenerator = new SequentialIds("wl"),
): NewWorkload {
  return new NewWorkload({ ids });
}

/** `NewGroup` with ids `group-1`, `group-2`, … unless given others. */
export function newGroup(
  ids: IdGenerator = new SequentialIds("group"),
): NewGroup {
  return new NewGroup({ ids });
}

/** `SetAccountQuota` over the AWS registry. */
export function awsSetAccountQuota(): SetAccountQuota {
  return new SetAccountQuota({ registry: createAwsComponentRegistry() });
}

/** `NewAccountOfDefault` with ids `account-1`, `account-2`, … unless given others. */
export function newAccountOfDefault(
  ids: IdGenerator = new SequentialIds("account"),
): NewAccountOfDefault {
  return new NewAccountOfDefault({ ids });
}

/** `NewAccountGroup` with ids `account-1`, `account-2`, … unless given others. */
export function newAccountGroup(
  ids: IdGenerator = new SequentialIds("account"),
): NewAccountGroup {
  return new NewAccountGroup({ ids });
}
