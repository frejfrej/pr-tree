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
   the browser).
4. (2026-12-29) The admin page gets two tabs, "Tracked" and "Your setup"
   (mockup B of `setup-layout.html`), each with its own Save.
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

| Field | Values | Default (a new install) |
|---|---|---|
| `git` | `"cli"` or `"sourcetree"` | `"cli"` |
| `claude` | `"none"`, `"desktop"` or `"cli"` | `"none"` |
| `prompt` | text, `{branch}` and `{pullRequest}` filled in | §5.4's default |
| `clonesFolder` | an absolute path, or `""` | `""` |
| `clonePaths` | `{ <repository>: <absolute path> }` | `{}` |

*My call:* the defaults keep today's row without the Sourcetree link: someone
who uses Sourcetree ticks it once. *My call:* the placeholders are
`{branch}` and `{pullRequest}` (braces: `<PR number>` reads like HTML and the
owner's own commands use `<…>` for arguments).

The clone of a repository is `clonePaths[repository]` when set, else
`clonesFolder` joined with the repository's name (its slug, as the tracked set
names it), else none. The join uses the folder's own separator (`\` when the
folder holds one and no `/`, else `/`). A repository with no clone gets no
Claude icon.

### 5.2 The server

- `setup.mjs`, a `createSetup({ document, log })` factory like tracked.mjs:
  reads `setup.json` (missing: the defaults, nothing written until a Save),
  validates, writes through `durable-file.mjs`. In fixture mode the document is
  memory, as tracked.mjs does, starting from the defaults.
- `GET /api/setup`: the setup. `PUT /api/setup`: replaces it whole, behind
  `writeGuards` (JSON, the page's build, 100 kB). Validation refuses with a 400
  naming the field: an unknown key, a `git` or `claude` value outside its list,
  a `prompt` empty or over 4,000 characters, a path that is not absolute
  (`/…`, `X:\…`, `\\…`) or holds a control character, a `clonePaths` name that
  `isRepositoryName` refuses. *My call:* a `clonePaths` name need not be
  tracked: untracking a repository should not lose its path.
- `setup.json` is git-ignored and never served (CLAUDE.md, pitfall 1).
- A test of each refusal; a test in server.test.mjs; PRD.md section 7.5.

### 5.3 The admin page

- Two tabs (ruling 4): "Tracked" (today's page: toolbar, the two columns, its
  footer) and "Your setup". A tab is a `role="tablist"` of two buttons;
  `#setup` in the URL opens the second tab (the gear still opens Tracked).
- "Your setup", mockup B:
  - **Git**: two radios, "Git command line" and "Sourcetree".
  - **Claude**: three radios, "None", "Claude Desktop", "Claude Code (opens in
    Windows Terminal on Windows)"; the prompt in a textarea, with a line naming
    the placeholders. The prompt and the clones are shown whatever the choice
    (*My call*: a choice of None keeps them for later).
  - **Clones**: the folder; then one line per tracked repository with the path
    it resolves to and an override box (empty: the folder's path).
  - Its own footer: the unsaved summary, Discard, Save. Save writes the setup
    and goes back to the dashboard as the Tracked Save does (the confirmation
    left in sessionStorage), *My call*.
- Unsaved changes of one tab survive a switch to the other; leaving the page
  with either tab unsaved warns (today's `beforeunload` checks the Tracked
  draft only: it checks both). *My call:* a Save goes back to the dashboard
  only when the other tab has no unsaved change; otherwise the page stays,
  shows the confirmation in place, and the other tab keeps its draft.

### 5.4 The dashboard row and keys

- **Git `cli`**: copy branch (`b`), copy the command (`c`), as today; no
  Sourcetree link.
- **Git `sourcetree`**: copy branch (`b`), the Sourcetree link (`c` opens it);
  no copy-command button.
- **Claude `desktop` or `cli`**, the repository having a clone: after the
  branch actions, one Claude icon (ruling 6), key `a`. Font Awesome 5.15 has no
  Claude logo: an asterisk (`fa-asterisk`) in a new colour token, both themes
  (pitfall 15). Its `aria-label` and tooltip: "Open in Claude Desktop: <the
  prompt>" or "Open in Claude Code: <the prompt>".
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
  on the clone's `origin`. It keeps the copy-branch button and, with
  Sourcetree, the Sourcetree link pointing at the fork, as today.
- The help (README.md) says which keys exist with which setup, and that the
  Claude Code link works once Claude Code has run one interactive session (it
  registers `claude-cli://` then).

### 5.5 Untrusted text

A branch name is anyone's text, and it goes into a prompt that Claude acts on.
The link fills the prompt in without sending it: the person reads it before
pressing Enter. The default prompt puts the name in backticks. The link's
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
- `claude-cli://` is registered only after Claude Code has run an interactive
  session; on Windows it opens Windows Terminal first, then PowerShell, then
  cmd.exe. Whether it opens a new tab or a new window is not documented: the
  owner checks it on Windows (Windows Terminal's "New instance behavior").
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

## Progress

- 2026-12-29 Shape done: this spec, approved by the owner; the rest of the topic runs unattended (the owner's words: "approved, proceed on this topic unattended").
