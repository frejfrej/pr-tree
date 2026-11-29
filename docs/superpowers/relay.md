# Relay: standing rules for pr-tree

Every session started from a handoff prompt reads this file first. It holds what each prompt would otherwise repeat. The prompt holds only its leg: what it does, where things stand, the owner's rulings, what it may do, and when it is done. Where the prompt and this file differ, the prompt wins.

## Workspace

- The default branch is `master`. Branches are `claude/<topic>`; pull requests go to `master`; stacked PRs are common.
- Work in a worktree, never by switching the main checkout (`/Users/frej/Sites/pr-tree`): the owner's fixture server on port 3000 runs from it.
  ```bash
  cd /Users/frej/Sites/pr-tree && git fetch origin
  git worktree add --no-track .claude/worktrees/<branch> -b claude/<branch> origin/master
  cd .claude/worktrees/<branch> && npm ci          # never npm install
  ```
- `config.js` (credentials) is git-ignored: copy it into a worktree only when the work calls Atlassian. Fixture mode needs none.
- Never `git add` `config.js`, `config.js.test` or `.claude/`; add files by name.
- `.gitignore`, `cache.mjs`, `index.mjs`, `package-lock.json` and `public/multi-select.js` are CRLF: edit them with tools that keep the line endings, and restore CRLF after npm rewrites the lock file.
- In a worktree-isolated session, run git commands one per Bash call (compound commands naming git are refused).
- Ports: 3000 is the owner's instance, 3100 the fixture server (`.claude/launch.json`), 3101 a second instance for checks. Never stop or reuse 3000.

## Tests and figures

- `npm test` runs every `test/*.test.mjs` (`node:test`, no DOM, no test dependency); `npm run test:coverage` is the same with coverage. A new source directory needs an include pattern in `package.json`'s coverage script.
- The repo has no CI and no Makefile: the local run is the only gate. Report the test count from the run, not from memory.
- UI changes: check them in the browser on `npm run start:fixtures` (SECOLLAB has the real volumes and the 24-deep stack), in both themes, and every filter after a change to the filters.
- Never load SYNC on SECOLLAB against Atlassian with old code (it hung the server); SYNC checks use OSLC on a second instance.
- A conflict-rule change bumps `conflictRuleVersion` (CLAUDE.md, pitfall 7).
- Release is done only when the owner asks: bump `version` and `releaseDate` in package.json, a changelog entry in README.md, a PRD.md line for a feature; then a `docs: version X.Y.Z` commit, an annotated tag `X.Y.Z` ("Version X.Y.Z") and a GitHub release marked Latest.

## Commits, PRs, issues

- Attribution: always. All 36 non-merge commits of the last 40 end with `Co-Authored-By:`; the 4 without are GitHub merge commits. PR bodies end with the "Generated with Claude Code" line. Use the lines the session's attribution reminder gives.
- Commit messages are `type: description` (`fix:`, `feat:`, `refactor:`, `docs:`, `test:`). Merges are merge commits.
- Stacked PRs: retarget the next PR to `master` before merging the current one, and check that `origin/master` moved after each merge. Never `gh pr merge` without a PR number.
- Closing comments count: check them, not only an issue's state, before calling it done.

## Only the owner

- Merging a PR and releasing a version, unless the prompt says the owner asked.
- Anything that reads `config.js` to call Bitbucket or Jira in a way the fixtures cannot stand in for: hand the owner the command.
- Deleting a remote branch (`git push origin --delete` was refused once): leave it and say so.
- (to confirm: may a session that runs overnight or unattended merge its own PRs, or open them only? The 2026-09-10 note says open them, never merge.)

## Usage

- Never go past 95% of the 5-hour or the weekly limit (`bash ~/.claude/skills/topic/usage.sh` reads both).
- Opus subagents can hit the session limit and stop all agents at once: fall back to Sonnet. Sonnet for small re-reviews, Opus for the conflict rule and the final review. Resume a stopped agent with `SendMessage` after the reset.

## The owner checks

- A UI change comes with mockups to choose from (lettered, or numbered); the owner picks one. Questions come with a recommended option.
- Never re-suggest what the owner declined: the merge-next hint, retarget warning, age signals, notifications, per-person waiting counts, copy as Markdown (#112 to #115, #120, #121), the changed-since-last-visit markers (#116), the per-row "why highlighted" reason.
- Unattended: decide alone from the UX standpoint, record each decision in the spec ("Decided in an autonomous session, without a review round"), and end with a concise list of every deviation.

## Records

- Specs here carry no Progress section. The record is the plan's `## Status` (`docs/superpowers/plans/<date>-<topic>.md`): the `- [ ]` steps ticked as they are done, then dated **Done** (each item with its commits), **Remains**, **Open minors (not planned)**, **By design**. The PR body carries the same Status. Update both in the commit that finishes a step, a review or a deferral.
- A change to a spec after the owner's ruling is added to the spec as "Changed on <date>".
- The build's ledger: `<worktree>/.superpowers/sdd/<date>-<name>/progress.md` (the directory exists, gitignored).
- The memory note of the piece of work in the pr-tree project memory (one `<topic>-<date>.md` per change, a line in its `MEMORY.md`).
- Work run with `/topic`: also the topic issue's dashboard, never a comment.
