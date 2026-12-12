import { createAwsComponentRegistry } from "../../domain/components/aws";
import { CheckAccounts } from "../use-cases/check-accounts";

/**
 * `CheckAccounts` over the AWS registry, as the browser wires it, for tests
 * in layers that can't build a registry.
 */
export function awsCheckAccounts(): CheckAccounts {
  return new CheckAccounts({ registry: createAwsComponentRegistry() });
}
