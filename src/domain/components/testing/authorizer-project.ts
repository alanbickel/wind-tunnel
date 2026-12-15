import type { Component, Project, Step } from "../../model/project";
import { apiGatewayDefinition } from "../aws/api-gateway";
import { cognitoDefinition } from "../aws/cognito";
import { dynamoDbDefinition } from "../aws/dynamodb";
import { lambdaDefinition } from "../aws/lambda";
import { sqsDefinition } from "../aws/sqs";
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
    .register(sqsDefinition);
}

const component = (id: string, type: string): Component => {
  const definition = authorizerRegistry().get(type);
  if (definition === undefined) throw new Error(`no type ${type}`);
  // The registry erases each type's config type; the default fits its own schema.
  const config = definition.defaultConfig as Component["config"];
  return { id, type, name: id, config };
};

const COMPONENTS: readonly Component[] = [
  component("api", "api-gateway"),
  component("auth-fn", "lambda"),
  component("pool", "cognito"),
  component("handler", "lambda"),
  component("table", "dynamodb"),
  component("queue", "sqs"),
];

/** Every edge an authorizer test needs. */
const EDGES = [
  plainEdge("api", "auth-fn"),
  plainEdge("api", "pool"),
  plainEdge("api", "handler"),
  plainEdge("api", "queue"),
  plainEdge("handler", "table"),
  plainEdge("queue", "auth-fn"),
];

/** The project with `root` as its only workflow, "w", which "load" runs. */
export function authorizerProject(root: Step): Project {
  return {
    id: "p",
    name: "Authorizers",
    architecture: {
      components: [...COMPONENTS],
      edges: [...EDGES],
      accountGroups: [],
    },
    workflows: [{ id: "w", name: "W", root }],
    workloads: [loadWorkload({ mix: [{ workflowId: "w", weight: 1 }] })],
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

/** `pool · check-token` as an authorizer step. */
export const COGNITO_AUTHORIZER: Step = {
  id: "pool-check-token",
  componentId: "pool",
  action: "check-token",
  role: "authorizer",
};
