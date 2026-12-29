# Your setup: Git tool, Claude, and the shortcuts shown

Date: 2026-12-29. Topic #170. Shaped with the owner on 2026-12-29, attended,
with mockups (visual companion: `setup-layout.html`, `row-icons.html`). The
choices marked *My call* are the designer's, stated to the owner during the
shaping; the owner can overrule them at the approval.

## 1. Intent

Every pull request row shows the same three branch shortcuts to everyone: copy
the branch name (`b`), copy `git fetch; git switch; git pull` (`c`), and a
"Check out in Sourcetree" link. Not everyone uses Sourcetree, and nothing on
the row starts Claude on a pull request.

The owner wants each person to state their setup once, on their own instance
of the dashboard, and to see only the shortcuts that fit it:

- **Git:** Sourcetree, or the git command line.
- **Claude:** none, Claude Desktop, or Claude Code (the CLI) in a new
  PowerShell tab of Windows Terminal.

And a new Claude shortcut: one click on a pull request starts a Claude
session, in the repository's clone, with a prompt that brings the pull
request's branch in (switch, or a worktree), then runs the owner's review:
`simplify then /ai-skills:sowi-review <PR number>`.

## 2. Decided by the owner, don't reopen

1. (2026-12-29) Claude shortcuts are added. A Claude session starts either in
   Claude Desktop or in a Claude Code session of a new PowerShell tab in the
   Windows Terminal app, as the setup says.
2. (2026-12-29) The session runs `simplify then /ai-skills:sowi-review <PR
   number>`, after switching to the pull request's branch or creating a
   worktree on it, and runs the command in that checkout.
3. (2026-12-29) The setup lives on the admin page, saved by the server (not in
   the browser). **Reversed by the owner the same day:** each browser keeps its
   own, see `2026-12-29-browser-setup-design.md` (§5.2 is gone with it).
