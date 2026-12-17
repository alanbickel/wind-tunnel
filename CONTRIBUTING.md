# Contributing

This guide covers how to set up, the rules the code follows, and how to test, document, and merge a change. If you're new to the codebase, start with [Getting started](docs/getting-started.md); its reading order takes about an hour.

## Setup

Node 24 (see [`.nvmrc`](.nvmrc)).

```sh
npm install
npm run dev     # dev server
npm run check   # typecheck, lint, format check, tests, build: what CI runs
```

The [README](README.md#running-it) lists every script. A few things worth knowing up front:

- **Vitest doesn't type-check.** A green test run can hide a type error. Run `npm run check` (or at least `npx tsc -b`) before you trust it.
- **Run `npm run check` before you open a PR.** It takes about a minute. CI always runs it.
- Prettier owns formatting, and CI checks it. Run `npm run format` rather than formatting by hand.
- `npm run simulate -- --template template-a` runs a template headlessly and prints a text report. Use it to see what a model change does before and after ([guide](docs/architecture/headless-runner.md)).
- Work is planned in milestones. The pinned [Roadmap issue](https://github.com/alanbickel/wind-tunnel/issues/32) says what's in progress and what's next ([how it works](#milestones-and-the-roadmap)).

## Architecture rules

The code follows Clean Architecture ([ADR-0002](docs/adr/0002-use-clean-architecture-layering.md)); the [architecture overview](docs/architecture/architecture-overview.md) explains where code goes. Tooling enforces the first two rules below, so a violation fails CI ([Enforcement](docs/contributing/coding-standards.md#enforcement)).

- **Imports point inward only:** `ui`/`adapters` → `application` → `domain`. `ui/` gets adapters through dependency injection and may import only types from `domain/`.
- **`domain/` and `application/` are deterministic.** No `Math.random`, `Date.now`, or `new Date`; no React, DOM, Worker, or Node APIs. Randomness comes from a seeded `RandomSource` and time from the `Clock` port, so the same seed always gives the same run. Libraries are allowed there only when an ADR approves them ([ADR-0005](docs/adr/0005-use-zod-for-schema-validation.md)).
- **Register, don't edit the engine (Open/Closed).** A new component type is a new `ComponentDefinition` added to the registry. It returns effects to the engine and never schedules events itself ([ADR-0006](docs/adr/0006-components-return-effects-to-the-engine.md)). See [Adding a component type](#adding-a-component-type).

## Coding standards

Every change follows these rules, tests included. [Coding standards](docs/contributing/coding-standards.md) explains each with examples, how to justify an exception, and which rules tooling checks. Read it before you write code.

1. [Single-responsibility functions](docs/contributing/coding-standards.md#1-single-responsibility-functions)
2. [Rule of 30](docs/contributing/coding-standards.md#2-rule-of-30)
3. [Return early (guard clause)](docs/contributing/coding-standards.md#3-return-early-guard-clause)
4. [Look up, don't branch](docs/contributing/coding-standards.md#4-look-up-dont-branch)
5. [Keep control flow flat](docs/contributing/coding-standards.md#5-keep-control-flow-flat)
6. [Keep complexity low](docs/contributing/coding-standards.md#6-keep-complexity-low)
7. [At most two parameters](docs/contributing/coding-standards.md#7-at-most-two-parameters)
8. [Name your types](docs/contributing/coding-standards.md#8-name-your-types)
9. [Put the unit in the name](docs/contributing/coding-standards.md#9-put-the-unit-in-the-name)
10. [Collaborators come from factories](docs/contributing/coding-standards.md#10-collaborators-come-from-factories)
11. [One class per file, named after it](docs/contributing/coding-standards.md#11-one-class-per-file-named-after-it)

## Adding a component type

A new AWS service (or any other component type) starts with research, before any code: the service's [fidelity profile](docs/design/fidelity/profile-spec.md), on its own page of the fidelity catalog. It lists the settings AWS exposes, its quotas and their scope, and how it behaves under load, with evidence. Open it as a PR of its own and have it reviewed and merged first; the type's settings, defaults, and limits come from it.

Then the type touches these places, all in the same change:

1. The definition, its behavior, its tests, its registration, and its field descriptors (with the type's Library `category`), following the [checklist in the component definitions guide](docs/architecture/component-definitions.md#writing-a-new-definition-checklist). The engine doesn't change. A setting that is the same for every call to a component is config; one that differs between calls, because it describes the request (an item's size, a query's time), is a [request setting](docs/architecture/component-definitions.md#request-settings) on the step.
2. For each place the model simplifies or guesses at AWS behavior, an entry on the type's fidelity page in the [fidelity catalog](docs/design/fidelity.md), with its ID cited in the code comment. Mark every claim about AWS as **Documented** (with a link you checked), **Observed**, or **Assumption**. Each setting's default gets a row in its profile's [defaults table](docs/design/fidelity/profile-spec.md#default-values-and-their-evidence), and the type's edge defaults get rows in the engine page's. Each rejection reason gets a row in its profile's rejection reasons, with the error kind the definition gives it and the evidence for that kind ([Rejection reasons](docs/architecture/component-definitions.md#rejection-reasons)).
3. Its findings advice: a `<type>-advice.ts` in [`run-analysis/findings/catalog/`](src/application/run-analysis/findings/catalog/), listed in `createFindingsCatalog`, with words for each of its rejection reasons and limits, and a fix for each limit where one is known.
4. Its canvas icon, an entry in [`ui/diagram/component-icons.ts`](src/ui/diagram/component-icons.ts). It's the only UI code a type adds.
5. Anything surprising about the service at scale goes in [AWS: Did you know?](docs/learning/aws-did-you-know.md).
6. The [component definitions guide](docs/architecture/component-definitions.md), updated to list it.

A test fails for a registered type missing any piece a test can find; the guide's [checklist](docs/architecture/component-definitions.md#writing-a-new-definition-checklist) says which test checks which, and what's left to the reviewer.

## Adding a template

A starter template is a project document that ships with the app, built to teach one lesson. Design it first, in its own section of [MVP design §7](docs/design/mvp-design.md#7-templates): what it models, each setting that isn't its type's default and why, and what it shows under each workload. Measure that with a prototype rather than guessing: add the JSON to the catalog locally and run `npm run simulate -- --template <id> --workload <id> --seed <n>` on each workload and on several seeds, and change one setting at a time. A template uses the same workloads as the others (`templates.test.ts` checks), so their results compare.

Then it touches these places. They can land in a few PRs, in this order:

1. **The template.** `src/adapters/templates/template-<x>.json`, and its entry in `BUNDLED_TEMPLATES` in [`bundled-template-catalog.ts`](src/adapters/templates/bundled-template-catalog.ts), whose order is the order users see. A later change to it that alters what users see in a run raises its `version`.
2. **The lists of templates kept by hand.** The template ids in `templates.test.ts`, `make-account-of-default.test.ts`, and `bundled-template-catalog.test.ts` in `src/adapters/templates/`; `src/adapters/persistence/project-document-mapper.test.ts`; `details/workflow-outlines.test.ts` and `details/workload-details.test.ts`; `src/adapters/cli/simulate-command.test.ts`; and the `it.each` lists in `src/integration/` (`workload-list`, `details-tab`, `edit-settings`). The project its runs use goes in `src/adapters/templates/testing/scenario-runs.ts`.
3. **Its runs and its lesson.** One file per run in `src/adapters/templates/runs/`, following [Tests](docs/contributing/testing.md)' rules for whole-template runs: the lunch rush on every seed in `SEEDS`, another workload only where it teaches something the lunch rush doesn't, and a variant run for each setting the lesson changes. The lesson is a scenario suite in `scenarios/` that the runs call, with loose thresholds, so it pins the lesson rather than one run's numbers.
4. **Its findings.** A case for each run on the reading seed in `findings/findings-cases.ts`, a reading in [findings §1](docs/design/findings.md#1-hand-written-readings) that quotes the run's verdict, and the rejection reasons each run expects, in its file. A run with a finding gets a run-panel test in `src/integration/run-panel-findings.test.tsx`.
5. **The snapshots.** Refresh the Details outlines (`src/adapters/templates/details/`), the CLI report (`src/adapters/cli/reports/template-<x>.txt`), and the findings reports, and read every new line: they're the template as a user sees it.
6. **The docs.** MVP design §7's numbers, measured from the shipped template; a [fidelity](docs/design/fidelity.md) entry for each way a setting knowingly simplifies AWS; and anything surprising at scale in [AWS: Did you know?](docs/learning/aws-did-you-know.md). The docs in Tests' [Docs backed by tests](docs/contributing/testing.md#docs-backed-by-tests) change only if an excerpt they quote does.

## Tests and documentation

- [Tests](docs/contributing/testing.md): where tests go, what makes a good one, and the docs that quote test output.
- [Documentation](docs/contributing/documentation.md): what to document (concepts and seams, not per-feature detail) and where it goes, and how to write and amend ADRs.

## Gotchas

These apply everywhere. A gotcha that belongs to one area is in its guide: the Vitest ones are in [Tests](docs/contributing/testing.md#gotchas).

- **No constructor parameter properties.** `erasableSyntaxOnly` is on, so `constructor(private readonly queue: EventQueue)` doesn't compile. Declare the field and assign it in the constructor.
- **TypeScript is pinned to `~6.0`** because typescript-eslint doesn't support TypeScript 7 yet. For the same reason, the layer rules use typescript-eslint's `no-restricted-imports`, not ESLint's.
- **A command that rebuilds a step names every field it keeps.** `withCalls` rebuilds a step field by field when the last call goes, so it has to name `async`, `settings`, `cache`, and `role` or it drops the step's async work, request settings, the cache that guards it, or its authorizer role; `removeStep` of an async root rebuilds its queue the other way round (`withoutAsync`), and names `calls`, `settings`, `cache`, and `role`; `setStepSetting` rebuilds a step whose last request setting goes back to its default (`withSettings`), and names `calls`, `async`, `cache`, and `role`. `changeStep` rebuilds a changed step as its id, component and action alone, so it drops `calls`, `async`, `settings`, `cache`, and `role` on purpose ([ADR-0021](docs/adr/0021-edit-async-work-through-the-same-commands.md), [ADR-0024](docs/adr/0024-carry-request-settings-on-the-step.md), [ADR-0028](docs/adr/0028-answer-a-cached-call-from-a-calibrated-ttl-cache.md), [ADR-0029](docs/adr/0029-model-an-authorizer-as-a-prerequisite-step-of-the-component-that-calls-it.md)); a new field on `Step` that belongs to the step itself, not to what's under it, has to be named in the first three.

## Milestones and the roadmap

The pinned [Roadmap issue](https://github.com/alanbickel/wind-tunnel/issues/32) is the plan: a list of the milestones in the order they're worked, each a heading with a link to its GitHub milestone. The milestone's description holds its goal, what's done when, and its items in order. A filed item is an issue number. Work not yet filed is a short *unfiled* stub that says what it is and records any decision already made about it. Each milestone has a short slug (AUTH, ORCH) that names it unambiguously; the Backlog is the milestone for work that isn't scheduled.

**Every open issue is in a milestone's description:** listed there, or a sub-issue of one that is (the Backlog counts). Whoever files an issue lists it in the same sitting, so anyone can reach any open work from the Roadmap.

- **The next task** is the first item, in order, that isn't done (an open issue or an unfiled stub) in the first milestone on the Roadmap that still has one. Read that milestone's description to find it: `gh api repos/alanbickel/wind-tunnel/milestones/<number> --jq .description`, with the number from the milestone's link on the Roadmap. If it's a stub, file it, with at most the one or two after it, and put their numbers in the description before starting. Filing in small batches keeps the issue list to work that's about to start.
- **Edit a milestone** only to file stubs, list a newly filed issue, or reshape it. Read the current description first, change that, and write it back with `gh api repos/alanbickel/wind-tunnel/milestones/<number> -X PATCH -F description=@<file>`, so you don't overwrite someone else's edit. Edit the Roadmap itself (`gh issue view 32 --json body --jq .body`, then `gh issue edit 32 --body-file <file>`, the same way) only to reorder, add, or finish a milestone. An ordinary PR touches neither: `Closes #<number>` closes the issue.
- **Lessons for later work** go in [Gotchas](#gotchas) or the guide they belong to, not the Roadmap.
- **Before an issue is picked up,** it has to be [ready to implement](#when-an-issue-is-ready-to-implement).

### When an issue is ready to implement

An issue is **ready** when it:

- leaves no design choice open: nothing in it needs a new ADR or a choice between designs
- names where the change goes, and an existing pattern to follow
- has "Done when" checks that a test or a person can confirm without judgment calls
- is small enough for one PR a reviewer can read in one sitting; if not, split it into sub-issues

A **design issue** (label `design`) settles whatever a ready issue needs. Its output is an ADR, a design doc, or a plan comment on each child issue: what changes where, with `path:line` references and the pattern to copy. It brings each child up to ready before it closes.

- **A small fix that already meets the list skips the design step.** Most `fix` issues do.
- **An issue that isn't ready** gets groomed first, or you ask the maintainer. Don't implement on a guess, or make the open design choices on the fly.

### Finishing a milestone

1. Every item is closed, and the milestone's goal is met. The maintainer checks anything that needs a browser.
2. The docs are current: the architecture overview, the design docs where reality differs from them, ADRs for significant decisions, a guide for each new subsystem, and every new document reachable from the README map ([Documentation](docs/contributing/documentation.md)).
3. Anything the next milestone needs to know is in Gotchas or the relevant guide.
4. The milestone's section is removed from the Roadmap, and its GitHub milestone is closed. Any open issue left in its description moves to another milestone first. Git history keeps what was done.
5. The next milestone's stubs are revised if what we learned changes them, and its first items are filed.

## Branches and pull requests

The backlog is the repository's [GitHub issues](https://github.com/alanbickel/wind-tunnel/issues). File an idea for future work as an issue with its type label, and [list it in a milestone](#milestones-and-the-roadmap). Feature work is filed in small batches, as [Milestones and the roadmap](#milestones-and-the-roadmap) describes. A defect is different: anyone, a Claude session included, may file a `fix` issue for a bug they find, at any time, and list it in a milestone like any other.

Every change reaches `main` through a pull request. People and Claude sessions follow the same steps:

1. **Open an issue** and label it with the change's type: `feat`, `fix`, `refactor`, `test`, `docs`, or `chore` (the [commit types](#commits)).
2. **Branch from `main`** as `<label>/issue-<number>-short-slug`, for example `feat/issue-12-composition-root`.
3. **Commit on the branch** as often as you like. Branch commits don't need tidying, because the PR is squash-merged.
4. **Push and open a PR.** Its title becomes the commit message on `main`, so write it in the [commit style](#commits). Put `Closes #<number>` in the description. CI runs `npm run check` on every PR.
5. **Review.** Run `/pr-review <number>` in a separate Claude Code session for an independent review, and answer it with `/pr-address <number>` (see [Reviews](#reviews)).
6. **Merge.** The maintainer approves a PR by squash-merging it. GitHub deletes the branch.

While a PR is open:

- Only sync with `main` when you need to (a conflict, or CI needs a change from `main`), and do it by merging `main` into the branch. Don't rebase or force-push a branch that's under review: reviewers and review replies point at its commits.
- If your branch was cut from another PR's branch and that PR is merged first, merge `main` into your branch as usual. The squash commit holds the same changes as the parent's commits your branch already has, so they usually merge cleanly; if the parent changed after you branched, resolve the conflicts in the merge.
- A PR whose base is another PR's branch closes for good when that branch is deleted on merge: GitHub can't reopen it or change its base. Before merging the parent, change the stacked PR's base to `main` (`gh pr edit <number> --base main`). If it already closed, open a new PR from the same branch, say in its description which PR it replaces, and comment on the closed one with a link to the new one.

The repository allows only squash merges, and a ruleset stops `main` from being deleted or force-pushed.

### Reviews

[`/pr-review`](.claude/commands/pr-review.md) is a project command for Claude Code. It reads the PR in its own worktree, checks it against this guide and its pages in `docs/contributing/`, and posts one review. Run it again after the author answers: a follow-up round checks each answer and reviews only the commits pushed since. The reviewer never pushes, approves, or merges. It doesn't run tests either: CI runs `npm run check`, and each test's `// Fails if` comment (see [Tests](docs/contributing/testing.md)) is the author's record that it can fail.

[`/pr-address`](.claude/commands/pr-address.md) is its counterpart for the author. It answers each finding of the latest review in the finding's thread, fixes what it fixes in commits on the branch, and pushes. Use it to answer a review in interactive and scripted sessions alike, so every answer uses the same tags. It can run in the session that wrote the PR; only the reviewer needs a fresh one.

A comment from the maintainer outranks both commands. A session can still disagree, offer an alternative, or ask what the maintainer meant, for as many rounds as it takes. The maintainer stating the same position twice in a row ends it. How the two commands tag their comments and answer each other is in [the review protocol](.claude/review-protocol.md), which only Claude sessions need to read.

A PR is done when CI is green, every finding has an answer the reviewer accepted, where a test applies the tests check the success case and the invariants and each new or changed test has a `// Fails if` comment naming a change that provably turns it red, and the maintainer has merged it.

## Commits

- One logical change per PR, with its tests and docs. Each PR becomes one commit on `main`, and `npm run check` passes on every PR.
- PR titles, and so the commits on `main`, are one line in the form `type(scope): summary`, in the imperative. Branch commits use the same form.
  - **type:** `feat`, `fix`, `refactor`, `test`, `docs`, or `chore`.
  - **scope:** the layer or area: `domain`, `application`, `adapters`, `ui`. Leave it out when a change spans several.
  - For example: `feat(domain): add SQS visibility timeout`.
