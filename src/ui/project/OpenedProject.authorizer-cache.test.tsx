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
import { revealButton } from "./testing/canvas-panels";
import {
  renderOpenedProject,
  savedRecord,
} from "./testing/render-opened-project";

// The cache that guards a step, in its inspector and its owner's (UX design
// §7, "An authorizer's cache"), over the authorizer project: api (API
// Gateway) calls auth-fn, pool (Cognito), and handler, in workflow "W".

/** api's workflow whose authorizer is guarded by api's cache, with `settings` stored. */
function guarded(settings: object = {}): Step {
  return apiCalling(
    { ...LAMBDA_AUTHORIZER, cache: { ownerId: "api", ...settings } },
    HANDLER,
  );
}

/** Workflow "W2", whose own authorizer step api's cache guards too, off. */
const SECOND: Project["workflows"][number] = {
  id: "w2",
  name: "W2",
  root: {
    ...apiCalling({
      ...LAMBDA_AUTHORIZER,
      id: "auth2",
      cache: { ownerId: "api", ttlSeconds: 0 },
    }),
    id: "api-invoke-2",
  },
};

/** The authorizer project as the sample's id, so `savedRecord` finds it. */
function projectWith(root: Step, second = false): Project {
  const project = authorizerProject(root);
  const workflows = second ? [...project.workflows, SECOND] : project.workflows;
  return { ...project, workflows, id: sampleRecord.project.id };
}

function open(root: Step, second = false) {
  const view = renderOpenedProject({ project: projectWith(root, second) });
  const row = revealButton(/^W\b/);
  row.focus();
  fireEvent.click(row);
  return view;
}

function selectStep(name: RegExp): void {
  const outline = screen.getByRole("list", { name: "Steps" });
  fireEvent.click(within(outline).getByRole("button", { name }));
}

function cache(): HTMLElement {
  return screen.getByRole("region", { name: "Cache" });
}

/** The state line, a live region. */
function stateLine(): string {
  return within(cache()).getByTestId("cache-state").textContent;
}

function field(label: string): HTMLInputElement {
  return within(cache()).getByRole<HTMLInputElement>("textbox", {
    name: label,
  });
}

