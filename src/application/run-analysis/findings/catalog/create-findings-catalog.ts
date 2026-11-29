import { apiGatewayAdvice } from "./api-gateway-advice";
import { cognitoAdvice } from "./cognito-advice";
import { dynamoDbAdvice } from "./dynamo-db-advice";
import { lambdaAdvice } from "./lambda-advice";
import { neptuneAdvice } from "./neptune-advice";
import { rdsAdvice } from "./rds-advice";
import { s3Advice } from "./s3-advice";
import { sqsAdvice } from "./sqs-advice";
import type { FindingsCatalog, TypeAdvice } from "./type-advice";
import { verifiedPermissionsAdvice } from "./verified-permissions-advice";

/** Every type's advice. A new type adds a file and one line here. */
const ADVICE: readonly TypeAdvice[] = [
  apiGatewayAdvice,
  lambdaAdvice,
  rdsAdvice,
  sqsAdvice,
  dynamoDbAdvice,
  s3Advice,
  cognitoAdvice,
  verifiedPermissionsAdvice,
  neptuneAdvice,
];

/**
 * The default catalog of fixes, keyed by component type and limit or
 * finding kind, with each type's words for its own IDs.
 */
export function createFindingsCatalog(): FindingsCatalog {
  return new Map(ADVICE.map((advice) => [advice.type, advice]));
}