4. (2026-12-29) The admin page gets two tabs, "Tracked" and "Your setup"
   (mockup B of `setup-layout.html`), each with its own Save. **Changed by the
   owner on 2026-12-30:** "Your setup" comes first. It is the one the gear opens
   (`#tracked` in the URL opens the other; the dashboard's "Choose what to
   track" link carries it).
5. (2026-12-29) The alternative to Sourcetree is the git command line: the Git
   choice is one or the other.
6. (2026-12-29) One Claude icon per pull request, which opens the session with
   the prompt. No "copy the prompt" button.
7. (2026-12-29) The setup is stored in a separate `setup.json`, beside
   `tracked.json` (approach 1 of §4).

## 3. Goals, non-goals, anti-goals

- **Goal:** a "Your setup" tab of the admin page states the Git tool, the
  Claude target, the Claude prompt and where the clones are; the dashboard's
  rows and keys follow it after a Save.
- **Goal:** one click on a row's Claude icon (or `a`) opens a Claude session
  in the right clone with the prompt filled in; the person presses Enter.
- **Non-goal:** the server running commands. The page links to
  `claude://` and `claude-cli://`, which the operating system hands to Claude;
  nothing on this machine runs a command because the page asked.
- **Non-goal:** running the git command from the page. It stays copy-only.
- **Non-goal:** a copy-the-prompt button (ruling 6).
- **Non-goal:** the setup travelling in the admin page's Export/Import (§5.6).
- **Anti-goal:** registering a URL scheme (`wt://`, `powershell://`) that runs
  what a link carries: any web page could then run commands on the machine.
- **Anti-goal:** a prompt or a link built from untrusted text without
  encoding: a branch name is anyone's text (§5.5).

## 4. Approaches

Where the server keeps the setup (the owner picked 1):

1. **A new `setup.json` beside `tracked.json`**, its own module, a read and a
   save route. Per-machine settings kept apart from the tracked sets, which
   are exported and rewritten by scans and builds. *Picked.*
2. A `setup` block inside `tracked.json`: reuses its save path, but that file
   is rewritten by every scan and build and goes out in the Export, with this
   machine's paths.
3. In `config.js`: no route, but the admin page could not save it (edit a
   file, restart), against ruling 3.

How the Claude session is started (no choice left once the facts were known):
the documented deep links, `claude://code/new?folder=…&q=…` (Desktop) and
`claude-cli://open?cwd=…&q=…` (Claude Code). A server endpoint spawning
`wt.exe new-tab pwsh …` was considered and turned down: it is a route that runs
commands, and the CLI link already opens Windows Terminal on Windows.

## 5. Design

### 5.1 The setup

| Field | Values | Default (no `setup.json` yet) |
|---|---|---|
| `git` | `"cli"` or `"sourcetree"` | `"cli"` |
| `claude` | `"none"`, `"desktop"` or `"cli"` | `"none"` |
| `prompt` | text, `{branch}` and `{pullRequest}` filled in | §5.4's default |
| `clonesFolder` | an absolute path, or `""` | `""` |
| `clonePaths` | `{ <repository>: <absolute path> }` | `{}` |

*My call:* the defaults keep today's row without the Sourcetree link: someone
who uses Sourcetree ticks it once. That holds for an upgrade too: the link goes
until Sourcetree is chosen, and the changelog entry says so. *My call:* the placeholders are
`{branch}` and `{pullRequest}` (braces: `<PR number>` reads like HTML and the
owner's own commands use `<…>` for arguments).

The clone of a repository is `clonePaths[repository]` when set, else
`clonesFolder` joined with the repository's name (its slug, as the tracked set
names it), else none. The join uses the folder's own separator (`\` when the
folder holds one and no `/`, else `/`), once: a folder typed with a trailing
separator (`C:\dev\`, `/`, and either kind after a drive: `C:/dev\`) does not
double it. A repository with no clone gets
no Claude icon.

For a pull request, that name is the slug in its destination repository's
`full_name` (`workspace/slug`), not `repository.name`, which is Bitbucket's
display name and may differ from the slug. `clonePaths` is read by own
property only (`Object.hasOwn`): `constructor` and `__proto__` are repository
names like any other (#105); it is built with `Object.fromEntries` or a Map,
since assigning `result['__proto__']` stores nothing.

A path is **valid** when it is absolute (`/…`, `X:\…` or `X:/…`), is not a
network path (two leading separators, `/` or `\` in any mix), has no `..`
segment and holds no control, format, bidirectional or invisible character
(`\p{C}`, `\p{Default_Ignorable_Code_Point}`): Claude Code refuses the others in a link.
Whether the folder exists is not checked: Claude says it.

### 5.2 The server

- `setup.mjs`, a `createSetup({ document, log })` factory like tracked.mjs:
  reads `setup.json` (missing: the defaults, nothing written until a Save),
  validates, writes through `durable-file.mjs`, one Save at a time (queued, as
  tracked.mjs does: two writes at once would share the temporary file). In
  fixture mode the document is memory, as tracked.mjs does, starting from the
  defaults.
- The file is read once, at the start, and never stops it, unlike
  `tracked.json`: it holds preferences. A file that cannot be read or is not a
  JSON object gives the defaults; a field missing or invalid gives that field's
  default, an invalid `clonePaths` entry is left out, an unknown field is
  ignored. Each is logged, but for a missing field: PR 2 reads the file PR 1
  wrote. The file is left as it is until the next Save, which replaces it whole.
- `GET /api/setup`: the setup. `PUT /api/setup`: replaces it whole, behind
  `writeGuards` (JSON, the page's build, 100 kB). Validation refuses with a 400
  naming the field: a body that is not an object, an unknown or a missing key,
  a `git` or `claude` value outside its list, a `prompt` blank or over 4,000
  characters, a path that is not valid (§5.1; `clonesFolder` may be `""`, a
  `clonePaths` value may not: the page leaves an emptied override out), a
  `clonePaths` name that `isRepositoryName` refuses. *My call:* a `clonePaths`
  name need not be tracked: untracking a repository should not lose its path.
- `setup.json*` is git-ignored (the temporary file of a write too) and never
  served (CLAUDE.md, pitfall 1).
- A test of each refusal; a test in server.test.mjs.
- The documents that describe what this changes, in the PR that changes it:
  PRD.md (7.3 the file, 7.5 the routes, F2.8 the keys, F2.11 the row's actions,
  the CSRF paragraph's list of the routes that change the server's state, NFR-SEC9,
  which says every name of a write's body is matched against the catalogue:
  `clonePaths` names are matched against the repository-name pattern only, and
  reach no Atlassian URL), CLAUDE.md ("Where things are", the write routes'
  rule in "Add or change an endpoint", pitfall 1), README.md (the help).

### 5.3 The admin page

- Two tabs (ruling 4): "Tracked" (today's page: toolbar, the two columns, its
  footer) and "Your setup". A tab is a `role="tablist"` of two buttons;
  `#setup` in the URL opens the second tab (the gear still opens Tracked), and
  choosing a tab replaces the hash, so a reload keeps it (no history entry).
  The tabs follow the ARIA pattern: `aria-selected`, `aria-controls`, ← and →
  between them, each panel a `role="tabpanel"` (pitfall 16).
- The page's title, its heading and the gear's label no longer name the
  tracked lists only: "Administration", as in mockup B.
- "Your setup", mockup B:
  - **Git**: two radios, "Git command line" and "Sourcetree".
  - **Claude**: three radios, "None", "Claude Desktop", "Claude Code (opens in
    Windows Terminal on Windows)"; the prompt in a textarea, with a line naming
    the placeholders. The prompt and the clones are shown whatever the choice
    (*My call*: a choice of None keeps them for later).
  - **Clones**: the folder; then one line per tracked repository with the path
    it resolves to and an override box (empty: the folder's path).
  - The tab reads `GET /api/setup` and `GET /api/tracked`, not the catalogue: it
    works while the catalogue is being read or cannot be (an Atlassian pause, a
    503). Its clone lines are the repositories tracked on the server, not the
    ticks of the other tab not saved yet; they are read again after a Tracked
    Save that stays on the page. A failed read of the setup shows an error and
    no form: a Save over it would replace the setup with the defaults. A failed
    read of the tracked set shows an error in place of the clone lines.
  - The draft starts from the whole `clonePaths` read, and a line edits its own
    entry only: the paths of repositories no longer tracked, or not listed after
    a failed read, are sent back as they were.
  - Its own footer: the unsaved summary, Discard, Save. Save writes the setup
    and goes back to the dashboard as the Tracked Save does (the confirmation
    left in sessionStorage), *My call*.
- Unsaved changes of one tab survive a switch to the other; leaving the page
  with either tab unsaved warns (today's `beforeunload` checks the Tracked
  draft only: it checks both). *My call:* a Save goes back to the dashboard
  only when the other tab has no unsaved change; otherwise the page stays,
  shows the confirmation in place, and the other tab keeps its draft. Each tab
  has its own message region: today's `#adminMessage` belongs to Tracked, whose
  ticks and catalogue reads clear it.
  A Setup Save also stays while a scan or an import runs in the Tracked tab:
  the page drives them, and leaving would stop them without a word.
  A Tracked Save that stays (new: today it always leaves) takes the answer as
  the saved set, unlocks the controls, and reads the catalogue again (cached,
  joined with the tracked set at each answer), so the footer and the "Not
  found" note follow.

### 5.4 The dashboard row and keys

- **Git `cli`**: copy branch (`b`), copy the command (`c`), as today; no
  Sourcetree link.
- **Git `sourcetree`**: copy branch (`b`), the Sourcetree link (`c` opens it);
  no copy-command button.
- **Claude `desktop` or `cli`**, the repository having a clone and the branch a
  plain name (§5.5): after the
  branch actions, one Claude icon (ruling 6), key `a`. Font Awesome 5.15 has no
  Claude logo: an asterisk (`fa-asterisk`) in a new colour token, both themes
  (pitfall 15). Its tooltip: "Open in Claude Desktop: <the prompt>" or "Open in
  Claude Code: <the prompt>". Its `aria-label`: "Open pull request 412 in Claude
  Code" (or Desktop): a prompt of several lines is no name for a link.
  - Desktop: `claude://code/new?folder=<clone>&q=<prompt>`.
  - CLI: `claude-cli://open?cwd=<clone>&q=<prompt>`.
  - Values through `encodeURIComponent`, as `sourcetreeUrl` does.
- A key whose icon the setup hides does nothing.
- The setup is read at the page's load (`GET /api/setup` through `apiFetch`),
  before the first render of the tree; a failed read renders with the
  defaults and logs to the console. *My call:* not read again on the periodic
  refresh: a Save returns to the dashboard, which reloads it.
- The default prompt:

  ```
  Fetch the branch `{branch}` from origin. If this clone has no uncommitted
  changes, switch to it and pull; otherwise create a git worktree on it.
  Then, in that checkout, run: simplify then /ai-skills:sowi-review {pullRequest}
  ```

  `{pullRequest}` is the pull request's Bitbucket id (the clone names the
  repository); `{branch}` its source branch.
