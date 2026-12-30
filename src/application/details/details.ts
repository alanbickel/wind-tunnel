import type { EdgeSettings } from "../../domain/model/edge-settings";
import type { StepAction } from "../../domain/model/project";
import type { AccountIssueView } from "../run-checks/account-issue-views";
import type {
  NumberFieldDescriptor,
  SettingFieldDescriptor,
} from "./field-descriptor";
import type { ProfileLine } from "./profile-line";

/**
 * What the Details tab shows for a selection, worded here so every screen
 * that shows it says the same thing.
 */
export type Details =
  | ComponentDetails
  | EdgeDetails
  | GroupDetails
  | AccountDetails
  | DefaultAccountDetails
  | WorkflowDetails
  | StepDetails
  | WorkloadDetails;

/** One setting, read-only. */
export interface SettingDetails {
  readonly key: string;
  readonly label: string;
  /** The value with its unit, e.g. "90 connections" or "lognormal, median 15 ms, p99 60 ms". */
  readonly value: string;
  readonly help: string;
  /**
   * The default and how sure it is, e.g. "Default 16: an assumption
   * (RDS-2)."; undefined for a setting with no default, such as one no
   * descriptor covers.
   */
  readonly defaultNote: string | undefined;
  /**
   * Says the value shown is the default, for a step's request setting that
   * the step doesn't set: "Uses the default". Undefined for one it sets,
   * and for a component's or an edge's setting, which always has a value
   * of its own.
   */
  readonly defaultMark: string | undefined;
  /**
   * What a field needs to edit the setting; undefined for one that can't
   * be edited: a setting no descriptor covers, or an edge's whose caller
   * has no known type.
   */
  readonly editor: SettingEditor | undefined;
  /**
   * A line under the field about what the value does to its account, e.g.
   * "Leaves 900 of prod's 1,000 for its other function."; left out for most
   * settings.
   */
  readonly note?: string | undefined;
  /**
   * The account issue this setting is part of, shown in warning style under
   * its field; left out when it's part of none.
   */
  readonly issue?: AccountIssueView | undefined;
}

/** An editable setting: its descriptor, its value, and its default. */
export interface SettingEditor {
  readonly field: SettingFieldDescriptor;
  /** As stored, e.g. `16` or a `Distribution`. */
  readonly value: unknown;
  /**
   * The component type's default, or for an edge its caller type's;
   * undefined if the type has none for this setting.
   */
  readonly defaultValue: unknown;
}

/** A component: what it is, its settings, and what calls it. */
export interface ComponentDetails {
  readonly kind: "component";
  readonly componentId: string;
  readonly name: string;
  /** The type's display name, e.g. "RDS". */
  readonly typeName: string;
  /** The type's `defaultConfig`, for "Reset to default"; undefined for an unknown type. */
  readonly defaultConfig: unknown;
  readonly settings: readonly SettingDetails[];
  /** The names of the workflows with a step that calls it, in project order. */
  readonly calledBy: readonly string[];
  /** What Remove's confirmation says. */
  readonly removal: RemovalText;
  /**
   * The components "Connect to…" offers: every other one this component
   * has no edge to yet, in project order.
   */
  readonly connectTargets: readonly ConnectTarget[];
  /** The visual group it's in; undefined if it's in none. */
  readonly group: GroupName | undefined;
  /**
   * The groups "Add to a group" offers: every visual group but its own, in
   * the layout's order.
   */
  readonly otherGroups: readonly GroupName[];
  /**
   * Whether "Add to a group" offers New group: not while it's alone in its
   * group, where a new group would only rename that one.
   */
  readonly offersNewGroup: boolean;
  /** The account group it's in; undefined if it's in the default account. */
  readonly account: GroupName | undefined;
  /** Every account group, its own included, in the architecture's order. */
  readonly accounts: readonly GroupName[];
  /**
   * Whether the Account menu offers New account: not while it's alone in
   * its account, where a new account would change nothing.
   */
  readonly offersNewAccount: boolean;
  /** The quotas its type takes from its account, one line each; none for a type without account limits. */
  readonly accountLimits: readonly AccountLimitLine[];
  /** The steps its cache guards, in project order; none for a type that holds no caches. */
  readonly caches: readonly GuardedStep[];
}

/** A group, by its id and its name, as a component's details name it. */
export interface GroupName {
  readonly groupId: string;
  readonly name: string;
}

/**
 * A visual group (UX design §4, "Groups"): its name, its components, and
 * the ones it can add. Removing it asks nothing, since its components stay
 * and only the boundary goes, so it has no removal text.
 */
