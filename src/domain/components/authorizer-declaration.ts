import type { StepAction } from "../model/project";

/**
 * What a type that can be an authorizer declares (ADR-0029 decision 1.3):
 * the action an authorizer step names on it, and how the engine runs that
 * step. `checkedByCaller` says how the step runs, not what kind of
 * authorizer the type is.
 */
export interface AuthorizerDeclaration {
  /**
   * The action an authorizer step names on this type. It needn't be one
   * of the type's `actions`: Cognito's `check-token` isn't (decision 1.4).
   */
  readonly action: StepAction;
  /** True if the calling component checks the request itself, without sending it to the authorizer. */
  readonly checkedByCaller: boolean;
}
