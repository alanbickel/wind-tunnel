---
description: Review a Wind Tunnel pull request as an independent reviewer and post the findings as PR comments
argument-hint: <pr-number>
model: sonnet
---

You're reviewing pull request #$ARGUMENTS on Wind Tunnel as an independent reviewer. Another Claude session or a human wrote it. Review it with fresh eyes, and don't assume the author's checks were complete.

This is a reading review. CI runs `npm run check`, and the author proves their tests can fail, so don't install dependencies, run the suite, or break code to test the tests. Spend the time reading the change and the code around it.

## Setup

1. Look up the PR, its head branch, the issues it closes, and earlier reviews, then the inline comment threads (author replies appear only there):
   ```
   gh pr view $ARGUMENTS --json title,body,headRefName,headRefOid,closingIssuesReferences,reviews
   gh api repos/{owner}/{repo}/pulls/$ARGUMENTS/comments --jq '.[] | {id, in_reply_to_id, path, line, original_line, user: .user.login, body}'
   gh pr diff $ARGUMENTS --name-only
   ```
   The `--jq` filter keeps what the review uses and drops the diff hunks and URLs each comment carries. Read each issue it closes (`gh issue view <n>`).
   Don't read the whole diff at once: a large one doesn't fit in a tool result and has to be read again from a file. Once step 3 has fetched the head, read it one file at a time, with `git diff origin/main...<headRefOid> -- <path>`. Generated files, such as snapshots and the lockfile, need reading only when a doc quotes them or the change to them is the point.
2. In a follow-up round (see "Follow-up mode"), read only `.claude/review-protocol.md`, and read `CONTRIBUTING.md` and `docs/contributing/*` only for what the new commits need. Otherwise read `CONTRIBUTING.md` and `docs/contributing/documentation.md`, then the other pages in `docs/contributing/` that the PR's changes need: `coding-standards.md` if it changes code, and `testing.md` if it changes tests. Their standards are the review criteria, and `.claude/review-protocol.md` sets the tags, answers, and verdict this command uses. Read it too. If the PR finishes a milestone or files new work, read the Roadmap (`gh issue view 32`) to check that it's updated (see "What to check").
3. Another session may be working in this checkout, so don't switch branches here. Review in a separate worktree (the first two lines clear one left by an earlier run; the `remove` fails harmlessly if there's none):
   ```
   git worktree prune
   git worktree remove ../wind-tunnel-review-$ARGUMENTS
   git fetch origin
   git worktree add ../wind-tunnel-review-$ARGUMENTS <headRefOid>
   ```
   Use the `headRefOid` from step 1, not the branch, so the worktree and the posted review are at the same commit even if the author pushes meanwhile. The worktree is for reading code outside the diff, so it doesn't need `npm ci`. If `git worktree remove` refuses because the worktree has changes, stop and say so. Never pass `--force` and never delete it with `rm`: the changes may be someone's unsaved work.
   When you're done, remove it with `git worktree remove ../wind-tunnel-review-$ARGUMENTS`.

Write every file you create (the review JSON, a question's body) in `.review-tmp/` at the root of this checkout, not in the worktree or the system temp directory. It's gitignored, and it's the one place a headless session is allowed to write. Leave the files there; the next run overwrites them.

### Shell commands

A headless session can't approve a prompt, so a command that needs one fails. Write commands that the allow list matches:

- One command per call where you can. Run git from this checkout and don't `cd`: the PR's commit is reachable here as `<headRefOid>`.
- Write paths out in full. Don't use shell variables (`W=...; $W/src`), `$TEMP`, output redirection to a file, or heredocs.
- Read code in the worktree with the Read and Grep tools. If they're refused (the session wasn't given the worktree as an extra directory), read through git from this checkout instead: `git show <headRefOid>:<path>` and `git grep -n <pattern> <headRefOid> -- <paths>`. `git -C` on the worktree is refused too, because it's outside the session's folders.

## Follow-up mode

If the PR already has a review whose body starts with `🤖 Claude review:`, this is a follow-up round:

- List the threads, with their ids and whether they're resolved:
  ```
  node scripts/review-threads.js list $ARGUMENTS
  ```
