import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../domain/components/aws";
import type { Project } from "../../domain/model/project";
import { sampleRecord } from "../testing/sample-record";
import {
  accountIssueChanges,
  accountIssueViews,
  type AccountIssueView,
} from "./account-issue-views";

const registry = createAwsComponentRegistry();

/** The sample with `fn` (Lambda) reserving `reserved`, in prod (of API and Function) or the default account. */
function reserving(reserved: number | undefined, inProd: boolean): Project {
  const { project } = sampleRecord;
  const { architecture } = project;
  const components = architecture.components.map((c) =>
    c.id === "fn"
      ? {
          ...c,
          config:
            reserved === undefined
              ? c.config
              : { ...c.config, reservedConcurrency: reserved },
        }
      : c,
  );
  const accountGroups = inProd
    ? [{ id: "acct-1", name: "prod", componentIds: ["api", "fn"], quotas: {} }]
    : [];
  return {
    ...project,
    architecture: { ...architecture, components, accountGroups },
  };
}

function viewsOf(project: Project): AccountIssueView[] {
  return accountIssueViews({ project, registry });
}

describe("accountIssueViews", () => {
  // Fails if a fitting reservation is an issue, or an over-reserving one
  // isn't worded with the account's name in its own part, to link.
  it("has one view for an over-reserving account, naming the account apart from the sentence", () => {
    expect(viewsOf(reserving(900, true))).toEqual([]);

    const [view] = viewsOf(reserving(950, true));

    expect(view?.sentence).toEqual({
      lead: "In ",
      accountName: "prod",
      tail: ", the Lambda functions reserve 950 in all, but at most 900 can be reserved: AWS keeps 100 unreserved.",
    });
    expect(view?.reasonText).toBe("prod's functions reserve too much");
    expect(view?.selection).toEqual({ kind: "group", groupId: "acct-1" });
  });

  // Fails if the default account's issue selects a group that doesn't
  // exist, or isn't worded as "the default account".
  it("selects the default account for its issue", () => {
    const [view] = viewsOf(reserving(950, false));

    expect(view?.accountName).toBe("the default account");
    expect(view?.selection).toEqual({ kind: "default-account" });
    expect(view?.reasonText).toBe(
      "the default account's functions reserve too much",
    );
  });
});

describe("accountIssueChanges", () => {
  const none = viewsOf(reserving(undefined, true));
  const over = viewsOf(reserving(950, true));

  // Fails if starting an issue isn't announced with what stops, or ending
  // one isn't announced as fitting again.
  it("announces an issue that starts, and one that ends", () => {
    expect(accountIssueChanges(none, over)).toEqual([
      "prod's functions now reserve too much: runs are stopped until it's fixed.",
    ]);
    expect(accountIssueChanges(over, none)).toEqual([
      "prod's reservations fit again.",
    ]);
  });

  // Fails if an issue that goes on (a different amount over) is announced
  // again, or there's an announcement for nothing.
  it("says nothing for an issue that goes on, or no issue", () => {
    expect(accountIssueChanges(over, viewsOf(reserving(960, true)))).toEqual(
      [],
    );
    expect(accountIssueChanges(none, none)).toEqual([]);
  });
});