export interface GroupDetails {
  readonly kind: "group";
  readonly groupId: string;
  readonly name: string;
  /** Its components, in the group's order. */
  readonly members: readonly GroupMember[];
  /**
   * The components "Add a component…" offers: every one not in this
   * group, in project order, each saying which other group it's in.
   */
  readonly candidates: readonly GroupCandidate[];
}

/**
 * An account (UX design §4, "Accounts"): its name, its components, and the
 * ones it can add. Removing it asks nothing, since its components only go
 * back to the default account, so it has no removal text.
 */
export interface AccountDetails {
  readonly kind: "account";
  readonly groupId: string;
  readonly name: string;
  /** Its components, in the account's order. */
  readonly members: readonly GroupMember[];
  /**
   * The components "Add a component…" offers: every one not in this
   * account, in project order, each saying which other account it's in.
   */
  readonly candidates: readonly GroupCandidate[];
  /** Its Quotas: a section for each type it has members of that has account limits. */
  readonly quotaSections: readonly QuotaSection[];
}

/**
 * The default account: the components in no account. Empty when every
 * component is in an account.
 */
export interface DefaultAccountDetails {
  readonly kind: "default-account";
  /** In project order. */
  readonly members: readonly GroupMember[];
  /** Its Quotas, all at AWS's defaults, read-only. */
  readonly quotaSections: readonly QuotaSection[];
}

/** An account's quotas for one type: "Lambda · 2 functions", and a line for each quota. */
export interface QuotaSection {
  /** The component type, e.g. `"lambda"`. */
  readonly type: string;
  readonly heading: string;
  readonly lines: readonly QuotaLine[];
}

/** One quota: its descriptor, its value, and its default. */
export interface QuotaLine {
  /** The quota's key in the type's quota schema. */
  readonly key: string;
  readonly field: NumberFieldDescriptor;
  readonly value: unknown;
  readonly defaultValue: unknown;
  /** True if the account doesn't set it: "AWS default". */
  readonly isDefault: boolean;
  /** The value with its unit, e.g. "10,000/s". */
  readonly valueText: string;
  /** The default with its unit, for "Reset to 10,000/s". */
  readonly defaultText: string;
  /** What the account's members do with it, under its field: "Reserved: fn-a 100. Leaves 900 for fn-b."; left out for most quotas. */
  readonly note?: string | undefined;
  /** The account issue it's part of, shown in warning style under its field. */
  readonly issue?: AccountIssueView | undefined;
}

/** One quota a box takes from its account (UX design §4, "A box shows what it takes"). */
export interface AccountLimitLine {
  readonly key: string;
  readonly label: string;
  readonly valueText: string;
  /** The account that shares it; undefined for the default account. */
  readonly account: GroupName | undefined;
  /** "Concurrency 1,000 · shared in prod", without the account in the default one. */
  readonly text: string;
  /** The text up to the account's name, which the screen draws as a link. */
  readonly lead: string;
  /** The text after the account's name: "'s 1,000"; empty for most lines. */
  readonly tail: string;
  /** The quota's type, e.g. `"lambda"`, for Change… to focus its field. */
  readonly type: string;
}

/** A component in a group. */
export interface GroupMember {
  readonly componentId: string;
  readonly name: string;
}

/** A component a group can add. */
export interface GroupCandidate {
  readonly componentId: string;
  /**
   * Its name, then the group it's in, if any: "fn-orders, in orders
   * service", or "orders-db".
   */
  readonly label: string;
}

/** A component "Connect to…" offers. */
export interface ConnectTarget {
  readonly componentId: string;
  /** E.g. "orders-db (RDS)": its name, then its type's display name. */
  readonly label: string;
}

/** What removing a component or an edge would take, as its confirmation says it. */
export interface RemovalText {
  /**
   * E.g. "Remove orders-db and its edge from fn-orders?" or "Remove the
   * edge from fn-orders to orders-db?"
   */
  readonly question: string;
  /**
   * E.g. "2 workflow steps call it, and won't run until you change them.",
   * or "call along it" for an edge; undefined if no step does.
   */
  readonly warning: string | undefined;
}

/** An edge: what it joins, its settings, and the steps that call along it. */
export interface EdgeDetails {
  readonly kind: "edge";
  readonly edgeId: string;
  readonly sourceName: string;
  readonly targetName: string;
  readonly settings: readonly SettingDetails[];
  readonly calledAlongBy: readonly StepCall[];
  /**
   * The caller type's `edgeDefaults`, for "Reset to default"; undefined if
   * the caller has no known type.
   */
  readonly defaults: EdgeSettings | undefined;
  /** What Remove's confirmation says. */
  readonly removal: RemovalText;
}

