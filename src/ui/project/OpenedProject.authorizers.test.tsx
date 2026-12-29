// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiCalling,
  authorizerProject,
  COGNITO_AUTHORIZER,
  HANDLER,
  LAMBDA_AUTHORIZER,
} from "../../application/testing/authorizer-project";
import { sampleRecord } from "../../application/testing/sample-record";
import type { Project, Step } from "../../domain/model/project";
import { stubDiagramBrowserApis } from "../diagram/testing/stub-diagram-browser-apis";
import { pressUndo, revealButton } from "./testing/canvas-panels";
import {
  inspector,
  outlineStatus,
  renderOpenedProject,
  savedRecord,
} from "./testing/render-opened-project";

// An authorizer step in the outline and the inspector (UX design §7), over
// the authorizer project: api (API Gateway) calls auth-fn (Lambda), pool
// (Cognito), and handler (Lambda), in workflow "W". A new authorizer comes
// with api's cache, at its default TTL and no hit ratio.

/** The authorizer project as the sample's id, so `savedRecord` finds it. */
function projectWith(root: Step): Project {
  return { ...authorizerProject(root), id: sampleRecord.project.id };
}

/** An ordinary call to auth-fn, which could be made the authorizer. */
const PLAIN_AUTH_FN: Step = {
  id: "plain-auth-fn",
  componentId: "auth-fn",
  action: "invoke",
};

/** The authorizer step as api's cache guards it, with no settings. */
const GUARDED: Step = { ...LAMBDA_AUTHORIZER, cache: { ownerId: "api" } };

function renderWith(root: Step) {
  const view = renderOpenedProject({ project: projectWith(root) });
  const row = revealButton(/^W\b/);
  row.focus();
  fireEvent.click(row);
  return view;
}

/** Each step button's visible text, in order. */
function outlineText(): string[] {
  const outline = screen.getByRole("list", { name: "Steps" });
  return within(outline)
    .getAllByRole("button")
    .map((button) => button.textContent)
    .filter((text) => /^[0-9]/.test(text));
}

function selectStep(name: RegExp): void {
  const outline = screen.getByRole("list", { name: "Steps" });
  fireEvent.click(within(outline).getByRole("button", { name }));
}

/** The inspector's polite region, where its edits are announced. */
function detailsStatus(): HTMLElement {
  return within(inspector()).getByRole("status");
}

/** The inspector's Role section. */
function role(): HTMLElement {
  return screen.getByRole("region", { name: "Role" });
}

function press(name: string): void {
  const button = screen.getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
}