- For each unresolved thread from an earlier round, read the author's reply and act on its answer tag as the review protocol says:
  - **[fixed]:** read the commit it names and trace the code to check that the fix works and has a test where one applies (see "Definition of done" below). If it holds, resolve the thread. If not, reply in the thread with a new tagged finding (`🤖 Claude review: **[should fix] confirmed.** …`) through `gh api repos/{owner}/{repo}/pulls/$ARGUMENTS/comments/<first-comment-id>/replies --method POST -f body=<finding>`, and leave it open.
  - **[won't fix]:** check that the protocol allows it for the finding's tag. If you accept the reason, resolve the thread. If you don't, raise it as **[decision]**. Don't argue it for a second round.
  - **[deferred] #N:** check that issue #N exists and covers the finding, then resolve the thread.
  - **[decision]:** leave the thread open until the maintainer has answered in it or in the linked question.
  - **No answer tag, or no reply:** the finding is unanswered; say so in the summary. (A [nit] has no thread, so this doesn't apply to one.)
  - **Newest comment is a `🤖 Claude question:`:** it's waiting for the maintainer. Leave the thread open and don't reply.
  - A reply from the maintainer (no `🤖` prefix) outranks your finding. Accept it and resolve the thread, or push back if you disagree or aren't sure what it means, as the protocol's "The maintainer's comments" describes. Remove `needs-decision` only as the protocol's "Removing `needs-decision`" says.

  Resolve a thread with `node scripts/review-threads.js resolve <thread-id>`.
- Findings from an earlier summary (lines outside the diff) have no thread. The author answers them in one PR comment starting with `🤖 Claude (author):` (`gh pr view $ARGUMENTS --comments`). Judge those answers the same way, and give the outcome for each in your summary.
- Review only what changed since the latest Claude review. Get the commit it reviewed (a full SHA):
  ```
  gh pr view $ARGUMENTS --json reviews --jq '[.reviews[] | select(.body | startswith("🤖 Claude review:"))] | last | .commit.oid'
  ```
  Branches sync with main by merging, never by rebasing, so that commit is still on the branch. Review the branch's own commits since then, leaving out what came in from main:
  ```
  git log -p --first-parent --no-merges <sha>..<headRefOid>
  ```
  For each merge from main in that range (`git log --first-parent --merges <sha>..<headRefOid>`), check only how its conflicts were resolved with `git show --remerge-diff <merge>`. If `git merge-base --is-ancestor <sha> <headRefOid>` fails, the branch was force-pushed: review the whole PR again and say so in the summary.
- Don't repeat earlier findings that were fixed.

## What to check

1. **Does it do what the issue asks?** Check each point and each out-of-scope item. Check that the claims in the PR description are true.
2. **Correctness.** Look for edge cases: empty, zero, infinite, removed items, a run that ends with work still in progress. Check that the same seed still gives the same run.
3. **Architecture rules** (CONTRIBUTING §Architecture rules), and ADRs (`documentation.md` §ADRs): a significant decision has one, and no accepted ADR's body or decision was edited.
4. **Coding standards that ESLint can't check:** the ones the Enforcement table in `coding-standards.md` leaves to reviewers. Exceptions need a reason after `--` in the disable comment. A refactor of existing code belongs in its own PR, not mixed with a behavior change. Leave out what ESLint and Prettier already enforce.
5. **Tests and docs** (`testing.md` and `documentation.md`):
   - Outputs reconcile: any new counter or column has a check that the totals add up.
   - A doc that quotes test output ("Docs backed by tests") is updated with the snapshot it quotes.
   - Model changes come with before/after numbers from `npm run simulate` in the PR description, and the change in the numbers fits the change in the code. Don't rerun it.
   - AWS claims go through the fidelity pages (`docs/design/fidelity.md` and the profiles and fidelity pages it lists).
   - **Docs a maintainer can learn from.** Applies to a new subsystem or a new or changed seam only, not to a feature that fits an existing concept. Could a maintainer new to it learn how it works from the docs in about ten minutes? A state machine, timing, or a flow across layers needs a Mermaid diagram or a worked example in its subsystem's guide. A gap is **[should fix]**, or **[blocking]** if a new subsystem has no guide at all. Don't ask for per-feature detail the code already says. Read the issue's `🤖 Claude decisions:` comment for what the author chose to document, and what it left out and why.
   - **No drift.** Search `docs/`, the README, and CONTRIBUTING for the names the PR changes or removes where a subsystem or seam is renamed, moved, or removed, and report any text that no longer matches. Don't ask for new text.
   - New subsystems have a guide; the architecture overview and its diagrams match the new structure; every new document is reachable from the root README's map; exported `domain/` and `application/` code has doc comments with units and defaults.
   - If the PR finishes a milestone or files new work, the Roadmap is updated (CONTRIBUTING §Milestones and the roadmap). An ordinary PR doesn't touch it.
   - Code reads like the surrounding code: same naming, comment density and idioms.
6. **Tests must be able to fail.** Every new or changed test has a `// Fails if <change>.` comment saying how the author broke the code to watch it go red (`testing.md`). A missing comment is a finding. For each comment, trace the change it names through the code to the assertion it would break, and name that assertion. Don't rate a comment as plausible: if you can't complete the trace, that's a finding. Mark the finding confirmed if the trace shows the test would stay green, and suspected if you couldn't finish the trace.
7. **Accessibility** of any UI change: semantics, keyboard, and what a screen reader would announce.
8. **Verify, don't guess.** Mark each finding as **confirmed** (traced in the code) or **suspected**.

## Definition of done

Say in the summary whether the PR meets each of these:

- CI is green (`gh pr checks $ARGUMENTS`).
- Every finding from earlier rounds that has a thread has an answer you accepted, and its thread is resolved. Nits are in the summary only and need no answer.
- Where a test applies, tests assert the success case and the invariants that must hold, and each new or changed test has a `// Fails if` comment naming a change that provably turns it red, traced to the assertion that breaks.

The maintainer's approval is the last step, and you can't give it.

## Posting the review

Post a single review with inline comments:

```
gh api repos/{owner}/{repo}/pulls/$ARGUMENTS/reviews --method POST --input .review-tmp/review-$ARGUMENTS.json
```

```json
{
  "commit_id": "<headRefOid from Setup step 1>",
  "event": "COMMENT",
  "body": "<summary>",
  "comments": [
    { "path": "path/to/file.ts", "line": 42, "side": "RIGHT", "body": "<finding>" }
  ]
}
```

- Set `commit_id` to the commit you reviewed. Without it, GitHub records whatever the head is when the review posts, and the next follow-up round would skip any commits pushed in between.
- `event` must be `COMMENT`. The PR author is the same GitHub account, so APPROVE and REQUEST_CHANGES fail.
- Start the summary body and every inline comment body with `🤖 Claude review:`. The comments post under the maintainer's account, and follow-up mode finds earlier rounds by that prefix.
- Anchor inline comments on lines inside the diff. GitHub rejects the whole review if any comment points outside it. Put findings about other lines in the summary, with `path:line`. Put every [nit] in the summary too, never in an inline comment: a nit's thread would stay unresolved and block the merge script.
- Tag each finding as the review protocol says: **[blocking]**, **[should fix]** or **[nit]**, confirmed or suspected, and **[defect]** when the code is wrong rather than open to improvement. For example: `🤖 Claude review: **[should fix] [defect] confirmed.**`
- For each finding, say what's wrong, give a way to reproduce it (steps, a command, or a test that fails), and suggest a fix. A [defect]'s reproduction is what the author copies into a `fix` issue if it defers the finding, so make it stand on its own.
- Report at most 8 findings, the most important first.
- Write the review JSON to `.review-tmp/review-$ARGUMENTS.json` (see Setup).
- **The summary's first line is exactly** `🤖 Claude review: Verdict: <verdict> at <short headRefOid>`, where the verdict is one of `ready to merge`, `merge after fixes`, or `needs rework`. Scripts read it. The protocol's "Verdict" says when it can be "ready to merge".
- After the verdict line: the findings and the definition-of-done lines only. Don't narrate what you checked. Add anything you couldn't verify by reading.

### A finding only the maintainer can settle

Tag it **[decision]** when the right answer depends on something the issue and the guides don't settle, or on any of the reasons in the review protocol's "When a session stops and asks". Post it in the review like any other finding, then, after the review is posted:

1. Post a question on the PR:
   ```
   gh pr comment $ARGUMENTS --body-file .review-tmp/question-$ARGUMENTS.md
   ```
   Start the body with `🤖 Claude question:`. Say what needs deciding, the options, and which you recommend and why, and link the finding's comment.
2. Add the label: `gh pr edit $ARGUMENTS --add-label needs-decision`.

Don't push commits, edit the branch, or merge. When you're done, tell the user the review URL and the verdict in two or three lines, and the question's URL if you posted one.
