import type { MakeGroupInput } from "../edits/group-edits";
import type { IdGenerator } from "../ports/id-generator";

export interface NewGroupDependencies {
  /** The new group's id. */
  readonly ids: IdGenerator;
}

/** The component a new group starts with. */
export interface NewGroupInput {
  readonly componentId: string;
}

/**
 * What `makeGroup` needs to make a visual group of a component: a new id.
 * The command names the group, with the first free "Group N" in the
 * record it's applied to.
 */
export class NewGroup {
  private readonly deps: NewGroupDependencies;

  constructor(deps: NewGroupDependencies) {
    this.deps = deps;
  }

  execute({ componentId }: NewGroupInput): MakeGroupInput {
    return { groupId: this.deps.ids.newId(), componentId };
  }
}
