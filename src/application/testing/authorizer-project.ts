// The domain's authorizer fixtures, for the UI's tests, which may import only
// types from `domain/` (ADR-0002) and take their values from here.
export {
  apiCalling,
  authorizerProject,
  COGNITO_AUTHORIZER,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../domain/components/testing/authorizer-project";
