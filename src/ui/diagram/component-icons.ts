import APIGateway from "react-aws-icons/dist/aws/logo/APIGateway";
import Cognito from "react-aws-icons/dist/aws/logo/Cognito";
import DynamoDB from "react-aws-icons/dist/aws/logo/DynamoDB";
import IAM from "react-aws-icons/dist/aws/logo/IAM";
import Lambda from "react-aws-icons/dist/aws/logo/Lambda";
import RDS from "react-aws-icons/dist/aws/logo/RDS";
import S3 from "react-aws-icons/dist/aws/logo/S3";
import SQS from "react-aws-icons/dist/aws/logo/SQS";
import { iconOf, type Icon } from "./icon-of";

/**
 * The icon for each component type, from react-aws-icons, keyed by type. A
 * new type adds its entry here; the completeness test fails without one.
 */
export const COMPONENT_ICONS: Readonly<Record<string, Icon>> = {
  "api-gateway": iconOf(APIGateway),
  cognito: iconOf(Cognito),
  dynamodb: iconOf(DynamoDB),
  lambda: iconOf(Lambda),
  // react-aws-icons has no Neptune logo; RDS is the closest (a database).
  neptune: iconOf(RDS),
  rds: iconOf(RDS),
  s3: iconOf(S3),
  sqs: iconOf(SQS),
  // react-aws-icons has no Verified Permissions logo; IAM is the closest
  // (policies and permissions).
  "verified-permissions": iconOf(IAM),
};