/**
 * A workflow: its name, the workloads that use it, and its steps as a
 * numbered outline (UX design §2.5 step 3). Which step is selected isn't
 * here: the outline marks the one the screen's selection names.
 */
export interface WorkflowDetails {
  readonly kind: "workflow";
  readonly workflowId: string;
  readonly name: string;
  /** The workloads whose mix has it, in project order, each with its share. */
  readonly usedBy: readonly WorkflowUse[];
  /** What Remove's confirmation says. */
  readonly removal: RemovalText;
  /** The workflow's first step, with every step under it. */
  readonly outline: OutlineStep;
}

/** A workload whose mix has a workflow, and how much of its traffic it gets. */
export interface WorkflowUse {
  readonly workloadName: string;
  /**
   * The workflow's share of the workload's mix, as its mix row shows it:
   * "80.0%". Undefined when the mix has no positive weights to divide.
   */
  readonly shareText: string | undefined;
}

/**
 * A step on its own (UX design §5): what it calls, how a request reaches
 * it, and the workflow it's in. Its outline line carries its issues and
 * what its Remove needs.
 */
export interface StepDetails {
  readonly kind: "step";
  readonly workflowId: string;
  readonly workflowName: string;
  /**
   * The step as its workflow's outline has it: its label ("orders-db ·
   * read"), its number, its issues, and its `editing`, which is undefined
   * for the first step, whose Remove is the workflow's.
   */
  readonly step: OutlineStep;
  /**
   * How a request reaches it: "The first step: each request of Get order
   * starts here.", "Called by fn-orders · invoke, along fn-orders →
   * orders-db.", "Delivered by orders-queue · enqueue, along orders-queue →
   * fn-worker.", or, with no edge to arrive on, "…, but fn-orders has no
   * edge to orders-db."
   */
  readonly arrival: string;
  /**
   * The edge its call arrives on; undefined for the first step, which the
   * user calls, and for a call the architecture has no edge for.
   */
  readonly edgeId: string | undefined;
  /**
   * The request settings its action takes (ADR-0024), each with the value
   * the step sets or else the type's default, marked as such. Empty for an
   * action that takes none, and for a step whose component or type is gone.
   */
  readonly settings: readonly SettingDetails[];
  /**
   * What the step's role is and the one thing to do about it (UX design §7);
   * undefined for a step that has none and can't take one.
   */
  readonly role: RoleSection | undefined;
  /**
   * The cache that guards the step, or the offer of one (UX design §7, "An
   * authorizer's cache"); undefined for a step with neither.
   */
  readonly cache: CacheSection | undefined;
}

/** A cache's state, as the outline's tag and a state line say it. */
export type CacheState = "off" | "no-hit-ratio" | "caching";

/** A step a component's cache guards, and what its cache is doing. */
export interface GuardedStep {
  readonly workflowId: string;
  readonly stepId: string;
  readonly workflowName: string;
  /** E.g. "fn-authorizer · invoke". */
  readonly label: string;
  readonly state: CacheState;
  /** The state in words after "which is": "off", "on, with no hit ratio", "caching". */
  readonly stateWord: string;
}

/**
 * The inspector's Cache section: whose cache it is, what a run will do with
 * it, its two settings, the owner's other guarded steps, and the one thing
 * to do about it.
 */
export interface CacheSection {
  /** "api's cache."; undefined where there's no cache to name. */
  readonly sentence: string | undefined;
  /** What a run will do (UX design §7): a live region. */
  readonly stateLine: string;
  /** Whether the TTL and the hit ratio can be edited: only an invoked authorizer step's can. */
  readonly editable: boolean;
  /** The TTL, then the expected hit ratio; none where there's no cache. */
  readonly settings: readonly SettingDetails[];
  /** The owner's other guarded steps, each saying it keeps its own entries. */
  readonly siblings: readonly CacheSibling[];
  /** Add a cache; undefined where none is offered. */
  readonly offer: CacheOffer | undefined;
}

/** Another step the same cache guards: a sentence, and the step it links to. */
export interface CacheSibling {
  readonly workflowId: string;
  readonly stepId: string;
  /** "It caches Create order's fn-authorizer · invoke too, which is off: each step keeps its own entries, so set each." */
  readonly sentence: string;
}

/** The inspector's Add a cache. */
export interface CacheOffer {
  readonly label: string;
  /** The component whose cache guards the step. */
  readonly ownerId: string;
  readonly undoName: string;
  readonly announcement: string;
}

