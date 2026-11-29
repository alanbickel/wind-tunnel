import type { FieldCatalog, TypeFields } from "./field-descriptor";
import { apiGatewayFields } from "./fields/api-gateway-fields";
import { cognitoFields } from "./fields/cognito-fields";
import { dynamoDbFields } from "./fields/dynamo-db-fields";
import { lambdaFields } from "./fields/lambda-fields";
import { neptuneFields } from "./fields/neptune-fields";
import { rdsFields } from "./fields/rds-fields";
import { s3Fields } from "./fields/s3-fields";
import { sqsFields } from "./fields/sqs-fields";
import { verifiedPermissionsFields } from "./fields/verified-permissions-fields";

/** Every type's settings. A new type adds a file and one line here. */
const FIELDS: readonly TypeFields[] = [
  apiGatewayFields,
  lambdaFields,
  rdsFields,
  sqsFields,
  dynamoDbFields,
  s3Fields,
  cognitoFields,
  verifiedPermissionsFields,
  neptuneFields,
];

/** The default descriptors of each component type's settings, keyed by type. */
export function createFieldCatalog(): FieldCatalog {
  return new Map(FIELDS.map((fields) => [fields.type, fields]));
}