function typeAndLeave(input: HTMLInputElement, value: string): void {
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

/** The first workflow's first call, as the record has it. */
function firstCall(record: { project: Project }): Step | undefined {
  return record.project.workflows[0]?.root.calls?.[0];
}

describe("OpenedProject's authorizer cache", () => {
  beforeEach(stubDiagramBrowserApis);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // Fails if a TTL that passes isn't saved on the step's cache, the state
  // line (a live region) doesn't turn Off into Caching, or the hit ratio is
  // stored in percent rather than as a fraction.
  it("turns a cache on from its TTL, announces it, and stores the hit ratio as a fraction", async () => {
    const { projects } = open(guarded({ ttlSeconds: 0, hitRatio: 0.5 }));
    selectStep(/^1\.1 auth-fn/);
    expect(stateLine()).toMatch(/^Off:/);
    expect(cache().querySelector("[aria-live=polite]")).not.toBeNull();

    typeAndLeave(field("TTL"), "120");

    expect(stateLine()).toMatch(
      /^Caching: answers are kept for 120 s, and 50%/,
    );
    await savedRecord(projects, (r) => firstCall(r)?.cache?.ttlSeconds === 120);

    typeAndLeave(field("Expected hit ratio"), "30");

    const saved = await savedRecord(
      projects,
      (r) => firstCall(r)?.cache?.hitRatio === 0.3,
    );
    expect(firstCall(saved)?.cache).toEqual({
      ownerId: "api",
      ttlSeconds: 120,
      hitRatio: 0.3,
    });
  });

  // Fails if a TTL above the type's range, or a hit ratio of 100%, is saved,
  // or its message doesn't show beside the field.
  it("shows a message for a TTL out of range and a hit ratio of 100%, and keeps the cache as it was", () => {
    open(guarded({ ttlSeconds: 120, hitRatio: 0.5 }));
    selectStep(/^1\.1 auth-fn/);
    const before = stateLine();

    typeAndLeave(field("TTL"), "4000");
    expect(
      within(cache()).getByText("TTL must be at most 3,600."),
    ).toBeTruthy();
    typeAndLeave(field("Expected hit ratio"), "100");

    expect(
      within(cache()).getByText(
        "Under 100%: each key's first lookup misses, so no cache hits them all.",
      ),
    ).toBeTruthy();
    expect(stateLine()).toBe(before);
  });

  // Fails if Reset stores the default as a value on the cache, rather than
  // letting the cache follow the type's default again.
  it("resets a setting by dropping it from the cache", async () => {
    const { projects } = open(guarded({ ttlSeconds: 120, hitRatio: 0.5 }));
    selectStep(/^1\.1 auth-fn/);

    fireEvent.click(
      within(cache()).getByRole("button", { name: "Reset to default: TTL" }),
    );

    const saved = await savedRecord(
      projects,
      (r) => firstCall(r)?.cache?.ttlSeconds === undefined,
    );
    expect(firstCall(saved)?.cache).toEqual({ ownerId: "api", hitRatio: 0.5 });
  });

  // Fails if the section doesn't name the owner's other guarded step with its
  // state, or its link doesn't select that step.
  it("names the owner's other guarded step, and selects it from its link", () => {
    open(guarded(), true);
    selectStep(/^1\.1 auth-fn/);

    const line =
      "It caches W2's auth-fn · invoke too, which is off: each step keeps its own entries, so set each.";
    fireEvent.click(within(cache()).getByRole("button", { name: line }));

    expect(stateLine()).toMatch(/^Off:/);
    expect(
      within(cache()).getByRole("button", {
        name: /It caches W's auth-fn · invoke too, which is on, with no hit ratio/,
      }),
    ).toBeTruthy();
  });

  // Fails if the owner's inspector doesn't list each step its cache guards,
  // with its workflow and state, as a link to the step.
  it("lists the steps an owner's cache guards in the owner's inspector", () => {
    renderOpenedProject({ project: projectWith(guarded(), true) });
    fireEvent.click(revealButton(/^api\b/));

    const caches = screen.getByRole("region", { name: "Caches" });
    const links = within(caches).getAllByRole("button");
    expect(links.map((link) => link.textContent)).toEqual([
      "W · auth-fn · invoke",
      "W2 · auth-fn · invoke",
    ]);
    expect(caches.textContent).toContain(": on, with no hit ratio");
    expect(caches.textContent).toContain(": off");

    fireEvent.click(links[1] as HTMLElement);

    expect(stateLine()).toMatch(/^Off:/);
  });

  // Fails if a cache on a step that isn't an invoked authorizer step is
  // editable, offers to be removed, or is left out; or a step with no cache
  // that can't have one gets a section.
  it("shows an ordinary call's, and a Cognito authorizer's, cache read-only, and none for an uncached call", () => {
    open({
      ...apiCalling(
        { ...COGNITO_AUTHORIZER, cache: { ownerId: "api" } },
        { ...HANDLER, cache: { ownerId: "api" } },
      ),
    });
    selectStep(/^1\.2 handler/);

    expect(within(cache()).queryByRole("textbox")).toBeNull();
    expect(
      within(cache()).queryByRole("button", {
        name: /Reset|Remove|Add a cache/,
      }),
    ).toBeNull();
    expect(cache().textContent).toContain("TTL: 300 s");
    expect(within(cache()).queryByText(/Remove the cache/)).toBeNull();

    selectStep(/^1\.1 pool/);

    expect(within(cache()).queryByRole("textbox")).toBeNull();
    expect(cache().textContent).toContain("Expected hit ratio: 0 %");
  });

  // Fails if an ordinary call with no cache gets a Cache section, or a
  // Cognito authorizer with none doesn't say there's no call to skip.
  it("gives an uncached ordinary call no section, and an uncached Cognito authorizer a line", () => {
    open(apiCalling(COGNITO_AUTHORIZER, HANDLER));
    selectStep(/^1\.2 handler/);

    expect(screen.queryByRole("region", { name: "Cache" })).toBeNull();

    selectStep(/^1\.1 pool/);

    expect(stateLine()).toBe("No cache: there's no call to skip");
  });

  // Fails if a stored authorizer step with no cache isn't offered one, Add a
  // cache doesn't guard it with api's, at the default TTL and no ratio, or
  // the state line doesn't say what's missing.
  it("offers Add a cache to an authorizer with none, then says no hit ratio", async () => {
    const { projects } = open(apiCalling(LAMBDA_AUTHORIZER, HANDLER));
    selectStep(/^1\.1 auth-fn/);
    expect(stateLine()).toBe("No cache: every request calls auth-fn.");

    fireEvent.click(
      within(cache()).getByRole("button", { name: "Add a cache" }),
    );

    expect(stateLine()).toBe(
      "No hit ratio: every request still calls auth-fn, the worst case, until you set the share of lookups you expect to hit.",
    );
    expect(field("TTL").value).toBe("300");
    expect(field("Expected hit ratio").value).toBe("0");
    await savedRecord(projects, (r) => firstCall(r)?.cache !== undefined);
  });
});
