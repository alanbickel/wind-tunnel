import { describe, expect, it } from "vitest";
import type { StepIssue } from "../../domain/model/run-issue";
import type { Step } from "../../domain/model/project";
import { sampleRecord } from "../testing/sample-record";
import { fixOf, STEP_ISSUE_FIXES } from "./step-issue-fixes";

/** Every step issue kind, and whether UX §7's table of fixes covers it. */
const COVERED: Record<StepIssue["kind"], boolean> = {
  "unknown-component": false,
  "missing-edge": false,
  "action-not-accepted": false,
  "async-not-on-enqueue": false,
  "async-not-delivered": false,
  "invalid-request-settings": false,
  "cache-owner-without-caches": true,
  "cache-on-uncalled-step": true,
  "invalid-cache-settings": true,
  "authorizer-not-a-call": true,
  "authorizer-not-first": true,
  "not-an-authorizer": true,
  "cache-on-checked-authorizer": true,
};

const STEP: Step = {
  id: "s",
  componentId: "api",
  action: "invoke",
};

const INPUT = {
  project: sampleRecord.project,
  registry: undefined,
  step: STEP,
  name: "api",
};

const FIX_KINDS = {
  "authorizer-not-first": "make-authorizer",
  "authorizer-not-a-call": "make-ordinary",
  "not-an-authorizer": "make-ordinary",
  "cache-on-checked-authorizer": "remove-cache",
  "cache-owner-without-caches": "remove-cache",
  "cache-on-uncalled-step": "remove-cache",
  "invalid-cache-settings": "remove-cache",
} as const;

describe("the fixes table for authorizer and cache issues", () => {
  // Fails if an authorizer or cache issue kind is added to StepIssue (the
  // COVERED record stops compiling), or a kind is in the table without
  // being marked covered, or the reverse: a new kind needs a decided fix.
  it("covers exactly the kinds marked covered", () => {
    const covered = Object.entries(COVERED)
      .filter(([, isCovered]) => isCovered)
      .map(([kind]) => kind);

    expect(Object.keys(STEP_ISSUE_FIXES).toSorted()).toEqual(
      covered.toSorted(),
    );
  });

  // Fails if a kind's fix in the table changes, or a kind in it has none.
  it.each(Object.entries(FIX_KINDS))("gives %s the fix %s", (kind, fix) => {
    const said = { kind: kind as keyof typeof FIX_KINDS, sentence: "x" };

    expect(fixOf(said, INPUT)?.kind).toBe(fix);
  });

  // Fails if an issue kind outside the table gets a fix button.
  it("gives a kind outside the table no fix", () => {
    const said = { kind: "unknown-component" as const, sentence: "x" };

    expect(fixOf(said, INPUT)).toBeUndefined();
  });
});
