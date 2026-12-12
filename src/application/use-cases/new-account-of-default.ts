import type { MakeAccountOfDefaultInput } from "../edits/account-group-edits";
import type { NewAccountGroupDependencies } from "./new-account-group";

/**
 * What `makeAccountOfDefault` needs to make an account of the default
 * account's components: a new id, from the same generator as
 * `NewAccountGroup`'s. The command names the group.
 */
export class NewAccountOfDefault {
  private readonly deps: NewAccountGroupDependencies;

  constructor(deps: NewAccountGroupDependencies) {
    this.deps = deps;
  }

  execute(): MakeAccountOfDefaultInput {
    return { groupId: this.deps.ids.newId() };
  }
}
