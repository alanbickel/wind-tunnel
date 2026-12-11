import type { MakeAccountGroupInput } from "../edits/account-group-edits";
import type { IdGenerator } from "../ports/id-generator";

export interface NewAccountGroupDependencies {
  /** The new account group's id. */
  readonly ids: IdGenerator;
}

/** The component a new account group starts with. */
export interface NewAccountGroupInput {
  readonly componentId: string;
}

/**
 * What `makeAccountGroup` needs to make an account group of a component: a
 * new id. The command names the group, with the first free "Account N" in
 * the record it's applied to.
 */
export class NewAccountGroup {
  private readonly deps: NewAccountGroupDependencies;

  constructor(deps: NewAccountGroupDependencies) {
    this.deps = deps;
  }

  execute({ componentId }: NewAccountGroupInput): MakeAccountGroupInput {
    return { groupId: this.deps.ids.newId(), componentId };
  }
}
