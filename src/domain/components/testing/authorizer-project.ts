import type {
  AccountGroup,
  Component,
  Project,
  Step,
} from "../../model/project";
import { apiGatewayDefinition } from "../aws/api-gateway";
import { cognitoDefinition } from "../aws/cognito";
import { dynamoDbDefinition } from "../aws/dynamodb";
import { lambdaDefinition } from "../aws/lambda";
import { sqsDefinition } from "../aws/sqs";
import { verifiedPermissionsDefinition } from "../aws/verified-permissions";
import { ComponentRegistryMap } from "../component-registry-map";
import { loadWorkload, plainEdge } from "./queued-project";

// The real types an authorizer step uses (ADR-0029): an API that calls a
// Lambda authorizer or checks a Cognito pool's tokens, then its handler.

/** The registry with the types `authorizerProject` uses. */
export function authorizerRegistry(): ComponentRegistryMap {
  return new ComponentRegistryMap()
    .register(apiGatewayDefinition)
    .register(lambdaDefinition)
    .register(cognitoDefinition)
    .register(dynamoDbDefinition)
    .register(sqsDefinition)
    .register(verifiedPermissionsDefinition);
}

/** The component `[id, type]`: its type's default config, with `configs[id]` over it. */
const component = (
  [id, type]: readonly [string, string],
  configs: ComponentConfigs = {},
): Component => {
  const definition = authorizerRegistry().get(type);
  if (definition === undefined) throw new Error(`no type ${type}`);
  // The registry erases each type's config type; the default fits its own schema.
  const config = {
    ...(definition.defaultConfig as object),
    ...configs[id],
  } as Component["config"];
  return { id, type, name: id, config };
};

/** Config fields to change, by component ID, over the type's defaults. */
export type ComponentConfigs = Readonly<
  Record<string, Readonly<Record<string, unknown>>>
>;

const TYPES: readonly (readonly [string, string])[] = [
  ["api", "api-gateway"],
  ["auth-fn", "lambda"],
  ["pool", "cognito"],
  ["handler", "lambda"],
  ["table", "dynamodb"],
  ["queue", "sqs"],
  ["policies", "verified-permissions"],
  ["inner-auth", "lambda"],
];

/** Every edge an authorizer test needs. */
const EDGES = [
  plainEdge("api", "auth-fn"),
  plainEdge("api", "pool"),
  plainEdge("api", "handler"),
  plainEdge("api", "queue"),
  plainEdge("handler", "table"),
  plainEdge("queue", "auth-fn"),
  plainEdge("auth-fn", "policies"),
  plainEdge("auth-fn", "inner-auth"),
];

/** What an authorizer test changes in the project. */
export interface AuthorizerProjectInput {
  readonly configs?: ComponentConfigs;
  readonly accountGroups?: readonly AccountGroup[];
  /** The "load" workload's rate; 10 by default. */
  readonly requestsPerSec?: number;
}

/** The project with `root` as its only workflow, "w", which "load" runs. */
export function authorizerProject(
  root: Step,
  input: AuthorizerProjectInput = {},
): Project {
  const { configs, accountGroups = [], requestsPerSec = 10 } = input;
  return {
    id: "p",
    name: "Authorizers",
    architecture: {
      components: TYPES.map((t) => component(t, configs)),
      edges: [...EDGES],
      accountGroups: [...accountGroups],
    },
    workflows: [{ id: "w", name: "W", root }],
    workloads: [
      loadWorkload({
        mix: [{ workflowId: "w", weight: 1 }],
        profile: [{ atMs: 0, requestsPerSec }],
      }),
    ],
  };
}

/** `api · invoke`, which makes `calls` in order. */
export function apiCalling(...calls: Step[]): Step {
  return { id: "api-invoke", componentId: "api", action: "invoke", calls };
}

/** `handler · invoke`, which reads `table`. */
export const HANDLER: Step = {
  id: "handler-invoke",
  componentId: "handler",
  action: "invoke",
  calls: [{ id: "table-read", componentId: "table", action: "read" }],
};

/** `auth-fn · invoke` as an authorizer step. */
export const LAMBDA_AUTHORIZER: Step = {
  id: "auth-fn-invoke",
  componentId: "auth-fn",
  action: "invoke",
  role: "authorizer",
};

/** `policies · is-authorized-with-token`, as Verified Permissions' authorizer Lambda calls it. */
export const IS_AUTHORIZED_WITH_TOKEN: Step = {
  id: "policies-is-authorized-with-token",
  componentId: "policies",
  action: "is-authorized-with-token",
};

/** `inner-auth · invoke` as `auth-fn`'s own authorizer step. */
export const INNER_AUTHORIZER: Step = {
  id: "inner-auth-invoke",
  componentId: "inner-auth",
  action: "invoke",
  role: "authorizer",
};

/** `pool · check-token` as an authorizer step. */
export const COGNITO_AUTHORIZER: Step = {
  id: "pool-check-token",
  componentId: "pool",
  action: "check-token",
  role: "authorizer",
};