/** The inspector's Role section: a sentence, and at most one action. */
export interface RoleSection {
  readonly sentence: string;
  /** Undefined where nothing can be done: a Cognito authorizer's. */
  readonly action?: RoleAction;
}

/** Make it the authorizer, or Make it an ordinary call. */
export interface RoleAction {
  readonly kind: "make-authorizer" | "make-ordinary";
  readonly label: string;
  /** Undo's name for it: "Make fn-authorizer API Gateway's authorizer". */
  readonly undoName: string;
  /** What the polite region says after it: "fn-authorizer is an ordinary call now. Its cache went." */
  readonly announcement: string;
}

/** One run issue on a step: its sentence, and the fix the step offers beside it, if any. */
export interface OutlineIssue {
  readonly sentence: string;
  readonly fix: IssueFix | undefined;
}

/** What a step issue's fix button does: Make it the authorizer, an ordinary call, or Remove the cache. */
export interface IssueFix {
  readonly kind: "make-authorizer" | "make-ordinary" | "remove-cache";
  /** The button: "Remove the cache". */
  readonly label: string;
  /** Undo's name for it: "Remove orders-cache's cache". */
  readonly undoName: string;
  /** What the polite region says after it. */
  readonly announcement: string;
}

/**
 * One step of a workflow's outline, named by its component and its action;
 * its id is for selecting it, never for showing.
 */
export interface OutlineStep {
  readonly stepId: string;
  /** Its place in the outline, e.g. "1.1.1": its caller's number, then its own. */
  readonly number: string;
  /** E.g. "orders-db · read". */
  readonly label: string;
  /**
   * Its run issues, as sentences: "This step calls a component that isn't
   * in the architecture any more." Empty for a step that can run.
   */
  readonly issues: readonly OutlineIssue[];
  /** The steps it calls, in order. */
  readonly calls: readonly OutlineStep[];
  /**
   * An `enqueue`'s async work, numbered after its calls, as the work the
   * step leads to; undefined for a step without any.
   */
  readonly async: OutlineStep | undefined;
  /**
   * What the user can do to the step: undefined for the workflow's first
   * step, whose Remove is the workflow's. An async root has Remove but no
   * moves: it's its slot's only step.
   */
  readonly editing: StepEditing | undefined;
  /**
   * The words of the button that adds a call to the step: "Add a call from
   * api". Undefined for a step whose component is gone, which has no edges
   * to offer, and for an `enqueue`, whose follow-up work is its async work.
   */
  readonly addCallLabel: string | undefined;
  /**
   * What the step is, in words after its action: "Authorizer", "Authorizer,
   * checked by API Gateway", and for an invoked authorizer its cache's word
   * ("Cache off", "Cache 120 s", "No hit ratio"). Empty for an ordinary step.
   */
  readonly tags: readonly string[];
  /**
   * An authorizer's name after its number for a screen reader:
   * "fn-authorizer, invoke, API Gateway's authorizer, cache off"; undefined
   * for any other step.
   */
  readonly spokenName: string | undefined;
  /**
   * The words of the button that adds an authorizer first among the step's
   * calls: "Add an authorizer to API Gateway…". Undefined unless a component
   * along the step's edges can authorize and the step has no authorizer yet.
   */
  readonly addAuthorizerLabel: string | undefined;
  /**
   * What an `enqueue` step with no async work says and offers in its empty
   * slot; undefined for any other step, and for one that has async work.
   */
  readonly asyncSlot: AsyncSlot | undefined;
  /**
   * What an async root is, for a screen reader: "Runs when a consumer takes
   * the message from orders-queue."; undefined for any other step.
   */
  readonly description: string | undefined;
}

/** An `enqueue` step's empty async slot: what it says, and its button. */
export interface AsyncSlot {
  /** "No async work yet. A message is taken off the queue and nothing runs." */
  readonly text: string;
  /** The words of the button that opens a draft of async work. */
  readonly addLabel: string;
}

/** What Move up, Move down, and Remove need to know about a step that's one of a step's calls. */
export interface StepEditing {
  /**
   * The id of the step that calls it, or for an async root the queue that
   * holds it: the selection and the focus go there after a remove.
   */
  readonly callerStepId: string;
  /** Undefined for a step with no siblings, which has nothing to move among. */
  readonly moves: StepMoves | undefined;
  /**
   * What Remove asks first, naming the steps under the step; undefined for a
   * step with none, which goes at once.
   */
  readonly removal: RemovalText | undefined;
  /**
   * For an async root, the label of the queue step that holds it, whose
   * slot a remove leaves empty: "orders-queue · enqueue". Undefined for any
   * other step.
   */
  readonly emptiesSlotOf: string | undefined;
}

