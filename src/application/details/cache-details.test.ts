import { describe, expect, it } from "vitest";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  COGNITO_AUTHORIZER,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../domain/components/testing/authorizer-project";
import type { Step, StepCache } from "../../domain/model/project";
import { cacheSection, guardedSteps, storedCacheValue } from "./cache-details";
import { checkNumberDraft, settingRule } from "./number-draft";

const registry = authorizerRegistry();

/** The section of api's first call, with `call` there and `rest` after it. */
function sectionOf(call: Step, ...rest: Step[]) {
  const project = authorizerProject(apiCalling(call, ...rest));
  const root = project.workflows[0]?.root;
  if (root === undefined) throw new Error("no workflow");
  return cacheSection({ project, registry, step: call, caller: root });
}

/** An authorizer step guarded by api's cache with `settings`. */
function guarded(settings: Omit<StepCache, "ownerId"> = {}): Step {
  return { ...LAMBDA_AUTHORIZER, cache: { ownerId: "api", ...settings } };
}

/** The state line of the authorizer guarded with `settings`. */
function lineOf(settings: Omit<StepCache, "ownerId">): string | undefined {
  return sectionOf(guarded(settings))?.stateLine;
}

describe("cacheSection", () => {
  // Fails if a state line's words differ from UX §7's, or a state picks
  // another's line.
  it("says what a run will do in each state", () => {
    expect(lineOf({ ttlSeconds: 0 })).toBe(
      "Off: a TTL of 0 turns the cache off, as in AWS. Every request calls auth-fn.",
    );
    expect(lineOf({})).toBe(
      "No hit ratio: every request still calls auth-fn, the worst case, until you set the share of lookups you expect to hit.",
    );
    expect(lineOf({ ttlSeconds: 120, hitRatio: 0.9 })).toBe(
      "Caching: answers are kept for 120 s, and 90% of lookups are expected to hit, so those skip auth-fn. The rest still call it.",
    );
  });

  // Fails if the hit ratio shows as a fraction, or a fraction like 0.29
  // shows its floating-point tail, or the TTL's range isn't the owner type's.
  it("shows the hit ratio in percent and the TTL in the owner type's range", () => {
    const editors = (
      sectionOf(guarded({ hitRatio: 0.29 }))?.settings ?? []
    ).map((setting) => setting.editor);

    expect(editors.map((editor) => editor?.value)).toEqual([300, 29]);
    expect(editors.map((editor) => editor?.defaultValue)).toEqual([300, 0]);
    expect(editors[0]?.field).toMatchObject({
      kind: "number",
      range: { min: 0, max: 3600 },
    });
  });

  // Fails if a typed percent isn't stored as a fraction, or a TTL is changed.
  it("stores a typed percent as a fraction", () => {
    expect(storedCacheValue("hitRatio", 30)).toBe(0.3);
    expect(storedCacheValue("hitRatio", 12.5)).toBe(0.125);
    expect(storedCacheValue("ttlSeconds", 120)).toBe(120);
  });

  // Fails if the hit ratio's field takes 100%, or its message doesn't say why.
  it("refuses a hit ratio of 100% with a reason, and takes 99.9%", () => {
    const ratio = sectionOf(guarded())?.settings[1]?.editor?.field;
    if (ratio?.kind !== "number") throw new Error("no hit ratio field");

    expect(checkNumberDraft("100", settingRule(ratio))).toEqual({
      status: "fails",
      message:
        "Under 100%: each key's first lookup misses, so no cache hits them all.",
    });
    expect(checkNumberDraft("99.9", settingRule(ratio)).status).toBe("passes");
    expect(checkNumberDraft("-1", settingRule(ratio)).status).toBe("fails");
  });

  // Fails if a cache that isn't an invoked authorizer step's is editable.
  it("shows any other step's cache read-only", () => {
    const cache = { ownerId: "api" };
    const ordinary = sectionOf({ ...HANDLER, cache });
    const cognito = sectionOf({ ...COGNITO_AUTHORIZER, cache });

    expect(ordinary?.editable).toBe(false);
    expect(ordinary?.settings.map((s) => s.editor)).toEqual([
      undefined,
      undefined,
    ]);
    expect(cognito?.editable).toBe(false);
    expect(cognito?.offer).toBeUndefined();
    expect(sectionOf(guarded())?.editable).toBe(true);
  });

  // Fails if an uncached authorizer step doesn't offer Add a cache (once, to
  // the caller), a Cognito one doesn't say there's nothing to skip, or an
  // ordinary call with no cache gets a section.
  it("offers a cache to an invoked authorizer, and none to the rest", () => {
    expect(sectionOf(LAMBDA_AUTHORIZER)?.offer).toMatchObject({
      label: "Add a cache",
      ownerId: "api",
    });
    expect(sectionOf(COGNITO_AUTHORIZER)).toMatchObject({
      stateLine: "No cache: there's no call to skip",
      offer: undefined,
      settings: [],
    });
    expect(sectionOf(HANDLER)).toBeUndefined();
  });

  // Fails if a sibling isn't named with its workflow and state, or the step
  // itself is listed among its own siblings.
  it("names the owner's other guarded steps", () => {
    const other: Step = { ...guarded({ ttlSeconds: 0 }), id: "other" };
    const section = sectionOf(guarded(), other);

    expect(section?.siblings).toEqual([
      {
        workflowId: "w",
        stepId: "other",
        sentence:
          "It caches W's auth-fn · invoke too, which is off: each step keeps its own entries, so set each.",
      },
    ]);
  });
});

describe("guardedSteps", () => {
  // Fails if a step the owner's cache guards is missed, one it doesn't is
  // listed, or the state word is wrong.
  it("lists the steps whose cache the owner holds, with their states", () => {
    const project = authorizerProject(
      apiCalling(guarded({ ttlSeconds: 0 }), {
        ...HANDLER,
        cache: { ownerId: "pool" },
      }),
    );

    expect(
      guardedSteps({
        project,
        ownerId: "api",
        type: registry.get("api-gateway"),
      }),
    ).toEqual([
      {
        workflowId: "w",
        stepId: "auth-fn-invoke",
        workflowName: "W",
        label: "auth-fn · invoke",
        state: "off",
        stateWord: "off",
      },
    ]);
    expect(
      guardedSteps({ project, ownerId: "pool", type: registry.get("cognito") }),
    ).toEqual([]);
  });
});
