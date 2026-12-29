import { describe, expect, it } from "vitest";
import {
  apiCalling,
  authorizerProject,
  authorizerRegistry,
  COGNITO_AUTHORIZER,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../domain/components/testing/authorizer-project";
import type { Step } from "../../domain/model/project";
import {
  addAuthorizerText,
  cacheWord,
  type AuthorizerWords,
} from "./authorizer-words";
import type { OutlineStep, StepDetails } from "./details";
import { stepDetails } from "./step-details";
import { outlineSteps, workflowDetails } from "./workflow-details";

const registry = authorizerRegistry();

/** The workflow "w" of the authorizer project with `root`, outlined and with the step's details. */
function detailsOf(root: Step) {
  const project = authorizerProject(root);
  const workflow = project.workflows[0];
  if (workflow === undefined) throw new Error("no workflow");
  const details = workflowDetails({
    project,
    workflow,
    onSteps: new Map(),
    registry,
  });
  const outline = (id: string): OutlineStep => {
    const found = outlineSteps(details.outline).find((s) => s.stepId === id);
    if (found === undefined) throw new Error(`no step ${id}`);
    return found;
  };
  const step = (id: string): StepDetails => {
    const found = stepDetails({
      project,
      workflow,
      details,
      stepId: id,
      settings: [],
      registry,
    });
    if (found === undefined) throw new Error(`no step ${id}`);
    return found;
  };
  return { outline, step };
}

/** A Lambda authorizer step guarded by the API's cache, with these settings. */
function guarded(settings: { ttlSeconds?: number; hitRatio?: number }): Step {
  return { ...LAMBDA_AUTHORIZER, cache: { ownerId: "api", ...settings } };
}

function wordsOf({ tags, spokenName }: OutlineStep): AuthorizerWords {
  return { tags, spokenName };
}

describe("cacheWord", () => {
  // Fails if a TTL of 0 says anything but off, or a cache with no hit ratio
  // reads as saving calls, or a working cache doesn't give its TTL.
  it("says off, no hit ratio, or the TTL", () => {
    expect(cacheWord({ ttlSeconds: 0, hitRatio: 0.9 })).toBe("Cache off");
    expect(cacheWord({ ttlSeconds: 300, hitRatio: 0 })).toBe("No hit ratio");
    expect(cacheWord({ ttlSeconds: 120, hitRatio: 0.9 })).toBe("Cache 120 s");
  });
});

describe("an authorizer step's outline words", () => {
  // Fails if an authorizer lacks its tag, or its cache's word is wrong for
  // off, a TTL with no hit ratio (the TTL defaults from the API's type), or a
  // working cache; or the name a screen reader hears differs from UX §10's.
  it("tags an invoked authorizer with its cache's word, and names it for a screen reader", () => {
    const off = detailsOf(apiCalling(guarded({ ttlSeconds: 0 }), HANDLER));
    const unset = detailsOf(apiCalling(guarded({}), HANDLER));
    const caching = detailsOf(
      apiCalling(guarded({ ttlSeconds: 120, hitRatio: 0.5 }), HANDLER),
    );

    const id = LAMBDA_AUTHORIZER.id;
    expect(wordsOf(off.outline(id))).toEqual({
      tags: ["Authorizer", "Cache off"],
      spokenName: "auth-fn, invoke, api's authorizer, cache off",
    });
    expect(wordsOf(unset.outline(id))).toEqual({
      tags: ["Authorizer", "No hit ratio"],
      spokenName: "auth-fn, invoke, api's authorizer, no hit ratio",
    });
    expect(caching.outline(id).tags).toEqual(["Authorizer", "Cache 120 s"]);
  });

  // Fails if a Cognito authorizer is tagged with a cache, or isn't said to
  // be checked by its caller.
  it("says a Cognito authorizer is checked by its caller, with no cache", () => {
    const { outline } = detailsOf(apiCalling(COGNITO_AUTHORIZER, HANDLER));

    expect(wordsOf(outline(COGNITO_AUTHORIZER.id))).toEqual({
      tags: ["Authorizer, checked by api"],
      spokenName: "pool, check-token, api's authorizer, checked by api",
    });
  });

  // Fails if an ordinary step gets tags or a spoken name that hides its label.
  it("leaves an ordinary step as it was", () => {
    const { outline } = detailsOf(apiCalling(HANDLER));

    expect(wordsOf(outline(HANDLER.id))).toEqual({
      tags: [],
      spokenName: undefined,
    });
  });
});

describe("the offer to add an authorizer", () => {
  // Fails if the offer isn't on a step with an edge to a component that can
  // authorize, is on one with none (the handler only reaches a table), or is
  // still there once the step has an authorizer step.
  it("is on a step with a component to offer and no authorizer yet", () => {
    const open = detailsOf(apiCalling(HANDLER));
    const taken = detailsOf(apiCalling(LAMBDA_AUTHORIZER, HANDLER));

    expect(open.outline("api-invoke").addAuthorizerLabel).toBe(
      "Add an authorizer to api…",
    );
    expect(open.outline(HANDLER.id).addAuthorizerLabel).toBeUndefined();
    expect(taken.outline("api-invoke").addAuthorizerLabel).toBeUndefined();
  });

  // Fails if the words say a cache comes with a Cognito authorizer, or leave
  // it out for one that does.
  it("is announced with the cache that comes with it, if one does", () => {
    const cached = addAuthorizerText({
      callerName: "api",
      authorizerName: "auth-fn",
      cached: true,
    });
    const checked = addAuthorizerText({
      callerName: "api",
      authorizerName: "pool",
      cached: false,
    });

    expect(cached).toEqual({
      undoName: "Add auth-fn as api's authorizer",
      announcement:
        "Added auth-fn as api's authorizer, first, with its cache, which needs a hit ratio before it saves a call.",
    });
    expect(checked.announcement).toBe("Added pool as api's authorizer, first.");
  });
});

describe("a step's Role section", () => {
  // Fails if an ordinary call to a Lambda function isn't offered Make it the
  // authorizer, or a call to a type that can't authorize, or one the caller
  // checks itself (Cognito), is.
  it("offers Make it the authorizer only on a call to an invoked authorizer type", () => {
    const { step } = detailsOf(
      apiCalling(HANDLER, {
        id: "plain-pool",
        componentId: "pool",
        action: "check-token",
      }),
    );

    expect(step(HANDLER.id).role?.action).toMatchObject({
      kind: "make-authorizer",
      label: "Make it the authorizer",
      undoName: "Make handler api's authorizer",
      announcement: "handler is api's authorizer now, and its first call.",
    });
    expect(step("plain-pool").role).toBeUndefined();
    expect(step("table-read").role).toBeUndefined();
  });

  // Fails if a call is offered the role while its caller already has an
  // authorizer step.
  it("offers nothing to a call whose caller has an authorizer", () => {
    const { step } = detailsOf(apiCalling(LAMBDA_AUTHORIZER, HANDLER));

    expect(step(HANDLER.id).role).toBeUndefined();
  });

  // Fails if an async root, whose caller (the enqueue step) doesn't list it in
  // its calls, is offered Make it the authorizer: pressing it changes nothing.
  it("offers an async root no Role section", () => {
    const consumer: Step = {
      id: "consumer",
      componentId: "auth-fn",
      action: "invoke",
    };
    const queue: Step = {
      id: "queue-enqueue",
      componentId: "queue",
      action: "enqueue",
      async: consumer,
    };
    const { step } = detailsOf(apiCalling(queue));

    expect(step("consumer").role).toBeUndefined();
  });

  // Fails if a first authorizer isn't said to be the caller's first call, or
  // its action isn't Make it an ordinary call, with the cache named in Undo's
  // announcement only when it had one.
  it("offers Make it an ordinary call on an authorizer, saying its cache went", () => {
    const { step } = detailsOf(apiCalling(guarded({}), HANDLER));

    const { role } = step(LAMBDA_AUTHORIZER.id);

    expect(role?.sentence).toBe(
      "Authorizer: api's first call. api goes on only if auth-fn allows the request.",
    );
    expect(role?.action).toMatchObject({
      kind: "make-ordinary",
      undoName: "Make auth-fn an ordinary call",
      announcement: "auth-fn is an ordinary call now. Its cache went.",
    });
  });

  // Fails if an authorizer that isn't first doesn't say what runs before it.
  it("says an authorizer that isn't first is not the caller's first call", () => {
    const { step } = detailsOf(apiCalling(HANDLER, LAMBDA_AUTHORIZER));

    expect(step(LAMBDA_AUTHORIZER.id).role?.sentence).toBe(
      "Authorizer, but not api's first call. As placed, api calls handler before auth-fn has allowed the request.",
    );
  });

  // Fails if a Cognito authorizer is offered either button, or its sentence
  // doesn't say it adds no load.
  it("offers a Cognito authorizer neither button", () => {
    const { step } = detailsOf(apiCalling(COGNITO_AUTHORIZER, HANDLER));

    const { role } = step(COGNITO_AUTHORIZER.id);

    expect(role?.action).toBeUndefined();
    expect(role?.sentence).toContain("the check adds no load, and never fails");
  });
});
