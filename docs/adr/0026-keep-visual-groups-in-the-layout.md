# ADR-0026: Keep visual groups in the layout, and groups that change a run in the model

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

A larger architecture reads better in parts, so M8 adds groups to the canvas ([#344](https://github.com/alanbickel/wind-tunnel/issues/344)): a labeled boundary around some boxes. There are two kinds of group, and they matter in different ways:

- **A visual group**, such as "auth" or "orders service", is only a picture. It changes nothing in a run. [#345](https://github.com/alanbickel/wind-tunnel/issues/345) builds it.
- **A group that means something in AWS** changes a run. The Roadmap's item 15 needs an **account and Region** group, the scope of limits shared by every component of one type in it: Lambda's concurrency, API Gateway's request rate, Cognito's `UserAuthentication` quota. "Later in M8" has VPC and Availability Zone groups, which would change behavior too (Lambda's VPC networking, zone outages).

A saved project has two homes for data ([ADR-0008](0008-ports-exchange-project-records.md)). The domain `Project` is the simulation model, which the engine reads; editing it makes a run out of date ([ADR-0018](0018-tie-a-run-to-the-model-it-ran.md)). The record's `layout` holds facts the engine never reads, such as where each box sits, and editing it never makes a run out of date. [ADR-0004](0004-persist-projects-in-indexeddb.md) keeps canvas data out of the domain.

A group also needs a way to say which boxes are in it. That could be geometry (a box is in a group if it sits inside the boundary) or a list (the group names its components). The engine can read only a list, and a list works the same from the keyboard as from the mouse.

## Decision

1. **A group lists its components, and its boundary is drawn to fit them.** A box is in a group because the group lists it, not because of where it sits. The canvas draws the boundary around the listed boxes, with a margin and a band for the name, and nobody sizes it by hand. Dragging a box away stretches the boundary to follow, and only a command adds a box to a group or removes it. A group has at least one component; one that would be left with none is removed in the same command.
2. **Each kind of group lives where what it changes lives.**
   - **Visual groups are in the layout:** `ProjectRecord.layout.groups`, each with an id, a name, and the ids of its components. Its commands sit beside the layout commands, and like them never make a run out of date. In the saved document, `layout.groups` is optional, so a document saved before groups loads without it, with no new schema version and no migration.
   - **Groups that change a run are in the domain `Project`,** under its architecture, where the engine reads them and a change to them makes a run out of date. Their commands sit beside the architecture's, and the architecture's checks cover them ([ADR-0019](0019-edit-projects-with-commands-and-save-each-change.md) decision 2).
3. **The canvas draws every kind from one type.** The diagram is given groups in its own terms: an id, a label, a kind, and the ids of the boxes in it. It doesn't know where each kind is stored. The kind decides only how the boundary looks. Selecting a group, its inspector's list of members, and its keyboard and screen-reader behavior are the same for every kind.
4. **The kinds are independent layers.** A box is in at most one group of each kind: one visual group, one account and Region group, and later one VPC and one Availability Zone. Visual groups don't nest. A box can be in a visual group and an account group at once, and their boundaries may cross, since a visual group such as "auth" can span accounts.

## Consequences

- Visual groups need no domain change and no engine change, and they can't make a run out of date, because they're not in what ADR-0018 compares.
- Item 15 adds account and Region groups without reworking visual groups: a new field under `Project.architecture`, commands that check a component is in at most one account group, the engine reading it, and a new kind for the diagram's existing group type. The selection, the inspector, and the drawing are already there.
- A group has two possible homes, so code that finds a group by id looks in both once account groups exist. Group ids are unique across both homes so that one selection kind covers them.
- Fitted boundaries can't be moved independently of their boxes, and they can't hold an empty group as a placeholder. A box that isn't in a group can still sit inside its boundary, if the user puts it there; the boundary doesn't push it out. Where it's drawn is then only a picture: its accessible name and the Components tab show which group it is in, if any.
- The layout is no longer opaque to the application layer, as [ADR-0008](0008-ports-exchange-project-records.md)'s Consequences had it: the group commands, and removing a component, read `layout.groups` and edit it, and keep its component ids in step with the architecture's. It still never reaches the domain or the engine. ADR-0008's addendum of 2026-11-30 records this.
- Without nesting, a visual group can't hold another. If that's wanted later, it can be added as a parent id on a visual group without changing where groups live.
- An older build can't read a document with `layout.groups`, since the document's layout is a strict object. There are no outside users, and M8 allows projects saved before a change to break (Roadmap, decided 2026-11-18).