- A pull request from a fork gets no Claude icon (*My call*): its branch is not
  on the clone's `origin`. A fork is a source `full_name` other than the
  destination's, or none (a fork deleted); its `name` may be the same. The
  fixtures hold no live fork, which the tests cover, not the browser; they hold
  a deleted one, `products.web.common` #612 (#173), so its missing icon shows in
  the browser too. A live fork's row keeps the copy-branch button and, with
  Sourcetree, the Sourcetree link pointing at the fork, as today; a deleted
  fork's keeps the copy-branch button alone (ruling 21). (Changed on 2026-12-29,
  with #173's plan review.)
- The help (README.md) says which keys exist with which setup, and that the
  Claude Code link works once a message was sent in an interactive Claude Code
  session (it registers `claude-cli://` then), and that `setup.json` is copied by
  hand to another machine, the Export leaving it out, before the server starts
  there (it is read at the start only). It also says why a pull request has no
  Claude icon: no clone known, a fork, or an unusual branch name.

### 5.5 Untrusted text

A branch name is anyone's text, and it goes into a prompt that Claude acts on.
The link fills the prompt in without sending it: the person reads it before
pressing Enter. The default prompt puts the name in backticks.

Backticks do not hold every name: git allows a backtick, `$(…)`, `;`, `|`, a
no-break space and bidirectional characters in one, so a name could close the
quote, read as a sentence, or run a command in the shell Claude pastes it in.
The Claude icon is shown only for a **plain** name: letters, digits, marks and
`. _ / - # + @ = ,`, not starting with `-` nor `@`, and no character drawn as
nothing (variation selectors, Hangul fillers: marks and letters to Unicode, a
text the person cannot see before Enter):
`/^(?![-@])(?!.*\p{Default_Ignorable_Code_Point})[\p{L}\p{N}\p{M}._\/#+@=,-]+$/u`,
with a test per class refused.
Any other branch gets no Claude icon, as `switchCommand` gives no command to a
name no quoting carries. The prompt is filled in one pass with a replacer
function: a branch named `x{pullRequest}` or `a$&b` is not substituted again.
Braces of any other word stay as typed.

