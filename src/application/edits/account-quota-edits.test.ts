import { describe, expect, it } from "vitest";
import {
  accountGroup,
  accountsProject,
  accountsRegistry,
} from "../../domain/components/testing/accounts-project";
import type { AccountGroup } from "../../domain/model/project";
import type { ProjectRecord } from "../ports/project-record";
import { NO_LAYOUT } from "../testing/no-layout";
import {
  setAccountQuota,
  type SetAccountQuotaInput,
} from "./account-quota-edits";

// The project has worker pools "a" and "b", whose type declares account
// limits (`accountWorkers` 100 and `accountRatePerSec` 50 by default), and
// queue "q", whose type declares none.

const registry = accountsRegistry();
const POOL = "test-worker-pool";

function recordWith(group: AccountGroup): ProjectRecord {
  return {
    project: accountsProject([group]),
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    layout: NO_LAYOUT,
  };
}

/** Sets a worker pool quota in group "g", unless the change says otherwise. */
const set = (
  record: ProjectRecord,
  change: Partial<SetAccountQuotaInput>,
): ProjectRecord =>
  setAccountQuota(record, {
    groupId: "g",
    type: POOL,
    key: "accountWorkers",
    value: 7,
    registry,
    ...change,
  });

const quotasOf = (record: ProjectRecord) =>
  record.project.architecture.accountGroups[0]?.quotas;

describe("setAccountQuota", () => {
  // Fails if the quota isn't stored under its type, or another of the
  // type's quotas is lost when one is set.
  it("stores a quota that differs from the default, under its type", () => {
    const record = recordWith(accountGroup("g", ["a", "q"]));

    const once = set(record, {});
    const twice = set(once, { key: "accountRatePerSec", value: 80 });

    expect(quotasOf(once)).toEqual({ [POOL]: { accountWorkers: 7 } });
    expect(quotasOf(twice)).toEqual({
      [POOL]: { accountWorkers: 7, accountRatePerSec: 80 },
    });
  });

  // Fails if a default is stored, so the group would stop following the
  // type's default, or a type with no quotas left keeps an empty entry.
  it("removes a quota set back to its default, and the type's entry with its last", () => {
    const record = recordWith({
      ...accountGroup("g", ["a"]),
      quotas: { [POOL]: { accountWorkers: 7, accountRatePerSec: 80 } },
    });

    const one = set(record, { value: 100 });
    const none = set(one, { key: "accountRatePerSec", value: 50 });

    expect(quotasOf(one)).toEqual({ [POOL]: { accountRatePerSec: 80 } });
    expect(quotasOf(none)).toEqual({});
  });

  // Fails if setAccountQuota stores what the architecture checks would
  // refuse to save, or returns a new record for a change of nothing.
  it.each<[string, Partial<SetAccountQuotaInput>]>([
    ["a value the schema refuses", { value: -1 }],
    ["a key the type's quotas don't have", { key: "colour" }],
    ["a type that declares no account limits", { type: "test-message-queue" }],
    ["an unknown type", { type: "nope" }],
    ["a group that isn't there", { groupId: "x" }],
    ["the default, which is already followed", { value: 100 }],
  ])("leaves the record as it was for %s", (_name, change) => {
    const record = recordWith(accountGroup("g", ["a", "q"]));
    expect(set(record, change)).toBe(record);
  });

  // Fails if a group can hold quotas for a type it has no component of,
  // which would outlast every member of the type.
  it("leaves the record as it was for a type the group has no component of", () => {
    const record = recordWith(accountGroup("g", ["q"]));
    expect(set(record, {})).toBe(record);
  });
});