/** Which ways a step with siblings can move; at the end of its siblings, one can't. */
export interface StepMoves {
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
}

/** A workflow step that calls along an edge: its workflow, and what it does. */
export interface StepCall {
  readonly workflowName: string;
  readonly action: StepAction;
}

/**
 * A workload, read-only: its name, duration, and seed, its mix with each
 * entry's share, and its profile with a note on each point past the run's
 * end, each with the issues that are on it (UX design §2.7). A workload is
 * its name on screen, and a mix entry its workflow's name, never an id.
 */
export interface WorkloadDetails {
  readonly kind: "workload";
  readonly workloadId: string;
  readonly name: string;
  readonly durationSec: number;
  readonly seed: number;
  /** What Remove's confirmation says. */
  readonly removal: RemovalText;
  readonly mix: MixDetails;
  readonly profile: ProfileDetails;
}

/** A workload's mix: its rows, what they add up to, and its own issues. */
export interface MixDetails {
  /** In stored order. */
  readonly rows: readonly MixRowDetails[];
  /**
   * What an empty mix says: "No workflows in the mix. A workload with an
   * empty mix can't run."; undefined when there are rows.
   */
  readonly emptyText: string | undefined;
  /** "Shares total 100%"; undefined when there are no shares to add up. */
  readonly totalText: string | undefined;
  /** The mix's own issues, such as an empty mix, as sentences. */
  readonly issues: readonly string[];
  /** The project's workflows not in the mix, in project order: what "Add to mix" offers. */
  readonly addable: readonly AddableWorkflow[];
  /**
   * Why "Add to mix" can't offer anything: "Every workflow is already in the
   * mix." or "Add a workflow first."; undefined when `addable` has some.
   */
  readonly addUnusableText: string | undefined;
  /** "What this sends"; undefined when the profile has no points. */
  readonly sends: SendsDetails | undefined;
}

/**
 * What the workload sends before its duration ends, as sentences. The
 * workflows' figures add up to the total's exactly.
 */
export interface SendsDetails {
  /** "About 66,000 requests before the run ends". */
  readonly totalText: string;
  /** "Peak rate 2,000 requests/s". */
  readonly peakText: string;
  /** One for each mix entry, in mix order; none for an empty mix. */
  readonly rows: readonly SendsRowDetails[];
}

/** What one workflow gets. */
export interface SendsRowDetails {
  readonly workflowName: string;
  /** "About 52,800 requests". */
  readonly text: string;
  /** Which series colour the workflow wears, as on its mix row. */
  readonly colorIndex: number | undefined;
}

/** A workflow the mix can take. */
export interface AddableWorkflow {
  readonly workflowId: string;
  readonly name: string;
}

/** One mix entry. */
export interface MixRowDetails {
  /** The entry's workflow, which a command names it by. */
  readonly workflowId: string;
  /** The workflow's name; for one the project no longer has, what says so. */
  readonly workflowName: string;
  /** Whether the project no longer has the workflow. */
  readonly workflowGone: boolean;
  readonly weight: number;
  /** "80.0%"; undefined when the mix has no positive weights to divide. */
  readonly shareText: string | undefined;
  /**
   * The share in tenths of a percent (800 is 80.0%), the number `shareText`
   * words; undefined when `shareText` is. The mix bar sizes its segment by it.
   */
  readonly shareTenths: number | undefined;
  /**
   * The workflow's place in the project's workflows, which picks its series
   * colour so it keeps its colour when the mix changes; undefined for one the
   * project no longer has.
   */
  readonly colorIndex: number | undefined;
  /** The entry's issues, as sentences. */
  readonly issues: readonly string[];
}

/** A workload's profile: its rows, and its own issues. */
export interface ProfileDetails {
  /** In stored order. */
  readonly rows: readonly ProfileRowDetails[];
  /** The profile's own issues, such as having no points, as sentences. */
  readonly issues: readonly string[];
  /** What the preview chart draws, from the committed points. */
  readonly line: ProfileLine;
}

/** One profile point: a time and the rate the run aims for there. */
export interface ProfileRowDetails {
  /** The point's time as stored, which a command names it by. */
  readonly atMs: number;
  readonly timeSec: number;
  readonly requestsPerSec: number;
  /** What a point past the run's end says; undefined for any other. */
  readonly note: string | undefined;
  /** The point's issues, as sentences. */
  readonly issues: readonly string[];
}