describe("OpenedProject's authorizer steps", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if Add an authorizer isn't offered above the first call, doesn't
  // put the new step first with its tags ("No hit ratio" among them), saves
  // it without the caller's cache, leaves it unselected or unannounced, or
  // Undo takes more or less than the one step away.
  it("adds an authorizer first, selects it, announces it, and undoes in one step", async () => {
    const { projects } = renderWith(apiCalling(HANDLER));

    press("Add an authorizer to api…, step 1");
    fireEvent.change(screen.getByRole("combobox", { name: "Component" }), {
      target: { value: "auth-fn" },
    });

    expect(outlineText()).toEqual([
      "1 api · invoke",
      "1.1 auth-fn · invoke · Authorizer · No hit ratio",
      "1.2 handler · invoke",
      "1.2.1 table · read",
    ]);
    const added = screen.getByRole("button", {
      name: "1.1 auth-fn, invoke, api's authorizer, no hit ratio",
    });
    expect(added.getAttribute("aria-current")).toBe("true");
    expect(outlineStatus().textContent).toBe(
      "Added auth-fn as api's authorizer, first, with its cache, which needs a hit ratio before it saves a call.",
    );
    const saved = await savedRecord(
      projects,
      (r) => r.project.workflows[0]?.root.calls?.[0]?.role === "authorizer",
    );
    expect(saved.project.workflows[0]?.root.calls?.[0]).toMatchObject({
      componentId: "auth-fn",
      action: "invoke",
      cache: { ownerId: "api" },
    });

    pressUndo();

    expect(outlineText()).toEqual([
      "1 api · invoke",
      "1.1 handler · invoke",
      "1.1.1 table · read",
    ]);
  });

  // Fails if Make it the authorizer doesn't move the call first with its
  // tags, takes the focus away, isn't announced, or Undo doesn't put the
  // call back in one step.
  it("makes a later call the authorizer, moving it first", async () => {
    const { projects } = renderWith(apiCalling(HANDLER, PLAIN_AUTH_FN));
    selectStep(/^1\.2 auth-fn/);

    expect(role().textContent).toContain("An ordinary call.");
    press("Make it the authorizer");

    expect(outlineText()).toEqual([
      "1 api · invoke",
      "1.1 auth-fn · invoke · Authorizer · No hit ratio",
      "1.2 handler · invoke",
      "1.2.1 table · read",
    ]);
    expect(detailsStatus().textContent).toBe(
      "auth-fn is api's authorizer now, and its first call.",
    );
    await savedRecord(
      projects,
      (r) => r.project.workflows[0]?.root.calls?.[0]?.role === "authorizer",
    );
    expect(role().textContent).toContain("Authorizer: api's first call.");

    pressUndo();

    expect(outlineText()).toEqual([
      "1 api · invoke",
      "1.1 handler · invoke",
      "1.1.1 table · read",
      "1.2 auth-fn · invoke",
    ]);
  });

  // Fails if Make it an ordinary call leaves the tag or the cache, or says
  // nothing of the cache going, or Undo takes more than the one step.
  it("makes an authorizer an ordinary call, which clears the tag and the cache", async () => {
    const { projects } = renderWith(apiCalling(GUARDED, HANDLER));
    selectStep(/^1\.1 auth-fn/);

    press("Make it an ordinary call");

    expect(outlineText()[1]).toBe("1.1 auth-fn · invoke");
    expect(detailsStatus().textContent).toBe(
      "auth-fn is an ordinary call now. Its cache went.",
    );
    const saved = await savedRecord(
      projects,
      (r) => r.project.workflows[0]?.root.calls?.[0]?.role === undefined,
    );
    expect(saved.project.workflows[0]?.root.calls?.[0]?.cache).toBeUndefined();

    pressUndo();

    expect(outlineText()[1]).toBe(
      "1.1 auth-fn · invoke · Authorizer · No hit ratio",
    );
  });

  // Fails if a Cognito authorizer isn't read as checked by its caller (in
  // its tag and its name), or is offered Make it an ordinary call, Make it
  // the authorizer, or an Add an authorizer beside it.
  it("reads a Cognito authorizer as checked by its caller, with neither button", () => {
    renderWith(apiCalling(COGNITO_AUTHORIZER, HANDLER));

    expect(outlineText()[1]).toBe(
      "1.1 pool · check-token · Authorizer, checked by api",
    );
    selectStep(/^1\.1 pool, check-token, api's authorizer, checked by api$/);

    expect(role().textContent).toContain("the check adds no load");
    expect(within(role()).queryAllByRole("button")).toEqual([]);
    expect(
      screen.queryByRole("button", { name: /^Add an authorizer/ }),
    ).toBeNull();
  });

  // Fails if changing an authorizer's component doesn't say it's no longer
  // the authorizer and that its cache went.
  it("announces that a changed authorizer lost its role and its cache", () => {
    renderWith(apiCalling(GUARDED, HANDLER));
    selectStep(/^1\.1 auth-fn/);

    fireEvent.change(screen.getByRole("combobox", { name: "Component" }), {
      target: { value: "handler" },
    });

    expect(outlineStatus().textContent).toBe(
      "Changed auth-fn · invoke to handler · invoke. It's no longer api's authorizer, and its cache went.",
    );
  });
});