The link's
values are URL-encoded; the tooltip and `aria-label` go through `escapeHtml`
(pitfall 2). The clone path and the prompt are the user's own text, from
their setup.

### 5.6 Export and Import

*My call:* the setup is not in the admin page's Export, and Import never
touches it: it holds this machine's paths and one person's choices.

## 6. Constraints

- The documented limits of a link's prompt: 5,000 characters for
  `claude-cli://` (`q`), 14,000 for `claude://`. A filled-in prompt over 5,000
  characters gets no Claude icon (a branch name is short; the template is
  capped at 4,000).
- `claude-cli://` is registered only once a message was sent in an interactive
  Claude Code session (starting one is not enough); on Windows it opens Windows
  Terminal first, then PowerShell, then cmd.exe. The documentation says "a new
  terminal window opens" and names neither tabs nor the shell: the owner checks
  on Windows whether it is a PowerShell tab (ruling 1), and Windows Terminal's
  "New instance behavior" setting if it is not.
- `claude-cli://` refuses a `cwd` that is a network path, has a `..` segment or
  holds invisible or bidirectional characters (§5.1's valid path).
- Claude Desktop asks to confirm a folder that came from a link, every time.
- Server modules never read config.js; the factory takes its document and log.
- The CSP: the Claude link is an `<a href>` like the Sourcetree link; no inline
  handler.

## 7. Left to the builder

- The module layout of the page side (a `setup-model.js` for the pure parts:
  clone resolution, prompt filling, links; or functions in copy-branch.js).
- The markup and CSS class names of the tabs and the form.
- How the page passes the setup to app-render.js (the render stays pure).

## Delivery

1. PR 1, `claude/user-setup`: `setup.json` and its routes, the admin page's
   tabs and the "Your setup" tab with the Git choice, the rows and keys
   following it.
2. PR 2, stacked on PR 1: the Claude fields (target, prompt, clones), the
   Claude icon and `a`, the help.

## Rulings

1. to 7.: §2, decided by the owner during the shaping.
8. (2026-12-29) The owner approved the design with its *My call* choices, and asked for the rest of the topic to run unattended.

Taken by the spec review, unattended (2026-12-29):

9. The Claude icon is shown only for a plain branch name (§5.5), because git allows names that close the backticks or run a command. Cost if wrong: a pull request with an unusual branch name has no icon; the pattern is one line.
10. Network paths (`\\server\…`, `\\wsl$\…`) are refused as clones, because `claude-cli://` refuses them. Cost if wrong: a clone on a share can't be used with Claude Desktop, which documents no such limit.
11. An invalid `setup.json` never stops the start: the defaults, field by field, and a log line. Cost if wrong: a hand edit gone wrong is replaced by the next Save.
12. The clone of a pull request is found by the slug of its destination's `full_name`, not by `repository.name`. Cost if wrong: none seen; the two are equal in the fixtures.
13. A Setup Save stays on the page while a scan or an import runs in the other tab. Cost if wrong: one more click to go back.
14. The Claude link's `aria-label` is short and the prompt only in the tooltip, changing one *My call* text of §5.4. Cost if wrong: one string.

Taken by the plan review of PR 1, unattended (2026-12-29):

15. A Save that stays on the page shows its usual confirmation, without saying why it stayed, and a tab with unsaved changes carries no mark. Cost if wrong: someone wonders why the page stayed; one sentence, or a dot on the tab.
16. A setup that cannot be read shows "Could not read your setup. Reload the page to try again.", with no retry button. Cost if wrong: one button.
17. Each Git radio has a hint, in the mockup's grey: "(copies the command that fetches, switches and pulls)" and "(shows the "Check out in Sourcetree" link)". Cost if wrong: two strings.
18. A tracked name the catalogue lacks counts as an unsaved change of Tracked, as today, so a Setup Save then stays on the page. Cost if wrong: one more click until Tracked is saved.
19. A pull request whose source repository is null (a deleted fork, §5.4) is an issue of its own, #173, before PR 2: it breaks the whole selection already in 4.1.0. Cost if wrong: one more small PR.

Taken by the plan review of PR 1a, unattended (2026-12-29):

20. A pull request from a deleted fork goes in its destination repository's block, and nothing stacks on its branch, whatever its name; a live fork's stays where it is today (#127). Cost if wrong: two small functions of app-render.js.
21. Its row has no SYNC badge at all (the "Not checked" filter finds it), and keeps the button copying the branch name, without the fetch command. Cost if wrong: one badge, one button.
22. Nothing on the row says why it has fewer parts; one line of the help does. A "from fork" marker is #127's. Cost if wrong: someone wonders until they open the help; one marker.

Taken by the plan review of PR 2, unattended (2026-12-29):

23. A path box drops the spaces around a path and one pair of `"` around it (Windows' "Copy as path"). Cost if wrong: one line.
24. A path that is not valid is marked (the error border, "not a valid path" on its line), Save stays enabled and shows the server's refusal. Cost if wrong: a click that only says why; disabling Save is one condition.
25. The prompt, the clones folder and the repositories' lines have a hint each, as the Git radios do (ruling 17). Cost if wrong: three strings.
26. A held `a` opens one session; `b` and `c` stay as they are. Cost if wrong: one line.
27. The Claude icon has its own colour at rest, `#B5532F` light and `#E08A6A` dark (the mockup's `#C96442` misses 4.5:1 on white), with a thin line before it. Cost if wrong: two tokens, one rule.
28. No button puts the default prompt back: the help quotes it. Cost if wrong: one button.

## For the release

Released in 4.2.0 (2026-12-29). The changelog entry's text for PR 1:

* The admin page has two tabs, "Tracked" and "Your setup", each with its own Save. "Your setup" says which Git tool you use, Sourcetree or the git command line: each pull request shows the copy-command button or the "Check out in Sourcetree" link, not both, and `c` follows. It is kept in `setup.json` (git-ignored), which the Export leaves out (#171)
* Upgrading from 4.1: the Sourcetree link is gone until you choose Sourcetree in the admin page's "Your setup" tab

For PR 1a:

* A pull request whose fork was deleted no longer makes its whole selection fail: it is shown under its destination repository, without commit counts, SYNC status, command nor Sourcetree link (#173)

For PR 2:

* One click on a pull request, or `a`, opens a Claude session in your clone of its repository, in Claude Desktop or Claude Code, with a prompt that brings the branch in and reviews it: you read it, then press Enter. Choose Claude, the prompt and the folder of your clones in the admin page's "Your setup" tab; without them nothing changes (#172)

## Progress

- 2026-12-29 Shape done: this spec, approved by the owner; the rest of the topic runs unattended (the owner's words: "approved, proceed on this topic unattended").
- 2026-12-29 Spec reviewed: 15 findings (0 critical, 7 important, 8 minor), all applied here; rulings 9 to 14. Scoped re-review of the changes: 7 more (1 important, 6 minor), applied.
- 2026-12-29 PR 1 (#171): Plan written, `docs/superpowers/plans/2026-12-29-user-setup-pr1.md`, rehearsed in a throwaway clone (633 tests, 631 pass, 2 skipped; baseline 619, 617, 2). Its Decisions wait for the plan review.
- 2026-12-29 PR 1 (#171): Plan reviewed: 5 findings (0 critical, 2 important, 3 minor), applied; its Decisions ruled (rulings 15 to 18), the null source repository filed as #173 (ruling 19). Scoped re-review of the changes: 3 more, minor, applied.
- 2026-12-29 PR 1 (#171): Built, the plan's 8 tasks (633 tests, 631 pass, 0 fail, 2 skipped; browser 46/46 in each theme).
- 2026-12-29 PR 1 (#171): Simplified (1e07053), then PR reviewed: 3 findings, minor, and 1 more by the scoped re-review, all fixed (6569294 and this line's commit); no new ruling. 633 tests, 631 pass, 0 fail, 2 skipped; browser 46/46 in each theme.
- 2026-12-29 PR 1 (#171): Security reviewed: no finding, no new ruling; 633 tests, 631 pass, 0 fail, 2 skipped. It waits for the owner's merge; #173 comes next, stacked on it, then PR 2.
- 2026-12-29 PR 1a (#173): Plan written, `docs/superpowers/plans/2026-12-29-null-source-repository.md`, rehearsed in a throwaway clone (640 tests, 638 pass, 0 fail, 2 skipped; baseline 633, 631, 0, 2). Its Decisions wait for the plan review.
- 2026-12-29 PR 1a (#173): Plan reviewed: 4 findings (0 critical, 0 important, 4 minor), applied and rehearsed (640 tests, 638 pass, 0 fail, 2 skipped; browser 15/15 in each theme); its Decisions ruled (rulings 20 to 22), but for the live fork `master` to `master`, the owner's (#127). Scoped re-review of the changes: 2 more, minor, applied (§5.4 among them).
- 2026-12-29 PR 1a (#173): Built, the plan's 3 tasks (640 tests, 638 pass, 0 fail, 2 skipped; browser 15/15 in each theme). No departure from the plan in the code.
- 2026-12-29 PR 1a (#173): Simplified (9c3b692), then PR reviewed: 2 findings, minor, wording, fixed (07401cc); scoped re-review: none; no new ruling. 640 tests, 638 pass, 0 fail, 2 skipped; browser 15/15 in each theme.
- 2026-12-29 PR 1a (#173): Security reviewed: no finding, no new ruling; 640 tests, 638 pass, 0 fail, 2 skipped. It waits for the owner's merge, after #174; PR 2 comes next, stacked on it.
- 2026-12-29 PR 2 (#172): Plan written, `docs/superpowers/plans/2026-12-29-user-setup-claude.md`, rehearsed in a throwaway clone (661 tests, 659 pass, 0 fail, 2 skipped; baseline 640, 638, 0, 2; browser 36/36 in each theme). Its open Decisions (8 to 13) wait for the plan review.
- 2026-12-29 PR 2 (#172): Plan reviewed: 5 findings (0 critical, 0 important, 5 minor), 4 applied, 1 an open minor of the plan; its Decisions ruled (rulings 23 to 28). Scoped re-review of the changes: 3 more, minor, applied. 661 tests, 659 pass, 0 fail, 2 skipped on the rehearsal with them; browser 36/36 in each theme before them (comments and documents only since).
- 2026-12-29 PR 2 (#172): Built, the plan's 6 tasks (661 tests, 659 pass, 0 fail, 2 skipped; browser 36/36 in each theme). No departure from the plan in the code.
- 2026-12-29 PR 2 (#172): Simplified (89de615), then PR reviewed, the whole stack included: 2 findings, minor, in the help, fixed (eabac30); scoped re-review: 1 optional minor, applied; no new ruling. 661 tests, 659 pass, 0 fail, 2 skipped; browser 36/36 in each theme.
- 2026-12-29 PR 2 (#172): Security reviewed: nothing critical nor important; §5.5's plain name does not start with `@` either, and the help's Network access names the setup (edec552); scoped re-review: nothing to change. 661 tests, 659 pass, 0 fail, 2 skipped; browser 36/36 in each theme. The whole topic is built and reviewed: #174, #175 and #176 wait for the owner's merge, in that order.
- 2026-12-29 Merged (#174 1555c40, #175 7ced21e, #176 8f5af09) and released in 4.2.0.
