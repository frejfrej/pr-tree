# Select Repositories and Jira Projects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PR 2 of topic #157 (sub-issue #159): the dashboard shows a selection of tracked repositories and Jira projects instead of a project. The tracked set lives in `tracked.json` (built from `projects.js` at the first start). The page chooses the selection in one banner panel and carries it in the URL. A repository not selected is not fetched.

**Architecture:** `tracked.mjs` owns `tracked.json`: the tracked sets read at start, the mappings grown by the builds, the validation of the names a request carries. `project-assembly.mjs` owns the issue-key rule. PR 1's build becomes the selection build (`buildSelectionData`): it reads its repositories through the cache entries, in parallel under a limiter, with the Jira part grouped per selection. `cache.mjs` keeps one entry per selection, capped by its repository entries, never kept past them. The fixtures generate one world of everything tracked, and a selection is a slice of it. The page gets a pure module (`selection.js`: URL forms, linked ticks, names) and a panel component (`selection-panel.js`); `app.js` loads a selection where it loaded a project.

**Tech Stack:** Node.js 20.11+ ES modules, Express 5, node-cache 5, built-in `fetch`, `node:test`; vanilla ES modules in `public/`, no build step.

**Spec:** `docs/superpowers/specs/2026-12-05-repositories-instead-of-projects-design.md`: §1 to §5, §6.3, §6.4, §6.5 (with its "Changed on 2026-12-05 (owner, mockups)" passage), §6.7, §6.9 (PR 2), §7, §10, §11, §12. Read them before any task; § numbers below are the spec's. §6.6 is PR 3's: this plan keeps it possible (`addMappings` takes any repository, `tracked.json` keeps fields it does not know, the 404 path refetches `/api/tracked`) without building it.

**Chosen design** (the owner, 2026-12-05; reference page `.superpowers/brainstorm/42985-1796453621/content/selection-final-v3.html` in this worktree, served by the brainstorming companion or opened as a file):
- One button in the banner, where the project select was, reading for example `3 of 6 repositories · All 3 Jira projects`. It opens one panel with a search box over both lists, the two lists side by side ("Repositories" with each repository's Jira projects in grey, "Jira projects"), and a footer with "Clear all" on the left, "Cancel" and "Apply" on the right. There is no "Select all" and no per-column "All · None".
- Ticking a repository ticks the tracked Jira projects its mapping names. Unticking it unticks those no other ticked repository maps to. Ticking a Jira project ticks every tracked repository whose mapping names it ("vice versa", one step: those repositories tick no further Jira project). Unticking a Jira project unticks nothing else. The items a tick changed besides the one clicked are highlighted until the next tick.
- Apply applies the edit (one history entry, one load). Cancel, Escape, a click outside or the button closes the panel and drops the edit.
- Nothing ticked: the main pane says "Choose repositories or Jira projects to display their pull requests", with no button.
- Tab title and messages: the repository's name when one is ticked, "All repositories" when every repository is ticked, else "N repositories". With no repository: the Jira project's key, or "N Jira projects". Nothing ticked: the app name alone.

**Baseline** (088ed48, 2026-12-05): `npm test` 497 tests, 495 pass, 2 skipped (shells not installed), 0 fail. Filter pass: see "Baseline measurement" at the end (fixture server `PORT=3101`, `?project=SECOLLAB`, 112 pull-request rows, headless Chrome over CDP, 40 clicks, three runs). After Task 6 the same 112 rows are the selection `?repository=products.secollab&repository=products.secollab.client&repository=products.secollab.packaging&repository=products.web.oslc&jira=PRDOSLC&jira=SECOLLAB&jira=WEBCMN`, measured with the snippet of PR 1's plan ("Baseline"), the URL changed.

## Global Constraints

- `cache.mjs`, `index.mjs`, `.gitignore`, `package-lock.json` and `public/multi-select.js` are CRLF (pitfall 17); `cache.mjs` has no newline after its last `}`. After each edit: `grep -c $'\r$' <file>` equals `wc -l < <file>`, and `git diff --stat <file>` counts only the lines meant. `public/multi-select.js` is not touched by this plan.
- Every Atlassian request goes through the injected `fetch` (`atlassianFetch`); a tolerant fetcher rethrows `RateLimitError` (pitfall 3). No command reads `config.js` to call Bitbucket or Jira.
- A repository or Jira project name from a request reaches an Atlassian URL only after an exact match against the tracked set (anti-goal; #105: a `Set`, so `constructor` and `__proto__` are names like any other). The names of `tracked.json` match `^(?!\.\.?$)[A-Za-z0-9._-]+$` (repository: never `.` or `..`) and `^[A-Z][A-Z0-9_]*$` (Jira project key), or the file is invalid.
- Bitbucket and Jira names reach the page as text: DOM nodes and `textContent`, or `escapeHtml` (pitfall 2, NFR-SEC7). The panel's markup has no inline style, script or handler (pitfall 14, CSP).
- Colours are tokens in both `:root` and `:root[data-theme="dark"]` (pitfall 15); text on `--primary-color` is `--on-accent-text`.
- Each control is named by its visible text or label, each icon is `aria-hidden` (pitfall 16); no `outline: none`.
- Values from the spec: `tracked.json` shape `{ version: 1, repositories, jiraProjects, mappings: { <repository>: { jiraProjects, updatedAt? } } }` (§6.3); key boundary `(?<![A-Za-z0-9])`, keys escaped, case-insensitive, upper-cased (§6.3); routes `GET /api/tracked`, `GET /api/pull-requests?repository=…&jira=…`, `GET /api/sync-statuses?repository=…` (§6.4); 404 body `{ error: 'Not tracked', name }`, 400 when no name (§6.4); selection entry 120 s, 30 s when partial, never past its first repository entry, `keep: false` when that entry expired during the build, no floor (§6.1, §6.4); `mappings` on a copy of each answer, outside the hash (§6.4); URL: bare = everything tracked, explicit lists, nothing = `?repository=` (§6.5); localStorage `prTree.collapsed` (§6.5).
- Fixture mode never reads nor writes `tracked.json` (§6.3).
- No version, no changelog entry (Decision 15).
- Commits `type: description (#159)`, ending with the `Co-Authored-By:` line the session's attribution reminder gives (relay.md); files added by name; in this worktree one git command per Bash call. `npm test` passes before every commit.

## Review Focus

- Two builds growing the mappings at once (two tabs' first loads), and a hand edit of `tracked.json` saved meanwhile: both additions reach the file, none is lost, the hand edit stays. Test in Task 1.
- A name in the URL that is not tracked: `constructor`, `__proto__`, `../x`, `SECOLLAB) OR (1=1`, an empty value, the same name twice. A 404 or a 400, or the name taken once; never in an Atlassian URL. Tests in Task 1 (`selectionFromRequest`) and Task 4 (routes).
- A selection whose repository entry expires during its build (the first `products.secollab` build, about 200 count requests): every call sharing the build gets the answer, nothing is kept, the next check builds again. Test in Task 2.
- Folds kept when a repository is unticked then ticked again, the load in between pruning nothing of it (anti-goal). Test in Task 5.
- A bookmark naming repositories no longer tracked (after `tracked.json` was edited and the server restarted): the names are dropped and the entry replaced. When none is left, the empty state shows and no request is sent. Test in Task 5 (`selectionFromUrl`); the 404 path in the manual checks of Task 6.

## Decisions

Numbered for the plan review; each has its recommendation, taken unless the review objects. The plan review (2026-12-05) ruled the four that were open: 1, 2 and 18 kept, 7 changed to follow the owner's mockup.

1. **(PR 1's Decision 4, for selections; kept by the plan review) A selection reads its repositories in parallel, at most 4 listings at a time.** The limiter wraps the listing itself (`listRepositoryPullRequests`), not the entry: an entry already cached or being built by another selection takes no slot. The pull requests are joined in the selection's order. The SYNC route lists through the same limited function. Measured in the rehearsal with the fake Atlassian of `project-data.test.mjs`, every Bitbucket request answering after 50 ms, and the fixture volumes of everything tracked (6 repositories, 7 pages, 126 pull requests, 252 count requests 10 at a time). Three runs each:

| Listings | Runs (ms) | Median |
|---|---|---|
| one after the other | 1726, 1715, 1722 | 1722 ms |
| 4 at a time | 1469, 1459, 1459 | 1459 ms |

That is 7 rounds of listing against 2. The counts, about 1.3 s, dominate both and follow the listings either way. The gap grows with the number of repositories: PR 3's tracked sets are larger. Two existing tests change with it (Task 2), and a failed listing no longer stops the others: they finish and are cached. Cost if wrong: Bitbucket sees up to 4 listings at once where it saw 1; the requests per hour are the same, and `maxConcurrentListings: 1` undoes it. The plan review measured it again: 1726 ms one after the other, 1459 ms 4 at a time. The build measured it again: median 1701 ms one after the other, 1433 ms 4 at a time (three runs each, fake Atlassian, 50 ms per Bitbucket request). With real Bitbucket answers, hundreds of milliseconds a page, the gap is larger.
2. **(spec §8; kept by the plan review) PR 2 is not split.** The routes and the page change together: the page stops reading `/api/pull-requests/:project` when the server stops answering it. A split (server first, page second) would need the old routes kept, answering from selections, then removed, plus one more plan review, build and PR review. Seven tasks, two halves: Tasks 1 to 4 (server, fixtures) and 5 to 7 (page, documents). If the plan review splits it, it splits there: PR 2a keeps the project routes on top of selections, and the server test's `selects.length` line (Task 4) moves with Task 6. The rehearsal of PR 2's plan touched 18 files with +1262/−600 lines in Tasks 1 to 4, and 20 files with +1193/−322 in Tasks 5 and 6. The plan review kept it whole: the one cut that keeps every task green without new code (after Task 3, the bridges in place) still leaves the routes and the page, the larger and riskier half, in one PR, and adds a build and a PR review. Cost if wrong: one long PR review, read commit by commit.
3. **The selection build is PR 1's build, renamed and generalized.** `buildProjectData` becomes `buildSelectionData(selectionKey, selection, entries)`, where `selection = { repositories, jiraProjects, jiraRegex, trackedJiraProjects = jiraProjects }`. The details search `project in (<trackedJiraProjects>)` (an issue of a pull request shown always shows, §6.4); the orphaned issues and the sprints use `jiraProjects` (the selected ones). Without a selected Jira project, no orphaned search and no sprint request is sent (`project in ()` is invalid JQL). The 40 existing build tests keep their `project` object; the rename is mechanical. Cost if wrong: none (a name).
4. **`tracked.json` is written at the first start**, from the union of `projects.js`, not at the first mapping growth. That way §9's landing order holds (PR 2 run once leaves the file PR 3 needs), even with no build. The names are validated by pattern at every read: a name reaches an Atlassian URL, and the file is hand-edited before PR 3. Cost if wrong: none.
5. **The durable write is shared.** `sync-cache.mjs`'s temporary file, fsync, rename, directory sync and stale-temporary cleanup move to `durable-file.mjs`, used by `sync-cache.mjs` and `tracked.mjs`. Two copies of the fsync rule (#106) would drift. `sync-cache.test.mjs` passes unchanged. Cost if wrong: one more module.
6. **A mapping grown by a build has no `updatedAt`.** Only PR 3's scan dates a mapping (§6.6: "replaced … and dated"); the admin can then tell a scanned mapping from a grown one. `mappings` in the answers and `/api/tracked`'s `repositories` list each tracked repository with the tracked Jira projects of its mapping, sorted (`[{ name, jiraProjects }]`). An untracked Jira project a scan found stays in the file. Cost if wrong: a field.
7. **The button's text follows every row of the owner's mockup** (*changed on 2026-12-05, plan review*: the plan first proposed one count rule for the Jira part, "k of N Jira projects" for two of them, which would have shown "products.secollab · 2 of 3 Jira projects" where the owner chose on "products.secollab · SECOLLAB, WEBCMN"). Repositories part: the name when one is ticked (even when it is the only one tracked), "All N repositories" when all of two or more, "k of N repositories" otherwise, "No repository" when none. Jira part, the first that applies: "no Jira project" when none; "All N Jira projects" when all of two or more; the keys joined by ", " when one is ticked or when the repositories part is one name; "k of N Jira projects" otherwise. Nothing at all reads "Nothing selected". The mockup's rows: everything `All 6 repositories · All 3 Jira projects`, some `3 of 6 repositories · 2 of 3 Jira projects`, one `products.secollab · SECOLLAB, WEBCMN`, Jira only `No repository · PRDOSLC`, nothing `Nothing selected`. The tab title follows the same order: one name first, then "All repositories". Cost if wrong: a long button for one repository whose Jira projects are many, cut by its ellipsis (the full text in its `title`).
8. **Fixture tables, re-keyed from the real logs.** The orphaned issues are all SECOLLAB's 13: the real OSLC (PRDOSLC, WEBCMN) had none, so the real 13 cannot be PRDOSLC or WEBCMN issues. The sprint issue counts are per sprint and Jira project, read off SECOLLAB's and OSLC's real counts. The counts SECOLLAB sees and OSLC does not are SECOLLAB's own:

   | Sprint (board's Jira project) | SECOLLAB | PRDOSLC | WEBCMN | Total |
   |---|---|---|---|---|
   | 100 Foundation Sprint 12 (WEBCMN) | 3 | 0 | 0 | 3 |
   | 5240 SECollab Sprint 142 (SECOLLAB) | 96 | 2 | 2 | 100 |
   | 5241 SECollab Sprint 143 (SECOLLAB) | 59 | 1 | 1 | 61 |
   | 2731 SECollab Hardening 2.7.x (SECOLLAB) | 99 | 0 | 1 | 100 |
   | 5341 OSLCATL Sprint 88 (PRDOSLC) | 7 | 0 | 0 | 7 |
   | 5308 OSLCATL Sprint 87 (PRDOSLC) | 0 | 90 | 6 | 96 |
   | 5307 OSLCATL Sprint 89 (PRDOSLC) | 0 | 0 | 0 | 0 |

   Each Jira project has its own sprints (spec §6.7): a selection sees the sprints of its Jira projects' boards, each with the issues of its selected Jira projects. Everything tracked and the SECOLLAB selection see today's 367; the OSLC selection sees sprints 100, 5341, 5308 and 5307 with 0, 0, 96 and 0. Cost if wrong: fixture numbers.
9. **The fixtures generate one world, and a selection is a slice of it.** The world is everything tracked, generated once per scale and chain depth: each repository's pull requests (as today), the orphaned issues per Jira project, the issue links over every issue, the sprint issues per sprint and Jira project. A selection takes its parts, so an issue has the same links, and a sprint the same issues, whatever the selection. Its seeds are per repository, Jira project or sprint (§6.7). Cost if wrong: fixture data only.
10. **Collapse-state pruning.** After a render, the stored pull-request keys of the selected repositories that are not rendered are dropped (§6.5). So are the pull-request keys of repositories no longer tracked (the repository of a pull-request key is its destination, always one of the dashboard's). Root-branch keys are not pruned, as today: they name the *source* repository (`rootBranchKey`, app-render.js), which for a fork is not tracked, and pruning them would drop a fork's fold at every render. The repository kind is not pruned either: the orphaned-issues block shares it, and a repository key is one name. Cost if wrong: a few stale root-branch keys.
11. **Nothing selected keeps the URL's filters.** The option lists and the controls are cleared (nothing to offer), the URL is not rewritten, and the next selection's render restores the filters it names. This follows "a selection change keeps the filters" (§6.5). A filter change the user makes while nothing is selected (typing in the search box, Clear filters) writes the URL as the controls say, as any filter change does. Cost if wrong: a cleared selection keeps invisible filters in the URL until the next render drops what it does not offer.
12. **A 404 `Not tracked` is handled in PR 2.** On a load or a check, the page fetches `/api/tracked` again and reads the URL against it. It loads again when names were dropped (the entry replaced: the exception to pitfall 10, §6.5), or when the selection the URL now gives differs from the one sent. That covers a bare URL, which never asks for a rewrite and now means a smaller "everything". Otherwise (a server mismatch) it shows the error message over nothing rendered, and a tree already shown stays, so a check never loops on reloads. In PR 2, editing `tracked.json` and restarting is how the set changes, so an open tab meets the 404 at its next check. Cost if wrong: none.
13. **A selection change shows "Loading …"**, as a load from the URL does (§6.5): the tree is replaced, not dimmed. Cost if wrong: a flash on Apply.
14. **The SYNC route takes `repository` only** (a `jira` parameter is ignored), keyed `sync_statuses_<repositories>`. It reads the repository entries through `getCachedRepository`, so the SYNC load after a page load shares them (§6.4). Cost if wrong: none.
15. **No version, no changelog in PR 2** (§6.9; the target version is the owner's call at release). Cost if wrong: one line at release.
16. **The panel is a non-modal `role="dialog"`** named "Repositories and Jira projects", with a `<fieldset>` and `<legend>` per list and checkboxes in `<label>`s built as DOM nodes. On open the focus goes to the search box; on close it goes back to the button. Apply calls `onApply` only when the draft differs from the selection applied. Cost if wrong: an accessibility detail the manual check finds.
17. **The query is read with `URLSearchParams`** on `req.originalUrl`, not `req.query`: repeated and empty values come out the same whatever Express's query parser. Cost if wrong: none.
18. **(kept by the plan review) index.mjs's two compositions outside fixture mode are read, not tested.** `buildSelection` grows the mappings from the build's `jiraIssuesMap`, and the SYNC route lists the repositories through `getCachedRepository` and the limited `listRepositoryPullRequests`. Fixture mode bypasses both, and no test starts the server against a fake Atlassian. Each piece is tested on its own (`jiraProjectsByRepository`, `addMappings`, `getCachedRepository`, the limited listing), and the glue is three lines each. Recommendation: the PR review reads them; a factory moving the routes out of index.mjs is a refactor of its own, not PR 2's. Cost if wrong: a wiring slip found at the owner's first start (the mappings not growing, or the SYNC load listing again). The plan review read the rehearsal's glue (the answer's `jiraIssuesMap` is a plain object, so `new Map(Object.entries(…))` is right), and started the server with a pre-PR 2 `config.js` and no `tracked.json`: the file was written and nothing sent. No seam starts the non-fixture server against a fake: the Atlassian hosts are fixed, and `config.js` is read from the project directory, where the owner's real one lives.

---

### Task 1: The durable write, the issue-key rule, the tracked store (`durable-file.mjs`, `project-assembly.mjs`, `tracked.mjs`)

**Files:**
- Create: `durable-file.mjs`, `tracked.mjs`, `test/tracked.test.mjs`
- Modify: `sync-cache.mjs` (imports the durable write), `project-assembly.mjs`, `test/project-assembly.test.mjs`

**Interfaces:**
- Produces:
  - `durable-file.mjs`: `writeFileDurably(filePath: string, content: string, { fileSystem = fsPromises, pid = process.pid } = {}): Promise<void>` (temporary file `<filePath>.<pid>.tmp`, write, `sync`, close, rename, directory sync best effort; the temporary file unlinked and the error rethrown on failure), and `removeTemporaryFilesOfStoppedProcesses(filePath: string): void`. Both moved from `sync-cache.mjs`, which keeps its `dirty = true` on a failed write around the call.
  - `project-assembly.mjs`: `issueKeyRegex(jiraProjects: string[]): RegExp`, which is `` new RegExp(`(?<![A-Za-z0-9])(?:${keys escaped, joined by |})-\\d+`, 'gi') `` (no key: `/(?!)/g`, matching nothing); and `jiraProjectsByRepository(jiraIssuesMap: Map<string, string[]>): Map<string, Set<string>>`, the Jira project (the part before the last `-`) of each key, per repository (the part of the pull-request key before its first `/`), every repository of the map listed.
  - `tracked.mjs`:
    - `class TrackedFileError extends Error`;
    - `openTrackedStore({ filePath, readProjects: () => object, log: { access, error }, fileSystem? }): Promise<TrackedStore>`;
    - `TrackedStore = { repositories: Set<string>, jiraProjects: Set<string>, body(): { repositories: { name: string, jiraProjects: string[] }[], jiraProjects: string[] }, addMappings(found: Map<string, Iterable<string>>): Promise<boolean> }`. The sets are the start's. `body()` lists the tracked repositories sorted, each with the tracked Jira projects of its mapping sorted, then the tracked Jira projects sorted. `addMappings` resolves `true` when it wrote and never rejects;
    - `selectionFromRequest(search: string, store: { repositories: Set<string>, jiraProjects: Set<string> }, { jira = true } = {}): { selection: { repositories: string[], jiraProjects: string[], key: string } } | { status: 400 | 404, body: object }`. `key` is `` `${repositories.join(',')}|${jiraProjects.join(',')}` ``, or the repositories alone with `jira: false`.

- [x] **Step 1: Write the failing tests**

In `test/project-assembly.test.mjs`: import `issueKeyRegex` and `jiraProjectsByRepository`. Replace the test `every project of projects.js reads its keys whatever their case…` (and the `createRequire` import and the `projects` line, which nothing else in the file uses) with:

```js
test('issueKeyRegex reads the keys of the Jira projects given, at the start or after a character that is neither a letter nor a digit, whatever their case', () => {
    const regex = issueKeyRegex(['OSLC', 'SE', 'SECOLLAB']);
    assert.deepEqual(extractJiraIssues('SECOLLAB-12 fix, see oslc-3 and WEBOSLC-12', regex), ['SECOLLAB-12', 'OSLC-3']);
    assert.deepEqual(extractJiraIssues('release-3 and SE-4', regex), ['SE-4']);
    assert.deepEqual(extractJiraIssues('FR_251205_SECOLLAB-7_Slug', regex), ['SECOLLAB-7']);
    assert.deepEqual(extractJiraIssues('feature/se-5-fix xSE-6', regex), ['SE-5']);
    assert.deepEqual(extractJiraIssues('SECOLLAB-1 then SECOLLAB-1', regex), ['SECOLLAB-1', 'SECOLLAB-1']); // repeats, as before
    assert.deepEqual(extractJiraIssues('A.B-1 AXB-2', issueKeyRegex(['A.B'])), ['A.B-1']); // escaped
    assert.deepEqual(extractJiraIssues('SECOLLAB-1', issueKeyRegex([])), []);
});

test('jiraProjectsByRepository lists the Jira projects of the keys each repository\'s pull requests mention', () => {
    const map = new Map([['repo-a/1', ['PROJ-1', 'OTHER-2']], ['repo-a/2', ['PROJ-3']], ['repo-b/1', []]]);
    assert.deepEqual([...jiraProjectsByRepository(map)].map(([repository, keys]) => [repository, [...keys]]), [['repo-a', ['PROJ', 'OTHER']], ['repo-b', []]]);
});
```

Create `test/tracked.test.mjs` (header comment: the tracked set and its file, the names a request carries):

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openTrackedStore, selectionFromRequest, TrackedFileError } from '../tracked.mjs';

const projects = {
    SECOLLAB: { repositories: ['products.secollab', 'products.web.oslc'], jiraProjects: ['SECOLLAB', 'PRDOSLC', 'WEBCMN'], jiraRegex: /x/gi },
    OSLC: { repositories: ['products.web.oslc', 'products.oslc'], jiraProjects: ['WEBCMN', 'PRDOSLC'], jiraRegex: /x/gi }
};
function trackedFile(t, content) {
    const directory = mkdtempSync(path.join(tmpdir(), 'pr-tree-tracked-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const filePath = path.join(directory, 'tracked.json');
    if (content !== undefined) writeFileSync(filePath, typeof content === 'string' ? content : JSON.stringify(content));
    return filePath;
}
function logs() {
    const lines = { access: [], error: [] };
    return { lines, log: { access: message => lines.access.push(message), error: message => lines.error.push(message) } };
}
const notRead = () => { throw new Error('projects.js read'); };
const readJson = filePath => JSON.parse(readFileSync(filePath, 'utf8'));

test('a first start without tracked.json tracks the union of projects.js and writes the file at once, the mappings empty', async t => {
    const filePath = trackedFile(t);
    let reads = 0;
    const store = await openTrackedStore({ filePath, readProjects: () => { reads++; return projects; }, log: logs().log });
    assert.equal(reads, 1);
    assert.deepEqual(store.body(), {
        repositories: [{ name: 'products.oslc', jiraProjects: [] }, { name: 'products.secollab', jiraProjects: [] }, { name: 'products.web.oslc', jiraProjects: [] }],
        jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN']
    });
    assert.deepEqual(readJson(filePath), { version: 1, repositories: ['products.oslc', 'products.secollab', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN'], mappings: {} });
});

test('a start with tracked.json reads it, never projects.js; the answers list the tracked Jira projects of each tracked repository\'s mapping', async t => {
    const filePath = trackedFile(t, {
        version: 1, repositories: ['products.web.oslc', 'products.oslc'], jiraProjects: ['WEBCMN', 'PRDOSLC'],
        mappings: { 'products.web.oslc': { jiraProjects: ['WEBOSLC', 'WEBCMN', 'PRDOSLC'], updatedAt: '2026-12-01T10:00:00Z' }, 'products.gone': { jiraProjects: ['WEBCMN'] } },
        note: 'a field this version does not know'
    });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    assert.deepEqual([...store.repositories].sort(), ['products.oslc', 'products.web.oslc']);
    assert.deepEqual(store.body(), {
        repositories: [{ name: 'products.oslc', jiraProjects: [] }, { name: 'products.web.oslc', jiraProjects: ['PRDOSLC', 'WEBCMN'] }],
        jiraProjects: ['PRDOSLC', 'WEBCMN']
    });
});

test('an invalid tracked.json stops the start with the file name and the reason, and is left as it was', async t => {
    for (const [content, reason] of [
        ['{ "version": 1, ', /^tracked\.json: not JSON/],
        ['[]', /^tracked\.json: not an object/],
        ['{ "version": 2, "repositories": [], "jiraProjects": [] }', /^tracked\.json: version 2, not 1/],
        ['{ "version": 1, "repositories": "products.oslc", "jiraProjects": [] }', /^tracked\.json: repositories is not a list/],
        ['{ "version": 1, "repositories": ["../secrets"], "jiraProjects": [] }', /^tracked\.json: "\.\.\/secrets" is not a repository name/],
        ['{ "version": 1, "repositories": [".."], "jiraProjects": [] }', /^tracked\.json: "\.\." is not a repository name/],
        ['{ "version": 1, "repositories": [], "jiraProjects": ["SECOLLAB) OR (1=1"] }', /^tracked\.json: "SECOLLAB\) OR \(1=1" is not a Jira project key/],
        ['{ "version": 1, "repositories": [], "jiraProjects": [], "mappings": { "products.oslc": { "jiraProjects": "PRDOSLC" } } }', /^tracked\.json: the mapping of "products\.oslc"/]
    ]) {
        const filePath = trackedFile(t, content);
        await assert.rejects(openTrackedStore({ filePath, readProjects: notRead, log: logs().log }),
            error => error instanceof TrackedFileError && reason.test(error.message), content);
        assert.equal(readFileSync(filePath, 'utf8'), content);
    }
});

test('the mappings grow from the builds: written only when something was added, a hand edit made meanwhile kept, no date written', async t => {
    const filePath = trackedFile(t, {
        version: 1, repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'],
        mappings: { 'products.oslc': { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-01T10:00:00Z' } }
    });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    const before = readFileSync(filePath, 'utf8');
    assert.equal(await store.addMappings(new Map([['products.oslc', ['PRDOSLC']]])), false);
    assert.equal(await store.addMappings(new Map([['products oslc', ['PRDOSLC']], ['products.oslc', ['prdoslc', 'PRD-OSLC']]])), false); // outside the patterns: skipped
    assert.equal(readFileSync(filePath, 'utf8'), before);
    const edited = readJson(filePath);
    edited.repositories.push('products.web.common'); // read at the next start only
    writeFileSync(filePath, JSON.stringify(edited));
    assert.equal(await store.addMappings(new Map([['products.web.oslc', new Set(['WEBCMN', 'PRDOSLC'])], ['products.oslc', ['PRDOSLC']]])), true);
    const written = readJson(filePath);
    assert.deepEqual(written.repositories, ['products.oslc', 'products.web.oslc', 'products.web.common']);
    assert.deepEqual(written.mappings, {
        'products.oslc': { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-01T10:00:00Z' },
        'products.web.oslc': { jiraProjects: ['PRDOSLC', 'WEBCMN'] }
    });
    assert.deepEqual([...store.repositories].sort(), ['products.oslc', 'products.web.oslc']); // the start's
    assert.deepEqual(store.body().repositories[1], { name: 'products.web.oslc', jiraProjects: ['PRDOSLC', 'WEBCMN'] });
});

test('two builds growing the mappings at once both reach the file', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a', 'repo-b'], jiraProjects: ['PROJ', 'OTHER'], mappings: {} });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    await Promise.all([store.addMappings(new Map([['repo-a', ['PROJ']]])), store.addMappings(new Map([['repo-b', ['OTHER']], ['repo-a', ['OTHER']]]))]);
    assert.deepEqual(readJson(filePath).mappings, { 'repo-a': { jiraProjects: ['OTHER', 'PROJ'] }, 'repo-b': { jiraProjects: ['OTHER'] } });
});

test('a mapping write that finds tracked.json invalid skips the write, logged, and the next growth writes everything again', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a', 'repo-b'], jiraProjects: ['PROJ'], mappings: {} });
    const { lines, log } = logs();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log });
    writeFileSync(filePath, '{ "version": 1, "repositories": ['); // a hand edit half saved
    assert.equal(await store.addMappings(new Map([['repo-a', ['PROJ']]])), false);
    assert.equal(readFileSync(filePath, 'utf8'), '{ "version": 1, "repositories": [');
    assert.match(lines.error.at(-1), /^tracked\.json: not JSON .*the mappings are written at the next change/);
    writeFileSync(filePath, JSON.stringify({ version: 1, repositories: ['repo-a', 'repo-b'], jiraProjects: ['PROJ'], mappings: {} }));
    assert.equal(await store.addMappings(new Map([['repo-b', ['PROJ']]])), true);
    assert.deepEqual(readJson(filePath).mappings, { 'repo-a': { jiraProjects: ['PROJ'] }, 'repo-b': { jiraProjects: ['PROJ'] } });
});

test('a failed write is logged and never thrown', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {} });
    const { lines, log } = logs();
    const fileSystem = { ...fsPromises, rename: async () => { throw new Error('disk full'); } };
    const store = await openTrackedStore({ filePath, readProjects: notRead, log, fileSystem });
    assert.equal(await store.addMappings(new Map([['repo-a', ['PROJ']]])), false);
    assert.match(lines.error.at(-1), /^Error writing tracked\.json: disk full/);
});

test('selectionFromRequest: tracked names only, matched exactly, each once and sorted; a 404 names the first unknown one, a 400 when none is given', () => {
    const store = { repositories: new Set(['repo-b', 'repo-a']), jiraProjects: new Set(['PROJ', 'OTHER']) };
    assert.deepEqual(selectionFromRequest('?repository=repo-b&repository=repo-a&repository=repo-b&jira=PROJ', store),
        { selection: { repositories: ['repo-a', 'repo-b'], jiraProjects: ['PROJ'], key: 'repo-a,repo-b|PROJ' } });
    assert.deepEqual(selectionFromRequest('jira=OTHER', store), { selection: { repositories: [], jiraProjects: ['OTHER'], key: '|OTHER' } });
    for (const name of ['constructor', '__proto__', '../repo-a', 'REPO-A', 'repo-a ']) {
        assert.deepEqual(selectionFromRequest(`repository=${encodeURIComponent(name)}`, store), { status: 404, body: { error: 'Not tracked', name } }, name);
    }
    assert.deepEqual(selectionFromRequest('jira=SECOLLAB)%20OR%20(1%3D1', store), { status: 404, body: { error: 'Not tracked', name: 'SECOLLAB) OR (1=1' } });
    for (const search of ['', '?repository=', '?repository=&jira=']) {
        assert.deepEqual(selectionFromRequest(search, store), { status: 400, body: { error: 'No repository or Jira project' } }, search);
    }
    assert.deepEqual(selectionFromRequest('repository=repo-a&jira=NOPE', store, { jira: false }), { selection: { repositories: ['repo-a'], jiraProjects: [], key: 'repo-a' } });
    assert.deepEqual(selectionFromRequest('jira=PROJ', store, { jira: false }), { status: 400, body: { error: 'No repository' } });
});
```

Create `test/durable-file.test.mjs` (one test file per module):

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeFileDurably } from '../durable-file.mjs';

function directory(t) {
    const created = mkdtempSync(path.join(tmpdir(), 'pr-tree-durable-'));
    t.after(() => rmSync(created, { recursive: true, force: true }));
    return created;
}

test('writeFileDurably replaces the file and leaves no temporary file', async t => {
    const folder = directory(t);
    const filePath = path.join(folder, 'state.json');
    writeFileSync(filePath, 'old');
    await writeFileDurably(filePath, 'new');
    assert.equal(readFileSync(filePath, 'utf8'), 'new');
    assert.deepEqual(readdirSync(folder), ['state.json']);
});

test('a failed rename keeps the old file, removes the temporary file and rejects', async t => {
    const folder = directory(t);
    const filePath = path.join(folder, 'state.json');
    writeFileSync(filePath, 'old');
    const fileSystem = { ...fsPromises, rename: async () => { throw new Error('disk full'); } };
    await assert.rejects(writeFileDurably(filePath, 'new', { fileSystem }), /disk full/);
    assert.equal(readFileSync(filePath, 'utf8'), 'old');
    assert.deepEqual(readdirSync(folder), ['state.json']);
});
```

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/project-assembly.test.mjs test/tracked.test.mjs test/durable-file.test.mjs`
Expected: FAIL: each file fails to load as a whole (a missing named import fails at link time): `does not provide an export named 'issueKeyRegex'`, `Cannot find module '../tracked.mjs'`, `Cannot find module '../durable-file.mjs'`.

- [x] **Step 3: Implement**

- `durable-file.mjs`: header comment (a file replaced durably: a crash or a power loss leaves the old content or the new, never a truncated one; what a stopped process left behind is removed). Move `write` (as `writeFileDurably`), `syncDirectory`, `temporaryFile`, `removeTemporaryFilesOfStoppedProcesses` and `isRunning` out of `sync-cache.mjs`. In `sync-cache.mjs`, `write(content)` becomes `try { await writeFileDurably(filePath, content, { fileSystem }) } catch (error) { dirty = true; throw error; }` followed by `return true` (`save()` resolves whether it wrote; without it 9 tests of `sync-cache.test.mjs` fail). The header keeps its wording, and `sync-cache.test.mjs` is not changed.
- `project-assembly.mjs`: `issueKeyRegex` and `jiraProjectsByRepository` as in Interfaces; the header and `extractJiraIssues`' comment say the regex is the tracked keys' (`issueKeyRegex`), no more `projects.js`.
- `tracked.mjs`, header comment: the tracked repositories and Jira projects (read at start, edited by hand until PR 3's admin), their mappings (grown by the builds, written durably), and the names a request may carry. It does not fetch anything.
  - Validation (`parseTracked(text, source)`, internal) throws `TrackedFileError` with `` `${source}: ${reason}` ``, where `source` is `path.basename(filePath)`, or `projects.js` for the union built at a first start. The reasons, in this order: `not JSON (<JSON.parse message>)`; `not an object`; `version <v>, not 1`; `repositories is not a list`; `jiraProjects is not a list`; `"<name>" is not a repository name` (`^(?!\.\.?$)[A-Za-z0-9._-]+$`: never `.` or `..`, which a URL path reads as a step; for a tracked repository and for a mapping's repository alike); `"<key>" is not a Jira project key` (`^[A-Z][A-Z0-9_]*$`); `mappings is not an object` (absent is `{}`); `the mapping of "<name>" does not list Jira project keys` (a mapping is an object whose `jiraProjects` is a list of keys; `updatedAt`, when present, is a string). Fields not known are kept as read.
  - `openTrackedStore`: `removeTemporaryFilesOfStoppedProcesses(filePath)`; read the file with `fileSystem.readFile` (default `fs/promises`). When it is missing (`ENOENT`): the union of `readProjects()`'s `repositories` and `jiraProjects`, sorted, `mappings: {}`, validated with the source `projects.js`, then written with `writeFileDurably` (`JSON.stringify(value, null, 2) + '\n'`, awaited). On success `log.access('tracked.json written from projects.js: <n> repositories, <m> Jira projects')`; a failure is logged `Error writing tracked.json: <message>` with `log.error`, and the store opens all the same. Any other read failure throws `TrackedFileError` with the reason `cannot be read (<message>)`; an invalid content throws as above.
  - `addMappings(found)`: memory holds each repository's mapping as read at start, plus what was added since; `pending` holds the additions not written yet. A repository name or a Jira key outside the patterns is skipped: written, it would make the file invalid at the next start (a build's names are its pull requests' repository names and the keys the tracked keys' regex read). For each repository, the Jira projects not in memory are added to memory and to `pending` **at once, before any `await`**: index.mjs reads `body()` right after calling `addMappings` without awaiting it, and the answer of the build that found a mapping must carry it. Nothing new resolves `false`. Otherwise the write is queued behind the one in flight (one at a time, a promise chain that never rejects). The write reads the file again:
    - missing: it writes the start's sets with the memory's mappings;
    - invalid: it logs `` `${message}: the mappings are written at the next change` `` with `log.error`, keeps `pending`, and resolves `false`;
    - valid: it adds `pending` (not the whole memory) to the file's mapping of each repository (sorted; the file's `updatedAt` and other fields kept), writes, and on success clears what it wrote from `pending`. A mapping or Jira project removed by hand while the server runs stays removed, unless a build finds it after the next start.

    A write failure is logged `Error writing tracked.json: <message>`, keeps `pending`, and resolves `false`.
  - `selectionFromRequest`: `new URLSearchParams(search)`; `getAll('repository')` and, with `jira`, `getAll('jira')`; empty values dropped; each name checked with `store.repositories.has` / `store.jiraProjects.has`, the first unknown giving the 404 (repositories first); none left giving the 400 (`'No repository or Jira project'`, or `'No repository'` with `jira: false`); then `[...new Set(names)].sort()` each.

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/project-assembly.test.mjs test/tracked.test.mjs test/durable-file.test.mjs test/sync-cache.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS, 508 tests (497 + 11: 8 tracked, 2 durable-file, and one assembly test replaced by two), 2 skipped.

```bash
git add durable-file.mjs tracked.mjs sync-cache.mjs project-assembly.mjs test/tracked.test.mjs test/durable-file.test.mjs test/project-assembly.test.mjs
git commit -m "feat: tracked.json, the issue-key rule of the tracked Jira projects, the durable write shared (#159)"
```

---

### Task 2: The selection entry and the selection build (`cache.mjs`, `project-data.mjs`)

**Files:**
- Modify: `cache.mjs` (CRLF, no final newline), `project-data.mjs`, `index.mjs` (CRLF, one line)
- Test: `test/cache.test.mjs`, `test/project-data.test.mjs`

**Interfaces:**
- Consumes: nothing of Task 1 (the build takes its regex as given).
- Produces:
  - `cache.mjs`: `getCachedSelectionData(selectionKey: string, build: (entries: Entries) => Promise<object>): Promise<object>` (key `` `selection_${selectionKey}` ``); `getCachedRepository(repositoryName: string, listPullRequests: () => Promise<object[]>): Promise<object[]>` (the repository entry PR 1's `entries.repository` reads); `getCachedSyncStatuses(selectionKey, fetchSyncStatuses)` unchanged. `getCachedProjects`, `getCachedProjectData` and the project floor stay until Task 4, which removes them with the routes that call them.
  - `project-data.mjs`: `buildSelectionData(selectionKey: string, selection: { repositories: string[], jiraProjects: string[], jiraRegex: RegExp, trackedJiraProjects?: string[] }, entries: Entries = uncachedEntries): Promise<object>` (the response of PR 1's build, same keys and hash); `listRepositoryPullRequests(repositoryName: string): Promise<object[]>` exported from the factory; the factory takes `maxConcurrentListings = 4`.

- [x] **Step 1: Write the failing tests**

`test/cache.test.mjs`: the import gains `getCachedSelectionData, getCachedRepository`. Add, after the test `a project entry expires with the first of the repository entries it read to expire, never under 30 s…` (which stays until Task 4):

```js
test('a selection entry expires with the first of the repository entries it read to expire, with no 30 s floor; one whose repository entry expired during its build is not kept', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        let builds = 0;
        const reading = (...repositories) => async entries => {
            builds++;
            for (const repository of repositories) await entries.repository(repository, async () => []);
            return { incomplete: [] };
        };
        await getCachedSelectionData('SEL_FIRST', reading('SEL_R1')); // t=0: SEL_R1 until 120 s
        mock.timers.tick(50 * 1000);
        await getCachedSelectionData('SEL_SECOND', reading('SEL_R2', 'SEL_R1')); // t=50: kept until SEL_R1 expires, 70 s
        mock.timers.tick(50 * 1000);
        await getCachedSelectionData('SEL_SHORT', reading('SEL_R1')); // t=100: SEL_R1 has 20 s left, kept 20 s
        assert.equal(builds, 3);
        mock.timers.tick(19 * 1000); // t=119
        await getCachedSelectionData('SEL_SHORT', reading());
        await getCachedSelectionData('SEL_SECOND', reading());
        assert.equal(builds, 3);
        mock.timers.tick(2 * 1000); // t=121
        await getCachedSelectionData('SEL_SHORT', reading());
        await getCachedSelectionData('SEL_SECOND', reading());
        assert.equal(builds, 5);

        // A build longer than its repository entry (the first products.secollab build): shared, not kept
        const longBuild = async entries => {
            builds++;
            await entries.repository('SEL_R3', async () => []);
            mock.timers.tick(125 * 1000);
            return { incomplete: [] };
        };
        const [first, second] = await Promise.all([getCachedSelectionData('SEL_DURING', longBuild), getCachedSelectionData('SEL_DURING', longBuild)]);
        assert.equal(first, second);
        assert.equal(builds, 6);
        await getCachedSelectionData('SEL_DURING', reading());
        assert.equal(builds, 7);
    } finally {
        mock.timers.reset();
    }
});

test('the SYNC route reads the repository entry the selections read: no listing within its 120 s', async () => {
    let listings = 0;
    const list = async () => { listings++; return [{ id: 1 }]; };
    const data = await getCachedSelectionData('SYNC_SHARE', async entries => ({ pullRequests: await entries.repository('SYNC_REPO', list) }));
    assert.equal(await getCachedRepository('SYNC_REPO', list), data.pullRequests);
    assert.equal(listings, 1);
});
```

`test/project-data.test.mjs`: replace `buildProjectData` by `buildSelectionData` and `getCachedProjectData` by `getCachedSelectionData` everywhere (`sed -i ''` on macOS), the header comment's `/api/pull-requests/:project` by `/api/pull-requests`, and `Commit counts for project` by `Commit counts for selection` in the expected log lines. In the two §10 figure tests, the selections keep their names (`FIGURE_SECOLLAB`, `FIGURE_OSLC`, `FIGURE_JIRA`). The `project` fixture object of the file stays as it is: a selection whose `trackedJiraProjects` defaults to its `jiraProjects`. Two existing tests change with Decision 1, since the repositories are now listed at once:
- `the pull requests of each repository are fetched 50 per page, following next…`: the listing URLs come in the order `[pullRequestsUrl('repo-a'), pullRequestsUrl('repo-b'), \`${pullRequestsUrl('repo-a')}&page=2\`]` (repo-b's first page goes out before repo-a's second), with a comment saying so;
- `a failed commits request leaves the count null…`: both repositories are listed at once, so the `Error in fetchPullRequests: Request failed with status code 401` line is expected twice.

Add, at the end of the file, a listing holder:

```js
// Holds every pull-request listing until released, counting those held at once
function holdingListings(atlassian) {
    let release;
    const released = new Promise(resolve => { release = resolve; });
    const state = { held: 0, mostAtOnce: 0, release, requests: atlassian.requests };
    state.fetch = async (url, options) => {
        if (url.includes('/pullrequests?')) {
            state.held++;
            state.mostAtOnce = Math.max(state.mostAtOnce, state.held);
            await released;
            state.held--;
        }
        return atlassian.fetch(url, options);
    };
    return state;
}
```

and the tests:

```js
test('a selection reads its repositories 4 at a time, joined in the selection\'s order', async () => {
    const names = ['repo-1', 'repo-2', 'repo-3', 'repo-4', 'repo-5', 'repo-6'];
    const holding = holdingListings(fakeAtlassian({ pullRequests: Object.fromEntries(names.map((name, i) => [name, [[pullRequest(i + 1, { repo: name })]]])) }));
    const { buildSelectionData } = setUp(holding);
    const build = buildSelectionData('S', { ...project, repositories: names });
    for (let turn = 0; holding.held < 4 && turn < 1000; turn++) await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(holding.held, 4);
    holding.release();
    const data = await build;
    assert.equal(holding.mostAtOnce, 4);
    assert.deepEqual(data.pullRequests.map(pr => pr.destination.repository.name), names);
});

test('a selection without a Jira project sends no orphaned-issue search and no sprint request; the issues of its pull requests are searched in every tracked Jira project', async () => {
    const { buildSelectionData, requests } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [[pullRequest(1)]] }, issues: [{ key: 'PROJ-1', fields: { summary: 'One' } }] }));
    const data = await buildSelectionData('repo-a|', { ...project, repositories: ['repo-a'], jiraProjects: [], trackedJiraProjects: ['OTHER', 'PROJ'] });
    assert.deepEqual(urlsMatching(requests, /agile/), []);
    assert.equal(urlsMatching(requests, /In%20Review/).length, 0);
    assert.deepEqual(urlsMatching(requests, /issueKey%20in/).map(jqlOf), ['issueKey in (PROJ-1) AND project in (OTHER,PROJ)']);
    assert.deepEqual([data.orphanedIssues, data.sprints, data.sprintIssues], [[], [], {}]);
    assert.equal(data.jiraIssuesDetails.length, 1);
});

test('a selection without a repository: the sprints and the orphaned issues of its Jira projects, no Bitbucket request', async () => {
    const { buildSelectionData, requests } = setUp(fakeAtlassian({ boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }] }, sprintIssues: { 7: ['PROJ-9'] } }));
    const data = await buildSelectionData('|PROJ', { ...project, repositories: [], jiraProjects: ['PROJ'] });
    assert.deepEqual(urlsMatching(requests, /bitbucket/), []);
    assert.deepEqual(data.pullRequests, []);
    assert.deepEqual(data.sprints, [{ id: 7, name: 'Sprint 7' }]);
    assert.deepEqual(urlsMatching(requests, /In%20Review/).map(jqlOf), ['project in (PROJ) AND status = "In Review" ORDER BY priority DESC, updated DESC']);
});

test('§10 figures, PR 2: one tab showing everything tracked lists 7 pages; a second tab, then a selection sharing its repositories, list none within 120 s', async () => {
    // The cache is the module's, and the §10 test of PR 1 cached these repositories less than 120 s
    // ago in this process: the clock starts past their expiry
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 121 * 1000 });
    try {
    const prs = (repo, from, count) => Array.from({ length: count }, (_, i) => pullRequest(from + i, { repo }));
    const listings = {
        'products.oslc': [prs('products.oslc', 1, 9)],
        'products.secollab': [prs('products.secollab', 1, 50), prs('products.secollab', 51, 50)],
        'products.secollab.client': [prs('products.secollab.client', 1, 2)],
        'products.secollab.packaging': [[]],
        'products.web.common': [prs('products.web.common', 1, 5)],
        'products.web.oslc': [prs('products.web.oslc', 1, 10)]
    };
    const jiraPart = { jiraProjects: ['FIGURE_PR2'], jiraRegex: /(FIGURE_PR2-\d+)/gi };
    const everything = { ...jiraPart, repositories: Object.keys(listings) };
    const secollab = { ...jiraPart, repositories: ['products.secollab', 'products.secollab.client', 'products.secollab.packaging', 'products.web.oslc'] };
    const { buildSelectionData, requests } = setUp(fakeAtlassian({ pullRequests: listings }));
    const build = (key, selection) => getCachedSelectionData(key, entries => buildSelectionData(key, selection, entries));
    await build('FIGURE_PR2_ALL', everything);
    assert.equal(urlsMatching(requests, /pullrequests/).length, 7);
    await build('FIGURE_PR2_ALL', everything); // a second tab: the selection entry
    await build('FIGURE_PR2_SECOLLAB', secollab); // another selection: its repository entries
    assert.equal(urlsMatching(requests, /pullrequests/).length, 7);
    } finally {
        mock.timers.reset();
    }
});
```

(Indent the body inside the `try` when copying.)

(`fakeAtlassian` serves `[[]]` as one empty page with no `next`: `products.secollab.packaging` lists 0 pull requests in one request, as the real one does.)

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/cache.test.mjs test/project-data.test.mjs`
Expected: FAIL: both files fail to load, on the missing `getCachedSelectionData` and `getCachedRepository` exports of `cache.mjs`.

- [x] **Step 3: Implement**

- `cache.mjs`:
  - `CACHE_KEYS` gains `SELECTION_DATA: key => \`selection_${key}\``.
  - `getCachedSelectionData` is `getCachedProjectData`'s body with no floor: `untilRepositories = Math.floor((firstRepositoryExpiry() − Date.now()) / 1000)`; `untilRepositories < 1` gives `{ data, keep: false }`; otherwise the TTL is `min(base, untilRepositories)` (base 30 with `incomplete`, 120 otherwise). Its JSDoc says why there is no floor: the SYNC route reads the repository entries (§6.1).
  - `getCachedRepository(name, list)` is `buildEntries().entries.repository(name, list)`.
  - `buildEntries`' JSDoc names the selection entry instead of "PR 2's".
- `index.mjs`, one line: `projectData.buildProjectData(projectName, projectConfig, entries)` becomes `projectData.buildSelectionData(projectName, projectConfig, entries)` (a project of `projects.js` has the shape of a selection; Task 4 rewrites the routes).
- `project-data.mjs`:
  - Rename `buildProjectData` to `buildSelectionData(selectionKey, selection, entries)` and `projectName`/`projectConfig` to `selectionKey`/`selection` throughout. The log lines say `selection` (`Processing pull requests for selection <key>`, `Retrieved <n> sprints for selection <key>`, `Commit counts for selection <key> - …`).
  - `listRepositoryPullRequests(name)` runs its pages inside `listingsLimiter(…)`, with `const listingsLimiter = createLimiter(maxConcurrentListings)` in the factory: the exported function is the limited one, so the SYNC route (Task 4) lists 4 at a time too.
  - `fetchPullRequestsWithIssues`: `await Promise.all(selection.repositories.map(name => entries.repository(name, () => listRepositoryPullRequests(name))))`, flattened in that order into a new array (Decision 1). An entry already cached, or being built by another selection, takes no slot. When one listing fails, the build fails at once, and the listings still in flight finish and are cached (each is an entry of its own).
  - `fetchIssues(selection, allJiraIssues, gaps)`: the orphaned issues only when `selection.jiraProjects.length > 0` (else `[]`, no request); the details with `selection.trackedJiraProjects ?? selection.jiraProjects`.
  - The sprints with `selection.jiraProjects`, as today: none gives `[]` and `{}` with no request.
  - `listRepositoryPullRequests` joins the factory's returned functions.
  - Header comment and JSDoc: "the data of a selection of repositories and Jira projects" instead of "of a project".

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/cache.test.mjs test/project-data.test.mjs`
Expected: PASS, every test. Then `grep -c $'\r$' cache.mjs; wc -l < cache.mjs` gives two equal numbers, and `tail -c 1 cache.mjs | od -c` ends with `}`.

- [x] **Step 5: Measure Decision 1 (rehearsal and build)**

In a scratch script (not committed): `setUp`'s fake with every Bitbucket request answering after 50 ms, and the listings of the §10 test plus the commit counts. Time `buildSelectionData('M', everything)` once with `maxConcurrentListings: 1` and once with the default 4, each on a fresh `setUp`, three times. Record the medians in the Status and in Decision 1.

- [x] **Step 6: Run the suite and commit**

Run: `npm test`
Expected: PASS, 514 tests (508 + 6: 2 cache, 4 project-data), 2 skipped. `grep -c $'\r$' index.mjs; wc -l < index.mjs` gives two equal numbers, and `git diff --stat index.mjs` shows 2 lines changed (1 insertion, 1 deletion).

```bash
git add cache.mjs project-data.mjs index.mjs test/cache.test.mjs test/project-data.test.mjs
git commit -m "feat: one cache entry per selection, never past its repository entries; the selection build reads its repositories 4 at a time (#159)"
```

---

### Task 3: The fixtures per repository, Jira project and sprint (`fixtures/generate.mjs`, `fixtures/index.mjs`)

**Files:**
- Modify: `fixtures/generate.mjs`, `fixtures/index.mjs`, `index.mjs` (CRLF: one import added and three lines replaced, the bridge until Task 4)
- Test: `test/fixtures.test.mjs`, `test/app-render.test.mjs` (the test `renderRepositories renders every pull request of the fixture projects once…`)

**Interfaces:**
- Consumes: `issueKeyRegex` (Task 1).
- Produces:
  - `fixtures/generate.mjs`:
    - `trackedJiraProjects = ['PRDOSLC', 'SECOLLAB', 'WEBCMN']`; `trackedRepositories` is the six keys of `repositoryVolumes`, sorted; `fixtureMappings()`, which is `{ <repository>: Jira projects of repositoryJiraProjects, sorted }`;
    - `fixtureSelections = { everything, SECOLLAB, OSLC }`, each `{ repositories, jiraProjects }` sorted. SECOLLAB is today's four repositories and three Jira projects; OSLC is today's three repositories and PRDOSLC, WEBCMN;
    - `fixtureWorld({ scale = 1, chainDepth } = {})`, memoized: `{ pullRequestsByRepository: Map<string, object[]>, … }` (the rest is internal), read by `fixtures/index.mjs`'s `buildSyncStatuses`;
    - `generateSelectionData(selection: { repositories: string[], jiraProjects: string[] }, { scale = 1, chainDepth } = {}): object` (the response of `buildSelectionData`, same shape, through `assembleProjectData`);
    - `generateSyncStatuses(data)` unchanged. `generateProjectData` is removed.
  - `fixtures/index.mjs`: `createFixtureSource({ scale, chainDepth })` gives `{ scale, chainDepth, tracked, buildSelectionData(selection): Promise<object>, buildSyncStatuses(repositories: string[]): Promise<object> }`. `tracked` has the `TrackedStore` shape of Task 1 (`repositories`, `jiraProjects`, `body()` with the fixture mappings, `addMappings` resolving `false`, writing nothing). `fixtureConfig()` keeps `projects` until Task 4.

- [x] **Step 1: Write the failing tests**

`test/fixtures.test.mjs`: imports `generateSelectionData, fixtureSelections, trackedJiraProjects, generateSyncStatuses, repositoryVolumes, shareIssueKeys` from the generator, `parseFixtureOptions, createFixtureSource` from `fixtures/index.mjs` (`fixtureConfig` is no longer imported), `extractJiraIssues, issueKeyRegex` from `project-assembly.mjs`, and `pullRequestKey` as today; the `createRequire` import and the `projects` line go. The calls change as follows:
- `generateProjectData('SECOLLAB', projects.SECOLLAB[, options])` becomes `generateSelectionData(fixtureSelections.SECOLLAB[, options])`, and the same for OSLC;
- the loops `for (const [name, config] of Object.entries(projects))` become loops over `Object.entries(fixtureSelections)`, with `generateProjectData(name, config)` becoming `generateSelectionData(config)` (3 places);
- the SYNC-statuses test's `generateProjectData(projectName, projects[projectName])` becomes `generateSelectionData(fixtureSelections[projectName])`;
- `projects.X.jiraRegex` becomes `issueKeyRegex(trackedJiraProjects)`.

Replace the first two tests and the fixture-source test with:

```js
test('the SECOLLAB selection has the real volumes: 112 pull requests over 4 repositories, 7 sprints with 367 issues, 13 orphaned issues', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    assert.equal(data.pullRequests.length, 112);
    assert.deepEqual(countByRepository(data), { 'products.secollab': 100, 'products.secollab.client': 2, 'products.web.oslc': 10 });
    assert.deepEqual(data.sprints.map(sprint => sprint.id), [100, 5240, 5241, 2731, 5341, 5308, 5307]);
    assert.deepEqual(Object.fromEntries(Object.entries(data.sprintIssues).map(([id, keys]) => [id, keys.length])), { 100: 3, 5240: 100, 5241: 61, 2731: 100, 5341: 7, 5308: 96, 5307: 0 });
    assert.equal(data.orphanedIssues.length, 13);
    assert.ok(data.orphanedIssues.every(issue => issue.key.startsWith('SECOLLAB-')));
    assert.ok(data.jiraIssuesDetails.length >= 100);
});

test('the OSLC selection: 24 pull requests over 3 repositories, the sprints of the PRDOSLC and WEBCMN boards with their own issues, no orphaned issue', () => {
    const data = generateSelectionData(fixtureSelections.OSLC);
    assert.equal(data.pullRequests.length, 24);
    assert.deepEqual(countByRepository(data), { 'products.web.oslc': 10, 'products.web.common': 5, 'products.oslc': 9 });
    assert.deepEqual(Object.fromEntries(Object.entries(data.sprintIssues).map(([id, keys]) => [id, keys.length])), { 100: 0, 5341: 0, 5308: 96, 5307: 0 });
    assert.ok(Object.values(data.sprintIssues).flat().every(key => /^(PRDOSLC|WEBCMN)-/.test(key)));
    assert.equal(data.orphanedIssues.length, 0);
});

test('everything tracked: 126 pull requests over 6 repositories, 367 sprint issues, 13 orphaned issues', () => {
    const data = generateSelectionData(fixtureSelections.everything);
    assert.equal(data.pullRequests.length, 126);
    assert.equal(Object.keys(countByRepository(data)).length, 5); // products.secollab.packaging has none open
    assert.equal(Object.values(data.sprintIssues).flat().length, 367);
    assert.equal(data.orphanedIssues.length, 13);
});

test('a repository, an issue and a sprint are the same in every selection that shows them', () => {
    const alone = generateSelectionData({ repositories: ['products.web.oslc'], jiraProjects: ['PRDOSLC'] });
    for (const selection of [fixtureSelections.SECOLLAB, fixtureSelections.OSLC, fixtureSelections.everything]) {
        const data = generateSelectionData(selection);
        const webOslc = data.pullRequests.filter(pr => pr.destination.repository.name === 'products.web.oslc');
        assert.deepEqual(webOslc.map(pr => [pr.id, pr.title]), alone.pullRequests.map(pr => [pr.id, pr.title]));
        for (const issue of alone.jiraIssuesDetails) {
            assert.deepEqual(data.jiraIssuesDetails.find(other => other.key === issue.key), issue, issue.key);
        }
        if (selection.jiraProjects.includes('PRDOSLC')) {
            assert.deepEqual(data.sprintIssues[5308].filter(key => key.startsWith('PRDOSLC-')), alone.sprintIssues[5308]);
        }
    }
});

test('a selection of Jira projects only: no pull request, the sprints and orphaned issues of those Jira projects', () => {
    const data = generateSelectionData({ repositories: [], jiraProjects: ['SECOLLAB'] });
    assert.deepEqual(data.pullRequests, []);
    assert.deepEqual(data.sprints.map(sprint => sprint.id), [5240, 5241, 2731]);
    assert.equal(data.orphanedIssues.length, 13);
});

test('the fixture source tracks the six repositories and three Jira projects with the mappings of the generator, writes nothing, and serves selections', async () => {
    const source = createFixtureSource();
    assert.deepEqual(source.tracked.body(), {
        repositories: [
            { name: 'products.oslc', jiraProjects: ['PRDOSLC'] },
            { name: 'products.secollab', jiraProjects: ['SECOLLAB', 'WEBCMN'] },
            { name: 'products.secollab.client', jiraProjects: ['SECOLLAB'] },
            { name: 'products.secollab.packaging', jiraProjects: ['SECOLLAB'] },
            { name: 'products.web.common', jiraProjects: ['WEBCMN'] },
            { name: 'products.web.oslc', jiraProjects: ['PRDOSLC', 'WEBCMN'] }
        ],
        jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN']
    });
    assert.equal(await source.tracked.addMappings(new Map([['products.oslc', ['WEBCMN']]])), false);
    const first = await source.buildSelectionData(fixtureSelections.SECOLLAB);
    const second = await source.buildSelectionData(fixtureSelections.SECOLLAB);
    assert.equal(first.dataHash, second.dataHash);
    assert.ok(second.lastRefreshTime >= first.lastRefreshTime);
    assert.equal(Object.keys((await source.buildSyncStatuses(fixtureSelections.OSLC.repositories)).statuses).length, 24);
});
```

The test `generation is deterministic…` compares two `generateSelectionData(fixtureSelections.SECOLLAB)`. In `test/app-render.test.mjs`, the test `renderRepositories renders every pull request of the fixture projects once, deep stack included` loops over `Object.entries(fixtureSelections)` as `[name, selection]` with `generateSelectionData(selection)`; its `if (name === 'SECOLLAB')` stays. The file's imports lose `createRequire` and the `projects` line, and `generateProjectData` becomes `generateSelectionData, fixtureSelections`.

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/fixtures.test.mjs test/app-render.test.mjs`
Expected: FAIL: `generateSelectionData` and `fixtureSelections` not exported.

- [x] **Step 3: Implement in `fixtures/generate.mjs`**

- Tables (Decision 8): `orphanedIssueCounts = { SECOLLAB: 13 }` (by Jira project); `sprintIssueCounts` by sprint id, then by Jira project, as in the Decision's table; `sprintDefinitions` unchanged (each sprint's `project` is its board's Jira project); the header comment of the generator describes the world and the slices.
- `fixtureWorld({ scale, chainDepth })`, memoized per `scale@chainDepth` (Decision 9):
  1. every tracked repository's `repositoryData` (unchanged: seeded `repo-<name>`, `shared-keys-<name>`);
  2. `knownIssues`: the epics, every repository's issues and parent issues;
  3. the world's issue map `createJiraIssuesMap(all pull requests in trackedRepositories order, issueKeyRegex(trackedJiraProjects))`, and its details: each key once, first seen, known, `structuredClone` (step 5 then changes these clones; a selection clones them again);
  4. the orphaned issues per Jira project, in `trackedJiraProjects` order. Each Jira project draws from `createRandom(\`orphans-${jiraProject}-${scale}\`)` with one numbering, block 9, made once and shared by the Jira projects (its counters are per Jira project), and its approvals from `createRandom(\`approvals-${jiraProject}-${scale}\`)`; the loop body is today's, the project fixed instead of picked;
  5. the links: `addIssueLinks(createRandom(\`links-${scale}\`), worldDetails, worldOrphans, worldIssueMap)`, once;
  6. the parents of the world (`missingParentKeys` over the world's details and orphans, known);
  7. the sprint issues per sprint, then per Jira project, in `sprintDefinitions` order then `trackedJiraProjects` order. Each pair draws from `createRandom(\`sprint-${sprint.id}-${jiraProject}-${scale}\`)`, and the fillers come from one numbering, block 10, shared in that order. A pair's keys come first from the world's details, then its parents, of that Jira project (`random() < 0.5`), then from its orphans (`random() < 0.35`), then fillers, up to `Math.round(count * scale)`.
- `generateSelectionData(selection, options)`: the world, then:
  - the pull requests of the selected repositories in the selection's order;
  - the issue map with `issueKeyRegex(trackedJiraProjects)`;
  - the details: each key of that map once, first seen, the world's detail (cloned) when the world has it;
  - the orphaned issues of the selected Jira projects in their order (cloned), minus the keys the map names;
  - the parents: `missingParentKeys` over those details and orphans, each known one made from `knownIssues` as `generateProjectData` made them (`id`, `key`, `self`, and the fields `summary`, `issuetype`, `fixVersions`, `parent`). They are not taken from the world's parents: a key the world holds as a detail (named by a pull request the selection does not show) is no parent of the world, yet can be one of the selection;
  - the sprints of `sprintDefinitions` whose `project` is selected, `{ id, name }`;
  - each sprint's issues: the concatenation, in `trackedJiraProjects` order, of its lists for the selected Jira projects;
  - then `assembleProjectData` and `lastRefreshTime`, as `generateProjectData` did. `generateProjectData` is removed.
- `fixtureSelections` and `fixtureMappings` as in Interfaces.

`fixtures/index.mjs`: the header comment says the tracked set comes from the generator and nothing reads or writes `tracked.json`. `createFixtureSource({ scale = 1, chainDepth = deepChain.depth } = {})`:
- `tracked`: `{ repositories: new Set(trackedRepositories), jiraProjects: new Set(trackedJiraProjects), body(), addMappings: async () => false }`;
- `buildSelectionData(selection)`: memoized per `` `${repositories}|${jiraProjects}` ``, with `lastRefreshTime` set at each call, as today;
- `buildSyncStatuses(repositories)`: `generateSyncStatuses({ pullRequests })` of the world's pull requests of those repositories.

`index.mjs`, the bridge until Task 4 (the project routes stay):
- import `fixtureSelections` from `./fixtures/generate.mjs`;
- `createFixtureSource(config, { scale, chainDepth })` becomes `createFixtureSource({ scale, chainDepth })`;
- `fixtureSource.buildProjectData(projectName)` becomes `fixtureSource.buildSelectionData(fixtureSelections[projectName])`;
- `fixtureSource.buildSyncStatuses(projectName)` becomes `fixtureSource.buildSyncStatuses(fixtureSelections[projectName].repositories)`.

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/fixtures.test.mjs test/app-render.test.mjs test/server.test.mjs`
Expected: PASS, every test (the rehearsal passed them at the first run; no inherited volume or share test moved). A share or volume test inherited from today that fails because a draw moved: check it against the Decision's tables before changing its number, and say so in the Status. `index.mjs` keeps its CRLF (`grep -c $'\r$'` equals `wc -l`).

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS, 517 tests, 2 skipped.

```bash
git add fixtures/generate.mjs fixtures/index.mjs index.mjs test/fixtures.test.mjs test/app-render.test.mjs
git commit -m "feat: fixtures per repository, Jira project and sprint: one world, a selection a slice of it (#159)"
```

---

### Task 4: The routes and the start (`index.mjs`, `config.js.default`, `.gitignore`)

**Files:**
- Modify: `index.mjs` (CRLF), `cache.mjs` (CRLF, no final newline), `fixtures/index.mjs`, `config.js.default`, `.gitignore` (CRLF), `test/server.test.mjs`, `test/cache.test.mjs`

**Interfaces:**
- Consumes: `openTrackedStore`, `selectionFromRequest`, `TrackedFileError` (Task 1); `issueKeyRegex`, `jiraProjectsByRepository` (Task 1); `getCachedSelectionData`, `getCachedRepository`, `getCachedSyncStatuses` (Task 2); `projectData.buildSelectionData`, `projectData.listRepositoryPullRequests` (Task 2); `createFixtureSource` (Task 3).
- Produces: `GET /api/tracked` → `TrackedStore.body()`; `GET /api/pull-requests?repository=…&jira=…` → the selection's data plus `rateLimitedUntil` and `mappings` (`body().repositories`); `GET /api/sync-statuses?repository=…`; no `/api/projects`, `/api/pull-requests/:project` or `/api/sync-statuses/:project`.

- [x] **Step 1: Write the failing tests**

In `test/server.test.mjs`:
- `privateFiles` gains `'tracked.json'` and `'projects.js'`.
- The `node:fs` import gains `existsSync` and `statSync`; `let trackedBefore;` joins the module's `let`s, and the `before` hook records `trackedBefore = existsSync(path.join(root, 'tracked.json')) && statSync(path.join(root, 'tracked.json')).mtimeMs`.
- The Content-Security-Policy test (#110) fetches `/api/pull-requests?repository=NO_SUCH_REPOSITORY` instead of `/api/pull-requests/NO_SUCH_PROJECT`: once that route is gone, Express's own 404 answers with its stricter `default-src 'none'`, and the test fails. The DNS-rebinding test (#98) and the cross-site test move to the new routes as well (`/api/pull-requests?${secollab}` and `/api/sync-statuses?${oslc}`); they pass either way, since the guard answers first.
- Constants: `const secollab = 'repository=products.secollab&repository=products.secollab.client&repository=products.secollab.packaging&repository=products.web.oslc&jira=PRDOSLC&jira=SECOLLAB&jira=WEBCMN';` and `const oslc = 'repository=products.oslc&repository=products.web.common&repository=products.web.oslc&jira=PRDOSLC&jira=WEBCMN';`.
- `every /api answer names the build…`: the routes become `['version', 'tracked', 'cache/stats', \`pull-requests?${secollab}\`, 'sync-statuses?repository=products.oslc', 'pull-requests?repository=NO_SUCH_REPOSITORY']`.
- `the per-pull-request conflicts endpoint is gone…`, `each SYNC load computes again…` and `the sync statuses of the fixtures have the documented shapes` read `/api/sync-statuses?${oslc}` (the last one also `?${secollab}`) instead of the project's.
- `the pull requests of a project have the documented shape…` becomes `the pull requests of a selection have the documented shape, the mappings of /api/tracked, and the same dataHash on a second call`. It reads `/api/pull-requests?${secollab}`, its key list gains `'mappings'`, and it adds `assert.deepEqual(data.mappings, (await (await fetch(\`${baseUrl}/api/tracked\`)).json()).repositories);`.
- `the fixture server serves the issue links of the SECOLLAB issues` reads `?${secollab}`.
- The two `#105` tests are replaced by:

```js
test('a selection names tracked repositories and Jira projects only: 404 for any other name, 400 for none (#105, #159)', async () => {
    for (const name of ['NO_SUCH_REPOSITORY', 'constructor', '__proto__', 'toString', '../products.oslc']) {
        for (const route of ['pull-requests', 'sync-statuses']) {
            const response = await fetch(`${baseUrl}/api/${route}?repository=${encodeURIComponent(name)}`);
            assert.equal(response.status, 404, `${route} ${name}`);
            assert.deepEqual(await response.json(), { error: 'Not tracked', name }, `${route} ${name}`);
        }
    }
    const jira = await fetch(`${baseUrl}/api/pull-requests?jira=constructor`);
    assert.deepEqual([jira.status, await jira.json()], [404, { error: 'Not tracked', name: 'constructor' }]);
    for (const [route, error] of [['pull-requests?repository=', 'No repository or Jira project'], ['sync-statuses?jira=SECOLLAB', 'No repository']]) {
        const response = await fetch(`${baseUrl}/api/${route}`);
        assert.deepEqual([response.status, await response.json()], [400, { error }], route);
    }
});

test('/api/tracked answers the tracked repositories with the Jira projects their pull requests mention, and the tracked Jira projects', async () => {
    const body = await (await fetch(`${baseUrl}/api/tracked`)).json();
    assert.deepEqual(body.jiraProjects, ['PRDOSLC', 'SECOLLAB', 'WEBCMN']);
    assert.deepEqual(body.repositories.map(repository => repository.name), ['products.oslc', 'products.secollab', 'products.secollab.client', 'products.secollab.packaging', 'products.web.common', 'products.web.oslc']);
    assert.deepEqual(body.repositories.find(repository => repository.name === 'products.web.oslc').jiraProjects, ['PRDOSLC', 'WEBCMN']);
});

test('a selection of Jira projects only answers their sprints and orphaned issues; the project routes are gone', async () => {
    const data = await (await fetch(`${baseUrl}/api/pull-requests?jira=SECOLLAB`)).json();
    assert.deepEqual(data.pullRequests, []);
    assert.equal(data.orphanedIssues.length, 13);
    for (const route of ['projects', 'pull-requests/SECOLLAB', 'sync-statuses/SECOLLAB']) {
        const response = await fetch(`${baseUrl}/api/${route}`);
        await response.arrayBuffer();
        assert.equal(response.status, 404, route);
    }
});

test('fixture mode neither reads nor writes tracked.json', () => {
    const file = path.join(root, 'tracked.json');
    assert.equal(existsSync(file) && statSync(file).mtimeMs, trackedBefore);
});
```

- The cache statistics test: its title says "the counters of node-cache"; the comment above `stats.keys >= 2` says "selection data at least"; the key assertion becomes `assert.ok(keys.some(key => key.startsWith('selection_')), keys.join(', '));`.
- `every select and multi-select of the app has an accessible name (#62)`: `selects.length >= 2, 'the Work and SYNC selects'` (Task 6 removes the project select; the assertion holds for both).

In `test/cache.test.mjs`: the import drops `getCachedProjects` and `getCachedProjectData`. Every test calling `getCachedProjectData` calls `getCachedSelectionData` with the same arguments, "project data", "project entry" and "project build" becoming "selection data", "selection entry" and "selection build" in its title ("a Jira project" stays). The test `the project data is kept 120 seconds, the projects list 300` becomes the test below (the projects list goes with its route). The test `a project entry expires with the first of the repository entries it read to expire, never under 30 s…` is removed: Task 2's selection test replaces it, without the floor.

```js
test('the selection data is kept 120 seconds', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        await getCachedSelectionData('TTL', async () => 'first');
        mock.timers.tick(100 * 1000);
        assert.equal(await getCachedSelectionData('TTL', async () => 'again'), 'first');
        mock.timers.tick(30 * 1000);
        assert.equal(await getCachedSelectionData('TTL', async () => 'again'), 'again');
    } finally {
        mock.timers.reset();
    }
});
```

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/server.test.mjs`
Expected: FAIL, 9 tests or so: 404 on `/api/tracked` and `/api/pull-requests?…`, 200 on `/api/projects`. The test `fixture mode neither reads nor writes tracked.json` passes already: nothing writes the file yet, and it pins that nothing will.

- [x] **Step 3: Implement**

- `cache.mjs`: remove `getCachedProjects`, `getCachedProjectData`, `projectDataFloorTtl`, and the `PROJECT_DATA` and `PROJECTS_LIST` keys; the header comments that named the project entry name the selection entry.
- `fixtures/index.mjs`: `fixtureConfig()` drops `projects` and the `createRequire` import; its JSDoc says "placeholder credentials, no project".
- `config.js.default`: drop its first line (`const projects = require('./projects');`), the blank line after it, and `projects: projects,`.
- `.gitignore`: add `tracked.json*` (the file and the `tracked.json.<pid>.tmp` of a write in flight or of a crash, as `sync-cache.json*` covers sync-cache's), under a comment line `# The tracked repositories and Jira projects (tracked.mjs)`, both with CRLF line endings (`grep -c $'\r$' .gitignore` equals `wc -l < .gitignore`).
- `index.mjs`:
  - drop `config.projects` and its null-prototype line, the `/api/projects` route, the local `buildProjectData`, both `:project` routes, and Task 3's bridge (`fixtureSelections` is no longer imported);
  - imports: `createRequire` from `module`; `openTrackedStore`, `selectionFromRequest`, `TrackedFileError` from `./tracked.mjs`; `issueKeyRegex`, `jiraProjectsByRepository` from `./project-assembly.mjs`; `getCachedSelectionData`, `getCachedRepository` from `./cache.mjs` (no more `getCachedProjects`, `getCachedProjectData`);
  - after the log streams, `log` and `projectData` (a top-level `await` is allowed in this module; the rehearsal put it just before the `/api/cache/stats` route): the tracked store, `fixtureSource.tracked` in fixture mode, else `await openTrackedStore({ filePath: path.join(__dirname, 'tracked.json'), readProjects: () => createRequire(import.meta.url)('./projects.js'), log: { access, error } })`. A `TrackedFileError` is logged to error.log as `` `${error.message}: fix the file or remove it (projects.js is read when it is missing), then start again` ``, or as `` `${error.message}: fix projects.js, then start again` `` when the message starts with `projects.js` (a first start whose union fails the patterns), then `process.exit(1)`; any other error is rethrown;
  - `const trackedIssueKeys = issueKeyRegex([...tracked.jiraProjects].sort())` and `trackedJiraProjects` (sorted), computed once;
  - `buildSelection(selection, entries)`: fixture mode gives `fixtureSource.buildSelectionData(selection)`. Otherwise `projectData.buildSelectionData(selection.key, { repositories, jiraProjects, jiraRegex: trackedIssueKeys, trackedJiraProjects }, entries)`, then `tracked.addMappings(jiraProjectsByRepository(new Map(Object.entries(data.jiraIssuesMap))))` (not awaited: it never rejects and logs its own failures), then the data;
  - `GET /api/tracked`: `res.json(tracked.body())`;
  - `GET /api/pull-requests`: `selectionFromRequest(new URL(req.originalUrl, 'http://localhost').search, tracked)` (Decision 17); a refusal answers its status and body. Otherwise `getCachedSelectionData(selection.key, entries => buildSelection(selection, entries))`, answered as `{ ...data, rateLimitedUntil: atlassian.pause().rateLimitedUntil, mappings: tracked.body().repositories }`. The performance line is `Completed processing for selection <key> - Duration: <ms>ms`; the `catch` is today's (503 with `rateLimitedUntil` on a `RateLimitError`, 500 otherwise, with the error line);
  - `GET /api/sync-statuses`: the same parsing with `{ jira: false }`, then `getCachedSyncStatuses(selection.key, …)`. In fixture mode the build is `fixtureSource.buildSyncStatuses(selection.repositories)`. Otherwise the pull requests are `(await Promise.all(selection.repositories.map(name => getCachedRepository(name, () => projectData.listRepositoryPullRequests(name))))).flat()`, then `computeSyncStatuses(selection.key, pullRequests)`. The answer, the pause answer and the logs are today's, "project" becoming "selection";
  - the fixture start line: `Fixture mode: serving generated data for <n> repositories and <m> Jira projects (scale …, deepest stack …), no Atlassian request will be made`.
- `grep -c $'\r$' <file>; wc -l < <file>` gives two equal numbers for `index.mjs`, `cache.mjs` and `.gitignore`; `cache.mjs` still ends with `}` and no newline.

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/server.test.mjs test/cache.test.mjs test/fixtures.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS, 518 tests, 2 skipped.

```bash
git add index.mjs cache.mjs fixtures/index.mjs config.js.default .gitignore test/server.test.mjs test/cache.test.mjs
git commit -m "feat: the routes of a selection and /api/tracked; tracked.json read at start; the project routes removed (#159)"
```

- [x] **Step 6: Check the start on real code paths that send nothing (after the commit)**

In a scratch copy of the commit just made: `git clone --no-hardlinks . <scratchpad>/start-check`, then `npm ci` there. Every start below is stopped (Ctrl+C or `kill`) before any page is opened, so nothing is sent to Atlassian:
1. A dummy `config.js` (`cp config.js.default config.js`: placeholders, nothing sent at start) and `printf '{ "version": 2 }' > tracked.json`. `PORT=3102 node index.mjs` exits with code 1. Its last line ends with (after the log's timestamp) `tracked.json: version 2, not 1: fix the file or remove it (projects.js is read when it is missing), then start again`, and the file is left as it was.
2. `rm tracked.json`: the server starts and logs `tracked.json written from projects.js: 6 repositories, 3 Jira projects`, and the file holds them, sorted, with `mappings: {}`.
3. `rm tracked.json` and a `config.js` as users have it before PR 2 (`git show 088ed48:config.js.default > config.js`, with its `require('./projects')` and `projects:`): the server starts all the same and writes `tracked.json` from `projects.js`, as at the owner's first start (§6.3).

Delete the copy.

---

### Task 5: The page's pure parts: the selection, the URL, the names, the collapse state (`public/selection.js`, `app-url.js`, `app-shell.js`, `tree-toggle.js`, `local-storage.js`)

**Files:**
- Create: `public/selection.js`, `test/selection.test.mjs`
- Modify: `public/app-url.js`, `public/app-shell.js` (`buildDocumentTitle`), `public/tree-toggle.js` (storage half), `public/local-storage.js`, `public/atlassian-pause.js` and `public/page-updated.js` (a parameter name and their texts)
- Test: `test/app-url.test.mjs`, `test/app-shell.test.mjs`, `test/tree-toggle.test.mjs`, `test/local-storage.test.mjs`, `test/atlassian-pause.test.mjs`, `test/page-updated.test.mjs`

**Interfaces:**
- Produces (`public/selection.js`, pure, no DOM; `Tracked` is `/api/tracked`'s body, its `repositories[].jiraProjects` the mapping; `Selection` is `{ repositories: string[], jiraProjects: string[] }`, sorted, tracked names only):
  - `selectionFromUrl(search: string, tracked: Tracked): { selection: Selection, rewrite: boolean }`;
  - `urlWithViewSelection(url: URL, selection: Selection, tracked: Tracked): URL`;
  - `selectionKey(selection: Selection): string`, `isEmptySelection(selection): boolean`, `selectionQuery(selection, { jira = true } = {}): string`;
  - `tickRepository(selection, name, tracked)`, `untickRepository(selection, name, tracked)`, `tickJiraProject(selection, key, tracked)`, `untickJiraProject(selection, key)`: each returns a new `Selection`;
  - `selectionTitle(selection, tracked): string | null`, `selectionPhrase(selection, tracked): string`, `selectionButtonText(selection, tracked): string`;
  - `panelColumns({ tracked, draft, search, changed }): { repositories: Item[], jiraProjects: Item[] }`, where `changed` is `{ repositories: Set<string>, jiraProjects: Set<string> }` (one set per list: a repository may be named like a Jira key), and `Item = { name: string, hint: string, checked: boolean, changed: boolean }` (a Jira project's `hint` is `''`), those the search hides left out.
- `app-url.js`: `projectFromUrl` removed; `urlWithFilters(url, { filters })` (no `project`), which also deletes a `project` parameter; `filterUrlParams` unchanged.
- `app-shell.js`: `buildDocumentTitle({ view: string | null, attentionCount })`.
- `tree-toggle.js`: `collapseStateStorageKey = 'prTree.collapsed'` (a constant); `storedToggleStates()`, `storeToggleStates()`, `pruneStoredToggleStates({ selectedRepositories: string[], trackedRepositories: string[] })`, `migrateCollapseStates(): void`.
- `local-storage.js`: `storageKeys(prefix: string): string[]` (every key starting with the prefix; `[]` when the storage throws).

- [x] **Step 1: Write the failing tests**

Create `test/selection.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectionFromUrl, urlWithViewSelection, selectionKey, isEmptySelection, selectionQuery, tickRepository, untickRepository, tickJiraProject, untickJiraProject, selectionTitle, selectionPhrase, selectionButtonText, panelColumns } from '../public/selection.js';

const tracked = {
    repositories: [
        { name: 'products.oslc', jiraProjects: ['PRDOSLC'] },
        { name: 'products.secollab', jiraProjects: ['SECOLLAB', 'WEBCMN'] },
        { name: 'products.secollab.client', jiraProjects: ['SECOLLAB'] },
        { name: 'products.web.oslc', jiraProjects: ['PRDOSLC', 'WEBCMN'] }
    ],
    jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN']
};
const everything = { repositories: ['products.oslc', 'products.secollab', 'products.secollab.client', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN'] };
const nothing = { repositories: [], jiraProjects: [] };
const at = search => new URL(`http://localhost:3000/${search}`);

test('selectionFromUrl: bare is everything tracked; explicit lists each kind, an absent kind none; ?repository= alone is nothing', () => {
    assert.deepEqual(selectionFromUrl('', tracked), { selection: everything, rewrite: false });
    assert.deepEqual(selectionFromUrl('?q=fix&selected=products.oslc/3', tracked), { selection: everything, rewrite: false });
    assert.deepEqual(selectionFromUrl('?repository=products.web.oslc&repository=products.oslc', tracked), { selection: { repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: [] }, rewrite: false });
    assert.deepEqual(selectionFromUrl('?jira=WEBCMN', tracked), { selection: { repositories: [], jiraProjects: ['WEBCMN'] }, rewrite: false });
    assert.deepEqual(selectionFromUrl('?repository=', tracked), { selection: nothing, rewrite: false });
});

test('selectionFromUrl drops the names no longer tracked and asks for a rewrite; none left is nothing; an old project= is dropped and opens everything', () => {
    assert.deepEqual(selectionFromUrl('?repository=products.gone&repository=products.oslc&jira=GONE', tracked), { selection: { repositories: ['products.oslc'], jiraProjects: [] }, rewrite: true });
    assert.deepEqual(selectionFromUrl('?repository=products.gone', tracked), { selection: nothing, rewrite: true });
    assert.deepEqual(selectionFromUrl('?repository=constructor&repository=products.oslc&repository=products.oslc', tracked), { selection: { repositories: ['products.oslc'], jiraProjects: [] }, rewrite: true });
    assert.deepEqual(selectionFromUrl('?project=SECOLLAB&q=fix', tracked), { selection: everything, rewrite: true });
});

test('urlWithViewSelection: everything bare, nothing as ?repository=, else the names sorted, first; the filters and selected= kept, project= dropped', () => {
    const url = at('?project=SECOLLAB&q=fix&participant=Ann&selected=products.oslc/3');
    assert.equal(urlWithViewSelection(url, everything, tracked).search, '?q=fix&participant=Ann&selected=products.oslc%2F3');
    assert.equal(urlWithViewSelection(url, nothing, tracked).search, '?repository=&q=fix&participant=Ann&selected=products.oslc%2F3');
    assert.equal(urlWithViewSelection(at('?q=fix'), { repositories: ['products.web.oslc', 'products.oslc'], jiraProjects: ['WEBCMN'] }, tracked).search,
        '?repository=products.oslc&repository=products.web.oslc&jira=WEBCMN&q=fix');
    assert.equal(url.search, '?project=SECOLLAB&q=fix&participant=Ann&selected=products.oslc/3'); // untouched
    for (const selection of [everything, nothing, { repositories: ['products.oslc'], jiraProjects: [] }, { repositories: [], jiraProjects: ['SECOLLAB'] }]) {
        assert.deepEqual(selectionFromUrl(urlWithViewSelection(at('?q=x'), selection, tracked).search, tracked).selection, selection); // round trip
    }
});

test('selectionKey, isEmptySelection and selectionQuery', () => {
    assert.equal(selectionKey({ repositories: ['a', 'b'], jiraProjects: ['X'] }), 'a,b|X');
    assert.equal(isEmptySelection(nothing), true);
    assert.equal(isEmptySelection({ repositories: [], jiraProjects: ['X'] }), false);
    assert.equal(selectionQuery({ repositories: ['a', 'b'], jiraProjects: ['X'] }), 'repository=a&repository=b&jira=X');
    assert.equal(selectionQuery({ repositories: ['a'], jiraProjects: ['X'] }, { jira: false }), 'repository=a');
});

test('ticking a repository ticks the Jira projects its mapping names; unticking it unticks those no other ticked repository maps to', () => {
    const webOslc = tickRepository(nothing, 'products.web.oslc', tracked);
    assert.deepEqual(webOslc, { repositories: ['products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'] });
    const both = tickRepository(webOslc, 'products.secollab', tracked);
    assert.deepEqual(both, { repositories: ['products.secollab', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN'] });
    assert.deepEqual(untickRepository(both, 'products.secollab', tracked), webOslc); // WEBCMN stays: products.web.oslc maps to it
    assert.deepEqual(untickRepository(webOslc, 'products.web.oslc', tracked), nothing);
});

test('ticking a Jira project ticks the repositories whose mapping names it, one step only; unticking it unticks nothing else', () => {
    const start = { repositories: ['products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'] };
    const ticked = tickJiraProject(start, 'SECOLLAB', tracked);
    assert.deepEqual(ticked, { repositories: ['products.secollab', 'products.secollab.client', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN'] });
    assert.deepEqual(untickJiraProject(ticked, 'SECOLLAB'), { repositories: ticked.repositories, jiraProjects: ['PRDOSLC', 'WEBCMN'] });
    // one step: products.oslc is ticked by PRDOSLC, and its own mapping ticks nothing more
    assert.deepEqual(tickJiraProject(nothing, 'PRDOSLC', tracked), { repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['PRDOSLC'] });
});

test('the name of the view: the tab title, the phrase of the messages and the button', () => {
    const cases = [
        [everything, 'All repositories', 'all repositories', 'All 4 repositories · All 3 Jira projects'],
        [{ repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'] }, '2 repositories', '2 repositories', '2 of 4 repositories · 2 of 3 Jira projects'],
        [{ repositories: ['products.secollab'], jiraProjects: ['SECOLLAB'] }, 'products.secollab', 'products.secollab', 'products.secollab · SECOLLAB'],
        [{ repositories: ['products.secollab'], jiraProjects: ['SECOLLAB', 'WEBCMN'] }, 'products.secollab', 'products.secollab', 'products.secollab · SECOLLAB, WEBCMN'], // the mockup's row
        [{ repositories: ['products.web.oslc'], jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN'] }, 'products.web.oslc', 'products.web.oslc', 'products.web.oslc · All 3 Jira projects'],
        [{ repositories: ['products.oslc'], jiraProjects: [] }, 'products.oslc', 'products.oslc', 'products.oslc · no Jira project'],
        [{ repositories: [], jiraProjects: ['PRDOSLC'] }, 'PRDOSLC', 'PRDOSLC', 'No repository · PRDOSLC'],
        [{ repositories: [], jiraProjects: ['PRDOSLC', 'WEBCMN'] }, '2 Jira projects', '2 Jira projects', 'No repository · 2 of 3 Jira projects'],
        [nothing, null, '', 'Nothing selected']
    ];
    for (const [selection, title, phrase, button] of cases) {
        assert.equal(selectionTitle(selection, tracked), title);
        assert.equal(selectionPhrase(selection, tracked), phrase);
        assert.equal(selectionButtonText(selection, tracked), button);
    }
});

test('panelColumns: both lists, the mapping as the hint, the search over both, the items a tick changed marked', () => {
    const columns = panelColumns({ tracked, draft: { repositories: ['products.secollab'], jiraProjects: ['SECOLLAB', 'WEBCMN'] }, search: '', changed: { repositories: new Set(), jiraProjects: new Set(['SECOLLAB', 'WEBCMN']) } });
    assert.deepEqual(columns.repositories[1], { name: 'products.secollab', hint: 'SECOLLAB, WEBCMN', checked: true, changed: false });
    assert.deepEqual(columns.jiraProjects.map(item => [item.name, item.hint, item.checked, item.changed]), [['PRDOSLC', '', false, false], ['SECOLLAB', '', true, true], ['WEBCMN', '', true, true]]);
    const searched = panelColumns({ tracked, draft: nothing, search: ' OsLc ', changed: { repositories: new Set(), jiraProjects: new Set() } }); // trimmed, any case
    assert.deepEqual(searched.repositories.map(item => item.name), ['products.oslc', 'products.web.oslc']);
    assert.deepEqual(searched.jiraProjects.map(item => item.name), ['PRDOSLC']); // the names only: SECOLLAB's hint is not searched
});
```

In `test/app-url.test.mjs`:
- remove the three `projectFromUrl` tests and `the project survives a round trip through the URL`;
- the test `values with spaces and special characters survive the round trip` loses its `projectFromUrl` line and its `project: 'A & B'`;
- in every other test, `urlWithFilters` takes `{ filters }` (no `project`), and no expected URL has `project=`. That covers the four tests that expect `?project=P…` (`filtersFromUrl hides the drafts…`, `urlWithFilters removes the people parameters…`, `urlWithFilters writes the work value only…`, `urlWithFilters writes the parameters in sidebar order…`) and three that pass an unused `project:`;
- `urlWithFilters writes the project and the active filters only…` becomes `urlWithFilters writes the active filters only, drops project= and keeps the other parameters`. its input URL gains `project=OLD`, so the title holds. `urlWithFilters without a project drops the project parameter` keeps its input URL with `project=` and expects it dropped;
- the `filterUrlParams` test drops its `.filter(key => key !== 'project')`.

In `test/app-shell.test.mjs`: the three title tests call `buildDocumentTitle({ view, attentionCount })` with `view: 'All repositories'` where they had a project.

In `test/local-storage.test.mjs`, add `storageKeys` to the file's import, and:

```js
test('storageKeys lists the keys with a prefix, none when the storage throws', t => {
    const store = new Map([['prTree.collapsed.SECOLLAB', '{}'], ['prTree.collapsed.OSLC', '{}'], ['prTree.theme', 'dark']]);
    withLocalStorage(t, { get length() { return store.size; }, key: index => [...store.keys()][index] ?? null });
    assert.deepEqual(storageKeys('prTree.collapsed.').sort(), ['prTree.collapsed.OSLC', 'prTree.collapsed.SECOLLAB']);
    globalThis.localStorage = { get length() { throw new Error('blocked'); } };
    assert.deepEqual(storageKeys('prTree.collapsed.'), []);
});
```

(`withLocalStorage` is the file's helper and puts the previous value back after the test. Do not use `t.mock.property` here: Node has no `globalThis.localStorage` to mock, and two calls in one test hung the runner on Node 24.)

In `test/tree-toggle.test.mjs` (its tests name the projects `'P'` and `'Q'`):
- `collapseStateStorageKey: one entry per project` becomes `collapseStateStorageKey: one entry for every selection`, asserting `assert.equal(collapseStateStorageKey, 'prTree.collapsed')`;
- the three tests with `const key = collapseStateStorageKey('P')` read `const key = collapseStateStorageKey;`;
- the calls `storedToggleStates('P')` and `storeToggleStates('P')` drop their argument; `pruneStoredToggleStates('P')` passes `{ selectedRepositories, trackedRepositories }` naming the repositories of the test's keys;
- `a page load restores what was stored: … in the project it was made in` loses its assertion that `storedToggleStates('Q')` is empty and the end of its title (one entry now);
- `withStorageAndTree`'s fake storage gains `get length() { return map.size; }` and `key: index => [...map.keys()][index] ?? null`, which `storageKeys` reads.

Add `migrateCollapseStates` to the file's import, and:

```js
test('the old entries per project are merged into the one entry at the first load, then removed', t => {
    const { map: storage } = withStorageAndTree(t, [], {
        'prTree.collapsed.SECOLLAB': JSON.stringify({ repositories: ['products.secollab'], rootBranches: [], pullRequests: ['products.secollab/2401'] }),
        'prTree.collapsed.OSLC': JSON.stringify({ repositories: [], rootBranches: ['products.oslc:develop'], pullRequests: ['products.secollab/2401', 'products.oslc/1151'] })
    });
    migrateCollapseStates();
    assert.deepEqual(JSON.parse(storage.get('prTree.collapsed')), { repositories: ['products.secollab'], rootBranches: ['products.oslc:develop'], pullRequests: ['products.secollab/2401', 'products.oslc/1151'] });
    assert.deepEqual([...storage.keys()], ['prTree.collapsed']);
});

test('pruning drops the pull requests of the selected repositories not rendered and those of repositories no longer tracked; an unticked repository keeps its folds, and root branches are kept', t => {
    const { map: storage } = withStorageAndTree(t, [pullRequestRow('repo-a/1')], {
        'prTree.collapsed': JSON.stringify({ repositories: ['repo-b', 'Jira issues in review without a pull request'], rootBranches: ['repo-b:main', 'a-fork:main'], pullRequests: ['repo-a/1', 'repo-a/2', 'repo-b/7', 'repo-gone/3'] })
    });
    pruneStoredToggleStates({ selectedRepositories: ['repo-a'], trackedRepositories: ['repo-a', 'repo-b'] });
    assert.deepEqual(JSON.parse(storage.get('prTree.collapsed')), { repositories: ['repo-b', 'Jira issues in review without a pull request'], rootBranches: ['repo-b:main', 'a-fork:main'], pullRequests: ['repo-a/1', 'repo-b/7'] });
});
```

(The first argument of `withStorageAndTree` is the rendered tree: `repo-a/1` is rendered, `repo-a/2` is not. A root-branch key names the source repository, a fork's for a fork, so it is never pruned: Decision 10.)

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/selection.test.mjs test/app-url.test.mjs test/app-shell.test.mjs test/tree-toggle.test.mjs test/local-storage.test.mjs test/atlassian-pause.test.mjs test/page-updated.test.mjs`
Expected: FAIL:
- the module `selection.js` is missing;
- `storageKeys` and `migrateCollapseStates` are not exported;
- two of the three title tests fail (the one without a view passes already);
- in `test/atlassian-pause.test.mjs`, `the texts name the end of the pause`, on its last assertion (`pauseIndicatorTitle`'s new text).

The edited URL tests pass already, the special-characters one included once its `projectFromUrl` line is gone: the old `urlWithFilters` drops `project` when it is not given. The stale-page test passes too: `pageUpdatedStateText` takes any phrase.

- [x] **Step 3: Implement**

- `public/selection.js`, header comment: the selection of the view (which tracked repositories and Jira projects are fetched and shown), its URL forms (§6.5: bare, explicit, nothing), the linked ticks (the owner's choice: "vice versa" one step), and its names. Pure, no DOM. Rules not pinned by the tests:
  - `selectionFromUrl`: explicit when `repository` or `jira` is present. Names are taken through `URLSearchParams.getAll`, empty values dropped without a rewrite (`?repository=` is nothing, `rewrite: false`), each name kept once if tracked; `rewrite` is true when a name was dropped (untracked or repeated) or `project` is present.
  - `urlWithViewSelection`: rebuild the search with the selection's parameters first, then every other parameter of the URL in order, except `repository`, `jira` and `project`. "Everything" means every tracked repository and every tracked Jira project.
  - The ticks keep both lists sorted and never add an untracked name. The mapping is `tracked.repositories[].jiraProjects`, restricted to `tracked.jiraProjects`.
  - Names: Decision 7's rule for the button (the Jira part names the keys after one repository's name). The title and the phrase: repositories ticked gives the one name, or "All repositories" ("all repositories" in the phrase) when every tracked repository is ticked, or "N repositories". With none ticked, the Jira part: the one key, or "N Jira projects". Nothing: `null` for the title, `''` for the phrase.
  - `panelColumns`: tracked order (sorted); a repository's `hint` is its mapping joined by `, `, a Jira project's is `''`; the search is trimmed and case-insensitive, over the names only.
- `public/app-url.js`: remove `projectFromUrl`; `urlWithFilters(url, { filters })` deletes `project` and writes no project. The header comment says the selection's parameters are `selection.js`'s.
- `public/app-shell.js`: `buildDocumentTitle({ view, attentionCount })`, the `view` in place of the project.
- `public/atlassian-pause.js`, `public/page-updated.js`: the parameter `project` becomes `view`, the wording stays. `pausedStateText(view, until)` starts its second sentence with it, so app.js passes `selectionTitle` ("All repositories will load then."; a repository's name keeps its lower case). `failedDuringPauseText(view, until)` ("Could not load all repositories.") and `pageUpdatedStateText(view)` ("…reload the page to load all repositories.") get `selectionPhrase`. `pauseIndicatorTitle` says "for every selection. The selection shown is checked again then." `pageUpdatedTitle` and the reload button's comment say "The selection and the filters are kept". Their tests follow the new strings: `test/atlassian-pause.test.mjs` line 68, and `test/page-updated.test.mjs`'s `the main pane names the project that waits for the reload`, which becomes `…names the selection…` and calls `pageUpdatedStateText('all repositories')`. The `apiFetch` tests that fetch `/api/projects` as an arbitrary route fetch `/api/tracked`. The header and JSDoc of `atlassian-pause.js` name `/api/pull-requests` and "selection changes".
- `public/local-storage.js`: `storageKeys(prefix)` reads `localStorage.length` and `localStorage.key(i)` in a `try`.
- `public/tree-toggle.js`:
  - `collapseStateStorageKey` becomes the constant;
  - the three storage functions drop their `project` argument;
  - `pruneStoredToggleStates({ selectedRepositories, trackedRepositories })`, per kind: `pullRequests` keeps a key unless its repository (before the first `/`; the whole key when it has none, as the old `'45'` of a test) is untracked, or is selected and the key is not rendered; `rootBranches` and `repositories` keep every key (Decision 10); `collapsibleKinds`' `prunable` and its comment go, read by nothing any more;
  - `migrateCollapseStates()`: for each `storageKeys('prTree.collapsed.')`, merge its kinds (union, order of first sight, the current entry first) into `prTree.collapsed`, then `removeStorage` it;
  - the header comment says one entry for every selection (#157), and "per project" goes.

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/selection.test.mjs test/app-url.test.mjs test/app-shell.test.mjs test/tree-toggle.test.mjs test/local-storage.test.mjs test/atlassian-pause.test.mjs test/page-updated.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS, 525 tests (518 + 7: 8 selection, 1 local-storage, 2 tree-toggle, minus the 4 project URL tests), 2 skipped. `public/app.js` is not loaded by any test; it still calls the old functions until Task 6, which is fine for the suite but not for the page: do not open the page between Tasks 5 and 6.

```bash
git add public/selection.js public/app-url.js public/app-shell.js public/atlassian-pause.js public/page-updated.js public/local-storage.js public/tree-toggle.js test/selection.test.mjs test/app-url.test.mjs test/app-shell.test.mjs test/tree-toggle.test.mjs test/local-storage.test.mjs test/atlassian-pause.test.mjs test/page-updated.test.mjs
git commit -m "feat: the selection of the view, its URL forms, its linked ticks and its names; one collapse-state entry (#159)"
```

---

### Task 6: The panel and the page (`public/selection-panel.js`, `index.html`, `styles.css`, `app.js`, `app-sync.js`)

**Files:**
- Create: `public/selection-panel.js`
- Modify: `public/index.html`, `public/styles.css`, `public/app.js`, `public/app-sync.js`, `public/app-shell.js` (its key guard), `public/app-render.js` and `public/issue-links.js` (comments only), `test/server.test.mjs`, `test/styles.test.mjs` (if a new token needs listing)

**Interfaces:**
- Consumes: everything of Task 5; `/api/tracked`, `/api/pull-requests?…` with `mappings`, the 404 body (Task 4).
- Produces: `createSelectionPanel(element: HTMLElement, { onApply: (selection: Selection) => void }): { setTracked(tracked: Tracked): void, setApplied(selection: Selection | null): void, close(): void }`. No DOM at import.

- [x] **Step 1: Write the failing test**

In `test/server.test.mjs`, a test of the page:

```js
test('the banner holds the selection panel in place of the project select: one button named by its text, nothing else to name yet (#159)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    assert.doesNotMatch(html, /projectSelect|project-select/);
    assert.match(html, /<header class="app-header">[\s\S]*<div id="selectionPanel" class="selection-panel"><\/div>[\s\S]*<\/header>/);
    const source = readFileSync(path.join(root, 'public', 'selection-panel.js'), 'utf8');
    assert.match(source, /role="dialog"/);
    assert.match(source, /aria-label="Repositories and Jira projects"/);
    assert.match(source, /aria-controls="selectionDropdown"/);
    assert.match(source, /aria-label="Search repositories and Jira projects"/);
    assert.match(source, /<legend>Repositories<\/legend>[\s\S]*<legend>Jira projects<\/legend>/);
    assert.doesNotMatch(source, /Select all/);
});
```

- [x] **Step 2: Run it to see it fail**

Run: `node --test test/server.test.mjs`
Expected: FAIL: `projectSelect` is in the page, `selection-panel.js` is missing.

- [x] **Step 3: Implement**

- `public/index.html`: the `<select id="projectSelect" …>` becomes `<div id="selectionPanel" class="selection-panel"></div>`.
- `public/selection-panel.js`, header comment: the one control choosing the view's repositories and Jira projects (owner's mockup, 2026-12-05). A draft is edited, Apply applies it, any other close drops it. It is not a filter, so Clear filters and the badge ignore it. The markup written at construction (static text, no name in it):

  ```html
  <button type="button" id="selectionButton" class="selection-button" aria-expanded="false" aria-controls="selectionDropdown" disabled>
      <span class="selection-button-text">Loading…</span>
      <i class="fas fa-chevron-down selection-button-arrow" aria-hidden="true"></i>
  </button>
  <div id="selectionDropdown" class="selection-dropdown" role="dialog" aria-label="Repositories and Jira projects" hidden>
      <div class="selection-search"><input type="search" class="selection-search-input" placeholder="Search repositories and Jira projects..." aria-label="Search repositories and Jira projects" autocomplete="off" spellcheck="false"></div>
      <div class="selection-columns">
          <fieldset class="selection-column"><legend>Repositories</legend><div class="selection-options" data-kind="repositories"></div></fieldset>
          <fieldset class="selection-column"><legend>Jira projects</legend><div class="selection-options" data-kind="jiraProjects"></div></fieldset>
      </div>
      <div class="selection-footer">
          <button type="button" class="link-button selection-clear">Clear all</button>
          <span class="selection-footer-spacer"></span>
          <button type="button" class="button selection-cancel">Cancel</button>
          <button type="button" class="button button-primary selection-apply">Apply</button>
      </div>
  </div>
  ```

  - Options are built from `panelColumns` as DOM nodes: `<label class="selection-option[ changed]"><input type="checkbox" value=…> <span class="selection-option-name"></span> <span class="selection-option-hint"></span></label>`, with the name and hint through `textContent`. A list with none shown says "No results" (`.selection-no-results`).
  - The button toggles the panel. Opening copies the applied selection into the draft, clears the search, renders, and focuses the search box. Tab leaving the panel does not close it (a non-modal dialog, unlike the multi-selects, so a long edit is not lost by a stray Tab); a click outside does.
  - A checkbox `change` applies `tickRepository`/`untickRepository`/`tickJiraProject`/`untickJiraProject` to the draft. `changed` is the names whose state changed, minus the one clicked. The re-render keeps the focus on the clicked checkbox (as `multi-select.js` does).
  - Clear all empties the draft (`changed` empty). Apply: `onApply(draft)` when `selectionKey(draft) !== selectionKey(applied)`, then close.
  - Cancel, Escape (anywhere in the panel, and on the page body while open), a click outside the panel, and the button: close without applying. Closing sets `hidden`, `aria-expanded="false"` and focuses the button, except after a click outside.
  - Until the first `setTracked`, the button is disabled and reads "Loading…" (it would read "Nothing selected" while the page loads, or next to the `/api/tracked` failure). `setTracked` enables it, re-renders the hints of an open panel (its draft kept) and the button text. `setApplied(null)` means nothing.
  - The button's text is `selectionButtonText(applied, tracked)`, with its `title` the same.
- `public/styles.css` (section 3, replacing `.project-select`):
  - `.selection-panel { position: relative; min-width: 0; }`;
  - `.selection-button` looks like the former project select: `--header-control-bg`, `--header-control-border`, `--header-text`, `max-width: min(360px, 100%)` (a fixed 360px does not shrink with `.selection-panel`: at 400 px the text ran under the theme, help and GitHub icons), ellipsis, the arrow; `.selection-button[aria-expanded="true"] .selection-button-arrow { transform: rotate(180deg); }` (the rehearsal's arrow turned a quarter only);
  - `.selection-dropdown`: absolute below the button, `left: 0`, width `min(600px, calc(100vw - 24px))`, `--surface-color`, `--border-color`, `--shadow-color`, z-index above the sidebar, `color: var(--text-color)`. In the `max-width: 899.98px` block it is `position: fixed; top: calc(var(--header-height) + 4px); left: 12px;`: the button starts about 84 px from the left there, and an absolute panel would pass the window's right edge;
  - `.selection-dropdown :focus-visible { outline-color: var(--primary-color); }`, after the banner's `.app-header :focus-visible` rule: inside the banner, that rule would draw a white ring on the panel's white surface;
  - `.selection-columns`: a two-column grid (`1.35fr 1fr`), each column's options scrolling past `max-height: 50vh`; below 600px (a query nested in the 900px block, or after it), one column;
  - the legend in the column-heading style of the mockup (12px, bold, upper case, `--text-muted`), laid out as a heading with `float: left; width: 100%` and the options list after it with `clear: both`;
  - `.selection-option` a flex row (`display: flex; align-items: baseline; gap: 6px`), so the hint's `margin-left: auto` reaches the right end;
  - `.selection-option-hint` at the right end of its row, as in the mockup (`margin-left: auto; padding-left: 10px; white-space: nowrap`), in `--neutral-strong`: `--text-muted` on the highlighted row is 4.01:1 in the light theme, `--neutral-strong` 4.50:1;
  - `.selection-option.changed` with a new token `--selection-changed-bg` (light `#E9F2FF`, dark `#1C2B41`) in both theme blocks;
  - the footer a flex row, the spacer `flex: 1`;
  - `.button.button-primary`: background and border `--primary-color`, text `--on-accent-text`, and hover keeping the text `--on-accent-text`;
  - `.project-select`'s rules go, and so does the `--chevron-icon-on-header` token if nothing else uses it (`grep -n chevron-icon-on-header public/styles.css`).
- `public/app-shell.js`: the key guard (`isForOpenMultiSelect`, or its caller in `handleKeydown`) also stays out of the keys while the selection panel is open. A key whose target is inside `.selection-panel` is left alone while `.selection-dropdown:not([hidden])` exists, and so is a key on the page body while it exists. Otherwise `j`/`k` would move the tree's selection and pull the focus out of the panel, `c` would copy a git command for the row behind it, and `f`, `/` and Escape would act on the sidebar. No `:has()` (an unsupported selector makes `closest` throw, breaking every key).
  - `test/styles.test.mjs` passes: it reads every rule whose `color` is `--on-accent-text`; list the new rule there if the test enumerates them.
- `public/app-sync.js`: `getProject` becomes `getRepositories: () => string[]`. The load sends `` apiFetch(`/api/sync-statuses?${selectionQuery({ repositories, jiraProjects: [] }, { jira: false })}`) ``, and the button is disabled when the list is empty (a selection without repository, §6.5). The comments say "selection".
- `public/app.js`:
  - State: `availableProjects` and `currentProject` go; `tracked` (`Tracked`, null until `/api/tracked`) and `currentSelection` (`Selection`, null when nothing is selected) come, plus `selectionPanel`.
  - `loadTracked()` replaces `loadProjects()`: `apiFetch('/api/tracked')`, then `selectionPanel.setTracked(tracked)`. It reads `selectionFromUrl(location.search, tracked)`; on `rewrite`, `history.replaceState` with `urlWithViewSelection(new URL(location), selection, tracked)`. Then `loadSelection(selection)`. Until `/api/tracked` answers, the main pane says "Loading…" (not the empty state, which would flash on every bare URL), and a Back or Forward meanwhile does nothing (`loadTracked` reads the URL it finds when it answers). If `/api/tracked` fails: the error message "Could not load the tracked repositories. Reload the page to try again."; if the page is stale (`apiFetch` gives null): `pageUpdatedStateText('the tracked repositories')`.
  - `loadSelection(selection)` replaces `selectProject(name, { fromUrl: true })`. Its steps are those of the `fromUrl` path, with `currentSelection = isEmptySelection(selection) ? null : selection` and `selectionPanel.setApplied(selection)`. With nothing selected: clear the option lists and the controls, `readFilterControls()` with no URL write (Decision 11), hide the toolbar, show the empty state (`fas fa-code-branch`, "Choose repositories or Jira projects to display their pull requests"), `applyFilters()`, no request. `loadPrefersTypedText` is `false`; `wantedRowKey` is `selectedFromUrl(location.search)`.
  - `applySelection(selection)` (the panel's `onApply`): `cancelSelectionWrite()`; `history.pushState({}, '', urlWithSelection(urlWithViewSelection(new URL(location), selection, tracked), wantedRowKey))` (the filters kept, and the row the user selected last, even one whose 250 ms write was still waiting; Safari's throw caught as elsewhere); then `loadSelection(selection)`.
  - `handlePopState`: `selectionFromUrl` (on `rewrite`, `replaceState` first). If `selectionKey` differs from the current one (nothing counts as `'|'`), `loadSelection`; otherwise today's path.
  - `fetchData(selection)`: `` apiFetch(`/api/pull-requests?${selectionQuery(selection)}`) ``. Before `readProjectResponse`, a 404 whose JSON is `{ error: 'Not tracked' }` returns `{ notTracked: true }`.
  - On `{ notTracked }`, in a load or a check (after the generation check): `refreshTracked()` fetches `/api/tracked` again, updates `tracked` and the panel, checks the generation again, and reads `selectionFromUrl`. When it asks for a rewrite, or the selection it gives differs from the one sent (`selectionKey`; a bare URL never asks for a rewrite, but its "everything" shrank): `replaceState` on a rewrite, then `loadSelection` (Decision 12). Otherwise, the error message over nothing rendered; a tree already shown stays, and the failure is logged to the console. A load that ends there still starts the periodic checks, as after any failed load: the message says "The next automatic check will retry", and a check meeting the 404 again runs this path again (two requests every 2 minutes: the refused one and `/api/tracked`). A check does not await this path, so the refresh icon stops at once.
  - Every answer with data (load and check, the hash unchanged included): `tracked = { ...tracked, repositories: data.mappings }` when `data.mappings` is a list, then `selectionPanel.setTracked(tracked)` (§6.4). `mappings` lists every tracked repository, not only the selected ones (Task 4's server test compares it with `/api/tracked` for a four-repository selection): the pruning reads its names as the tracked set, and a shorter list would drop the folds of every repository not selected.
  - Names: `updateDocumentTitle({ view: selectionTitle(currentSelection ?? empty, tracked), attentionCount })`. `showLoadingState` says `` `Loading ${selectionPhrase(…)}…` `` ("Loading all repositories…", "Loading products.oslc…"). `showErrorState` (outside a pause: `` `Could not load ${phrase}. The next automatic check will retry.` ``), `failedDuringPauseText` and `pageUpdatedStateText` get the phrase; `pausedStateText` gets the title (Task 5).
  - A selection with nothing open, no pull request and no orphaned issue (a Jira project with no issue in review, a repository with no pull request): `renderEverything`, right after it writes the tree, shows `` `No open pull request or issue in review in ${phrase}` `` with `fas fa-inbox` through `showStateMessage`, where the pane was blank. The filters stay usable; the message stays through a filter change.
  - Collapse: `migrateCollapseStates()` once at `DOMContentLoaded`, before `loadTracked()`. `storedToggleStates()` and `storeToggleStates()` take no argument. `pruneStoredToggleStates({ selectedRepositories: currentSelection.repositories, trackedRepositories: tracked.repositories.map(r => r.name) })`.
  - `initializeSyncControls({ getRepositories: () => currentSelection?.repositories ?? [], … })`.
  - `loadPrefersTypedText` goes (a load is always from the URL: `preferTypedText: false`); `projectLoading` becomes `selectionLoading`, `renderProjectLoad` becomes `renderSelectionLoad`. `saveCollapseState`, `renderEverything`, `handleIssueLinkChange`, `checkForUpdates` and the `visibilitychange` listener test `currentSelection` where they tested `currentProject`.
  - Every remaining "project" comment that means the selection says "selection"; pitfall 9's comment on `loadGeneration` says "selection changes". The same in `app-render.js` (its line 3) and `issue-links.js` (its lines 10 and 70 to 72): comments only.
  - The panel is created in `DOMContentLoaded`: `selectionPanel = createSelectionPanel(document.getElementById('selectionPanel'), { onApply: applySelection })`.
- `test/server.test.mjs`'s accessibility test still passes: the panel's checkboxes are built by the script, so the page's only checkbox is `hideDraftsCheckbox`.

- [x] **Step 4: Run the tests to see them pass**

Run: `npm test`
Expected: PASS, 526 tests, 2 skipped (the server test's `selects.length >= 2` line is Task 4's).

- [x] **Step 5: Check the page in the browser (fixture server, port 3100 or 3101, never 3000), in both themes**

`PORT=3101 node index.mjs --fixtures`. Then, light theme first, dark theme second:
1. `http://localhost:3101/`: the button reads `All 6 repositories · All 3 Jira projects`, the tree shows 126 pull requests, the title says `All repositories`.
2. Open the panel: the search box has the focus, there are two columns, and the grey hints are the generator's mappings. Untick `products.secollab`: SECOLLAB stays (`products.secollab.client` and `.packaging` map to it), WEBCMN stays (`products.web.oslc`, `products.web.common`); nothing highlighted. Tick `products.secollab` again. Clear all: every box unticked. Cancel: the tree and the URL are unchanged, and the focus is back on the button.
3. Open, Clear all, tick `products.web.oslc`: PRDOSLC and WEBCMN tick and are highlighted. Tick SECOLLAB: the three SECOLLAB repositories tick and are highlighted. Apply: one history entry (Back returns to everything), "Loading 4 repositories…", then the tree; the URL lists the four repositories and three Jira projects.
4. With a participant filter and a selected row (`j`), change the selection to the SECOLLAB one and back with Apply: the filter and `selected=` stay in the URL; the row stays selected while shown.
5. Fold a stack in `products.secollab`, untick `products.secollab` (Apply), tick it again (Apply): the stack is still folded. Reload: still folded. In the console, `localStorage` has `prTree.collapsed` only.
6. Back and Forward over the steps above: each selection comes back with its filters, and no entry is pushed.
7. Clear all, Apply: the button reads `Nothing selected`, the main pane shows the message, the title is the app name, no `/api/pull-requests` request appears in the Network tab, and the URL is `?repository=` plus the filters.
8. `?jira=PRDOSLC`: `No repository · PRDOSLC`, the sprints of PRDOSLC, no tree rows, the main pane saying `No open pull request or issue in review in PRDOSLC`, and the SYNC load button disabled.
9. `?project=SECOLLAB&q=fix`: the URL becomes `?q=fix` (replaced, no entry), and everything shows.
10. `?repository=products.gone&repository=products.oslc`: the URL becomes `?repository=products.oslc` (replaced). `?repository=products.gone` alone gives the empty state.
11. Every filter after the change (CLAUDE.md "Tests"): text, sprint, fix version, epic, story, participants, Work, Hide drafts, SYNC (load it, filter by Conflicts, then change the selection: the SYNC filter resets with its statuses), the Links setting. Clear filters leaves the selection alone, and the filter badge does not count it.
12. The keyboard: Tab reaches the button; Enter opens the panel; Tab walks the search box, the checkboxes, Clear all, Cancel, Apply; Escape closes and gives the focus back to the button. The 2px focus ring shows on each: white on the banner, the primary colour in the panel. While the panel is open, `j`, `k`, `c`, `f` and `/` do nothing to the tree or the sidebar.
13. Widths 400, 640 and 920 px: the button shrinks with an ellipsis, and the panel fits the window (its columns stack below 600 px).
14. The 404 path: stop the server, start it with `PR_TREE_FIXTURES=1` and the same port, then call `/api/pull-requests?repository=products.gone` in the console: 404 `{ error: 'Not tracked', name: 'products.gone' }`. (The page's own 404 path, after `tracked.json` changed, cannot happen in fixture mode, where the tracked set is fixed: it is checked by the reviewer reading `refreshTracked`.)

- [x] **Step 6: Measure the filter pass**

The snippet of PR 1's plan ("Baseline"), at `http://localhost:3101/?repository=products.secollab&repository=products.secollab.client&repository=products.secollab.packaging&repository=products.web.oslc&jira=PRDOSLC&jira=SECOLLAB&jira=WEBCMN` (112 rows), three runs. Expected: the medians within ±0.2 ms of the baseline. Measure over a DevTools connection that enables no domain: with `Runtime.enable` and `Log.enable` on, every click took about 10 times longer, the baseline code's included (plan review). A figure far off the baseline is first measured on the baseline code in the same harness.

- [x] **Step 7: Commit**

```bash
git add public/selection-panel.js public/index.html public/styles.css public/app.js public/app-sync.js public/app-shell.js public/app-render.js public/issue-links.js test/server.test.mjs
git commit -m "feat: one banner panel chooses the repositories and Jira projects of the view (#159)"
```

(Add `test/styles.test.mjs` if it changed.)

---

### Task 7: The documents

**Files:**
- Modify: `README.md`, `PRD.md`, `CLAUDE.md`, this plan's Status, the spec (only if a Decision changed after the plan review)

- [x] **Step 1: Write the documents**

- README.md, "Features":
  - the banner line: "the selection of repositories and Jira projects" in place of "the project selector";
  - the two lines "Lists all projects…" and "Upon selecting a project…" become a block of bullets:
    * The banner's button chooses the repositories and Jira projects shown, in one panel: each repository with the Jira projects its pull requests mention. Ticking a repository ticks those Jira projects, and unticking it unticks those no other ticked repository mentions. Ticking a Jira project ticks the repositories that mention it, and unticking one unticks nothing else. Apply applies the change, and Cancel, Escape or a click outside drops it.
    * A repository not ticked is not fetched. The Jira projects ticked decide the sprints and the issues in review without a pull request; the issues of the pull requests shown always show. Unticking a repository can therefore make its issues look like issues without a pull request, while their Jira project stays ticked.
    * The URL carries the selection: no parameter means everything tracked (the link follows `tracked.json`), `?repository=…&jira=…` lists it, and `?repository=` alone means nothing. A name no longer tracked is dropped from the address. An old `?project=` link opens everything.
    * A change of the selection keeps the filters and the selected row; Back and Forward go through the selections.
    * During the 10-minute Atlassian pause, a selection that was not loaded before the pause cannot load (its Jira part is built per selection), even when its repositories were.
  - the collapse line: "per project" becomes "for every selection: unticking a repository and ticking it again finds its folds";
  - the tab-title line: "the selection (`All repositories`, `3 repositories`, a repository's name)";
  - the URL line and the Back/Forward line: "selection" in place of "project";
  - the reload line: "keeps the selection and the filters";
  - the "Fewer Atlassian requests" bullets: "shared by every selection and tab that shows it" in place of "every project that lists it"; the selection's data is kept no longer than the pull requests it was built from (no 30-second floor any more);
  - the issue keys: "The Jira keys read are those of the tracked Jira projects, whatever their case, at the start of a title or branch or after a character that is neither a letter nor a digit: `feature/secollab-123-fix` links SECOLLAB-123, `xSECOLLAB-1` links nothing. A key of a Jira project that is not tracked is not read, so a branch name is read when the title names only such keys."
- README.md, "Installation": the `projects.js` bullet becomes: "At the first start, the dashboard writes `tracked.json` (git-ignored) from `projects.js`: the repositories and Jira projects it tracks. Until the admin page comes, add or remove one by editing `tracked.json` and restarting; the mappings it holds grow by themselves. An invalid `tracked.json` stops the start with the reason." Add the upgrade note: "Upgrading from 3.x: remove `const projects = require('./projects');` and `projects: projects,` from your `config.js` (they are ignored)."
- README.md, "Running without Atlassian access": the fixture data tracks six repositories and three Jira projects; nothing reads or writes `tracked.json`; the SECOLLAB selection's URL (Task 6's measurement URL) shows the 24-deep stack.
- PRD.md: F1.1 to F1.4 become:
  - F1.1: Choose the tracked repositories and Jira projects shown, in one banner panel, linked by the Jira projects each repository's pull requests mention.
  - F1.2: Fetch only the repositories selected.
  - F1.3: Persist the selection in the URL (bare: everything tracked).
  - F1.4: Read the issue keys of the tracked Jira projects (`tracked.json`) in titles and branches.

  §7.5's rows for `/api/projects`, `/api/pull-requests/:project` and `/api/sync-statuses/:project` become rows for:
  - `/api/tracked` (none, the tracked set and the mappings);
  - `/api/pull-requests?repository=…&jira=…` (120s at most, 30s with `incomplete`, never past its repository entries, not kept when one expired during the build; `mappings` outside the hash);
  - `/api/sync-statuses?repository=…`.

  The paragraph after the table says "a selection" and "a name not tracked gets a 404 `{ error: 'Not tracked', name }`, no name a 400". §7.4's project-data line becomes the selection data's (no floor). Every other PRD line where "project" means the dashboard's project (`grep -n -i project PRD.md`, Jira projects aside) follows: F1's description and acceptance criteria, F2.10 (one entry for every selection), F2.12, F4.15, the "Partial data" and reload lines, the "Project Configuration" section (the `tracked.json` shape instead of `projects.js`'s), §7.4's repository line ("every selection") and its "Projects list: 300 seconds" (removed), and the banner of the UI layout table (`Repositories ▾`).
- README.md, every other line above "Changelog" where "project" means the dashboard's project (`grep -n -i project README.md`): "selection", or "the repositories shown"; a Jira project stays a Jira project. The Changelog is not touched.
- CLAUDE.md (`grep -n ':project\|projects.js\|project switch\|selectProject\|per project' CLAUDE.md` finds each line):
  - "Project": "the open Bitbucket pull requests of the repositories selected, among those tracked"; "`config.js` and `projects.js` are CommonJS" stays (projects.js is read once, PR 3 removes it);
  - "Where things are": new lines for `tracked.mjs` (tracked.json: the tracked sets read at start, the mappings grown by the builds, the names a request may carry), `durable-file.mjs`, `public/selection.js` and `public/selection-panel.js`. `projects.js` becomes "read once, to write `tracked.json` when it is missing". `project-data.mjs`, `project-assembly.mjs` and `sync-statuses.mjs` say "a selection" and `/api/pull-requests`. `cache.mjs` says "the selection entry capped by them". `atlassian-pause.js` says "503 of a selection load", and `tree-toggle.js` "in one localStorage entry";
  - "Setup": `tracked.json` is written at the first start from `projects.js`;
  - "Without Atlassian access" and "Tests" (performance): the SECOLLAB selection's URL (Task 6, Step 6) instead of "SECOLLAB";
  - "Add a project or a repository" becomes "Add a repository or a Jira project: edit `tracked.json`, restart (the admin page comes with PR 3)";
  - "Add a multi-select filter", step 1: "the `/api/pull-requests` response";
  - pitfall 8: `/api/sync-statuses?repository=…`;
  - pitfall 9: "`selectProject` and `checkForUpdates` capture the project…" becomes "a load and a check compare `loadGeneration`, bumped by every selection change, and drop a late answer";
  - pitfall 10: "a manual project switch pushes once" becomes "a selection change (Apply) pushes once, keeping the filters and `selected=`; a name no longer tracked is dropped from the URL by a replace, the one write of the URL a check can make (#157)"; "a manual project switch drops it" goes;
  - pitfall 11: "two fixture repositories per project share ids" becomes "two fixture repositories of a selection share ids".

- [x] **Step 2: Update the Status and commit**

Tick the plan's steps, write the Status (Done with commits, figures against the baseline, Remains, Open minors, By design).

```bash
git add README.md PRD.md CLAUDE.md docs/superpowers/plans/2026-12-05-repository-selection.md
git commit -m "docs: the selection of repositories and Jira projects, tracked.json, the routes (#159)"
```

---

## Baseline measurement

On 088ed48 (2026-12-05, stage 3): fixture server `PORT=3101`, `http://localhost:3101/?project=SECOLLAB`, 112 `.pull-request` rows on each load, headless Chrome over CDP (port 9333), PR 1's snippet (40 clicks per control), the page loaded again between runs. Median / p90, in ms:

| Run | participants | sprint | fix version |
|---|---|---|---|
| 1 | 0.80 / 1.10 | 0.70 / 1.00 | 1.20 / 1.60 |
| 2 | 0.80 / 1.40 | 0.80 / 1.00 | 0.80 / 0.90 |
| 3 | 0.90 / 1.40 | 0.80 / 1.10 | 0.90 / 1.50 |

PR 1's build measured 0.80 / 0.80 / 0.70, 0.60 and 0.60 on b635cfc; the first run's fix version (1.20) is the noise of one run. Task 6 compares its three runs with these medians (±0.2 ms, the fix version against 0.80 to 0.90).

The plan review (2026-12-05) measured the rehearsal of Tasks 1 to 6 at the SECOLLAB selection's URL, and the baseline code (16fbb2b) at `?project=SECOLLAB` in the same harness: three runs each, 112 rows, a fresh tab, a DevTools connection enabling no domain. Each run's median, in ms:

| Code | participants | sprint | fix version |
|---|---|---|---|
| 16fbb2b, `?project=SECOLLAB` | 0.70, 0.70, 0.80 | 0.70, 0.70, 0.70 | 0.70, 0.70, 0.70 |
| PR 2 rehearsal, the SECOLLAB selection | 0.70, 0.80, 0.80 | 0.70, 0.70, 0.70 | 0.70, 0.60, 0.70 |

With `Runtime.enable` and `Log.enable` on the connection, both measured 8 to 10 ms: the harness, not the code.

## Status

Updated 2026-12-05 (stage 6: the PR review against `master`, its two test fixes; before it, stage 5: build, final review, its fix wave, the checks after it; PR 2 opened to `master`).

**Done**
- Mockups chosen by the owner (2026-12-05), on two batches: the first (two multi-selects, six questions) was turned down ("I want to select both at the same time / in the same UI"). From the second the owner chose one banner panel, then removed its "All · None" and its "Select all", and answered the rest: Apply and Cancel, "vice versa", a message for the empty state, "All repositories". See "Chosen design"; spec §6.5 "Changed on 2026-12-05 (owner, mockups)".
- Baseline measured on 088ed48 (see "Baseline measurement").
- Plan written; spec §6.3 and a new §13 carry what it changed ("Changed on 2026-12-05 (plan of PR 2)").
- Rehearsed in two throwaway clones of 088ed48, the tasks carried out from this plan's words, tests first, by two fresh subagents at once. One did Tasks 1 to 4 (four commits, 516 tests, 514 pass, 2 skipped, 0 fail), the other Tasks 5 and 6 (two commits; Task 6 Steps 5 and 6 skipped there, the server lacking the routes).
  - The page commits were then picked onto the server ones: `npm test` 524 tests, 522 pass, 2 skipped, 0 fail. This plan's two durable-file tests, added after, make 526.
  - The fixture server ran the result on port 3101 in headless Chrome over CDP, with no console error. Everything tracked showed 126 rows, `All 6 repositories · All 3 Jira projects` and the title `All repositories`. The panel opened with the focus in its search box; its 9 checkboxes carried the mapping hints. Clear all, then products.web.oslc, ticked PRDOSLC and WEBCMN; SECOLLAB ticked its three repositories, highlighted. Apply pushed one entry and gave 112 rows, `4 of 6 repositories · All 3 Jira projects`, the title `4 repositories` and the explicit URL. Back gave everything (126 rows, a bare URL). Clear all and Apply gave the message, `Nothing selected`, the bare app title and `?repository=`. `?jira=PRDOSLC` gave `No repository · PRDOSLC`, no row and the SYNC button disabled. `?project=SECOLLAB&q=fix` became `?q=fix` with everything shown.
  - Corrected after it:
    - Step 2 expectations: a missing import fails a whole file, and the URL tests that pass already;
    - `return true` in sync-cache's write;
    - the tracked store's reasons, log lines and source names; `addMappings` writes only its pending additions, updating memory before any await;
    - a durable-file test file;
    - the two existing build tests Decision 1 changes; the §10 test's clock, since the module cache is shared; the limiter inside the exported listing, so the SYNC route is limited too;
    - Task 3's call forms, `fixtureWorld` exported, and the selection's parents from `knownIssues`;
    - Task 4: its imports, `tracked.json*` in `.gitignore`, the CSP test's route, and the start check after the commit, with 6 repositories and a check of a pre-PR 2 `config.js`;
    - Task 5: the URL tests, the tree-toggle tests and helper, the `storageKeys` test (no `t.mock.property`), and the pause and stale-page tests in the commit;
    - Task 6: the 404 rule for a bare URL; the panel's focus ring, fixed position below 900 px, hint contrast and arrow; the shell's key guard while the panel is open; the `/api/tracked` failure and first paint; the row selected just before Apply kept; root-branch keys not pruned (forks);
    - Decision 18 (index.mjs's glue read, not tested).

    The clones are deleted.
- Decision 1 measured in the rehearsal: median 1722 ms with the listings one after the other, 1459 ms with 4 at a time.
- Plan review (stage 4, 2026-12-05, unattended; cd5d542 and this commit). The plan carried out again from its words in a throwaway clone of 16fbb2b: Tasks 1 to 4 by one fresh subagent, Tasks 5 and 6 by another on its commits, the browser checks and the measurement by the review itself. Every test count as the plan says: 508, 514, 517, 518, 525, 526 (2 skipped each, 0 fail). Decision 1 measured again: 1726 / 1459 ms. The start checks of Task 4 passed, and an old `config.js` with no `tracked.json` (the owner's first start) wrote the file and sent nothing.
  - Task 6 Step 5, all 14 checks, in both themes, passed once the review's fixes were in; also the button before `/api/tracked` answers and the page's 404 path (Decision 12) both ways, with `fetch` faked in the page: a shrunk tracked set rewrote the URL and loaded again, and an unresolved 404 showed the error and started the checks.
  - Step 6: the filter pass as the baseline (see "Baseline measurement").
  - 30 findings, none critical, two important: an unresolved 404 never started the checks its message promised, and the button's fixed width ran under the banner's icons at 400 px. Both fixed in the plan's words, as were 26 minor ones. They are listed in the topic's ledger (stage 4 of PR 2); the clone is deleted.
  - Decisions ruled: 1, 2 and 18 kept; 7 follows every row of the owner's mockup (spec §13).
  - Build method: subagent-driven (seven tasks, sharing interfaces across the server and the page).
  - Scoped re-review of the stage's changes (a fresh subagent, the diff from 16fbb2b only): 5 minor wording points (the option row a flex row for the hint's `margin-left: auto`; the source repository's name in the commit-count and SYNC URLs; the pause test named; each run's median; two requests per check on an unresolved 404), applied without another review.
- Build (stage 5, 2026-12-05, subagent-driven, one task per commit on `claude/repository-selection`, each reviewed for spec and quality by a fresh subagent). All 36 steps ticked. `npm test` after each task, against the baseline of 497 tests (495 pass, 2 skipped):
  - Task 1, 267ab1c `feat: tracked.json, the issue-key rule of the tracked Jira projects, the durable write shared`: 508 tests, 506 pass, 2 skipped, 0 fail.
  - Task 2, a670393 `feat: one cache entry per selection, never past its repository entries; the selection build reads its repositories 4 at a time`: 514 / 512 / 2 / 0. Decision 1 measured again (fake Atlassian, 50 ms per Bitbucket request, three runs each): one listing at a time 1701, 1700, 1830 ms (median 1701); 4 at a time 1433, 1430, 1433 ms (median 1433).
  - Task 3, 7055fbb `feat: fixtures per repository, Jira project and sprint: one world, a selection a slice of it`: 517 / 515 / 2 / 0. SECOLLAB selection 112 pull requests, 367 sprint issues (3, 100, 61, 100, 7, 96, 0), 13 orphaned issues; OSLC 24, sprints 100/5341/5308/5307 with 0/0/96/0, no orphaned issue; everything 126 / 367 / 13. No inherited share or volume number moved.
  - Task 4, eb00b58 `feat: the routes of a selection and /api/tracked; tracked.json read at start; the project routes removed`: 518 / 516 / 2 / 0. CRLF kept (index.mjs, cache.mjs with no final newline, .gitignore). Step 6 start checks in a throwaway clone (dummy config.js, port 3102, each server stopped after 4 s, no request sent; clone deleted): `{ "version": 2 }` exits 1 with `tracked.json: version 2, not 1: fix the file or remove it (projects.js is read when it is missing), then start again`, the file untouched; no `tracked.json` logs `tracked.json written from projects.js: 6 repositories, 3 Jira projects` and writes it sorted with `mappings: {}`; 088ed48's `config.js.default` (with `require('./projects')`) and no `tracked.json` does the same (the owner's first start). Decision 18's glue read by the task review: both compositions right.
  - Task 5, 070609b `feat: the selection of the view, its URL forms, its linked ticks and its names; one collapse-state entry`: 525 / 523 / 2 / 0.
  - Task 6, ba1410e `feat: one banner panel chooses the repositories and Jira projects of the view`: 526 / 524 / 2 / 0; then 0c33388 `fix: the highlighted row's hint at 4.5:1 in the light theme` (the task review's one Important: `--selection-changed-bg` #E9F2FF gave the hint 4.498:1, #EAF2FF gives 4.506:1).
    - Step 5, by a separate checker on ba1410e (fixture server on port 3101, headless Chrome over CDP on 9333): the 14 checks in the light theme, then the dark: 28 of 28 pass; no console error, no CSP violation.
    - Step 6, the filter pass at the SECOLLAB selection's URL (112 rows, a DevTools connection enabling no domain, three runs, a fresh load each): medians participants / sprint / fix version 0.70 / 0.70 / 0.70 in each run (a second set after the checks: 0.60 to 0.80), within ±0.2 ms of the baseline (0.70 to 0.90).
  - Task 7, the documents (README.md, PRD.md, CLAUDE.md) and this Status: `npm test` 526 tests, 524 pass, 2 skipped, 0 fail; then 345e8cb `docs: the 400 of the selection routes, the mapping date, pitfall 2's options` (the task review's fix round: the PRD's 400 rule, the mapping date, CLAUDE.md pitfall 2): 526 / 524 / 2 / 0.
  - Departures from the plan:
    - PR 1 (#161) was merged into `master` during the build (c9006d6, 2026-12-05 12:35, at the owner's request, after their Jira check of the grouped sprint search passed): PR 2 opens to `master`, not stacked on `claude/repository-cache`.
    - Task 6's Steps 5 and 6 ran after its commit (Step 7), by a separate checker subagent; its one finding (the contrast) was fixed in 0c33388.
    - `--selection-changed-bg` light is #EAF2FF, not #E9F2FF (4.498:1 was rounded to 4.50 in the plan review).
    - Task 6 CSS beyond the plan's words: below 900 px the fixed panel has `margin-top: 0` and a `max-height` with scrolling so it fits the window; the footer buttons take the mockup's smaller size; the options have no hover background (the hint would drop to 4.32:1).
    - Task 3: an unknown name in a fixture selection gives an empty slice (`?? []`), and `fixtureWorld`'s `chainDepth` defaults to the deep chain's depth (one memo key per scale).
    - Task 4: a few more "project" words in `test/cache.test.mjs` titles and comments say "selection" than the plan listed.
    - Commit trailers: Task 1's names Opus 5.5 (the controller's), the others the model that wrote them (Sonnet 5.5 or Opus 5.5).
    - The Task 7 re-review's one remaining clause (PRD §7.5's 404 "from both") went into the final review's fix wave instead of a second round.
    - The final fix wave took more than the final review's one Important: the empty pane of a Jira-only selection (F4.14), the panel's draft keeping dropped names, and the comment and document leftovers; it added 2 tests (528).
- Final whole-branch review (Opus, 088ed48..345e8cb: code, tests and documents): ready with fixes; 0 Critical, 1 Important (PRD §7.5's 404 "from both", false for `/api/sync-statuses`, which ignores `jira`), 8 Minors; the deferred minors triaged. `npm test` 526 / 524 / 2 / 0, re-run by the reviewer.
- Its fix wave, one commit (5291c76 `fix: the final review's wave: the empty pane of a Jira-only selection, the panel's draft, the routes' 404 in PRD, comments and documents`):
  - PRD §7.5: the 404 of `/api/pull-requests` for a repository or a Jira project not tracked, of `/api/sync-statuses` for a repository only.
  - A Jira-only selection whose filters hide every orphaned issue showed a blank pane (F4.14): `renderRepositories` renders the hidden no-match message when orphaned issues follow (`hasOrphanedIssues`), and the filter pass shows it, with no repository rendered, while every orphaned issue is hidden; with pull requests the rule is unchanged (shown while every repository is hidden, the orphaned issues' spec, decision 12). Two tests (app-render, app-filter), seen failing first.
  - The panel's `setTracked` keeps only tracked names in an open draft and its highlight, so Apply never sends a dropped name nor writes such a draft bare (checked with the panel driven over `test/fake-dom.mjs` in a scratch script, before and after).
  - "Project" left in comments: project-assembly.mjs, fixtures/generate.mjs, sync-statuses.mjs (its `projectName` parameter is `selectionKey`), limiter.mjs's header (the listings added); CLAUDE.md's limiter.mjs and app-url.js lines; PRD F2.10 (the stored folds at the first render after a load); README's tab-title bullet (the Jira-only names).
  - `npm test` 528 / 526 / 2 / 0.
- Checks after the fix wave, by a fresh checker on 5291c76 (fixture server on port 3101, headless Chrome over CDP on 9333), all passed:
  - the page's 404 path (Decision 12) on the built code, `fetch` faked in the page: a shrunk tracked set replaced the URL (no new entry) with `?repository=products.web.oslc` and loaded its 10 rows; an unresolved 404 showed "Could not load 2 repositories. The next automatic check will retry.", left the URL alone and set the 120 s checks; a bare URL whose "everything" shrank loaded again (117 rows) and stayed bare;
  - `?jira=SECOLLAB` with a search matching no orphaned issue shows the no-match message, in both themes; cleared, the 13 issues come back;
  - an open panel drops from its draft a repository the answer's `mappings` no longer list; Apply sends tracked names only;
  - the filter pass at the SECOLLAB selection (112 rows, three runs): medians participants / sprint / fix version 0.70 / 0.60 / 0.60 in each run, within ±0.2 ms of the baseline;
  - no CSP violation; one `console.error`, the unresolved 404's own log line.
- `npm test` at the end: 528 tests, 526 pass, 2 skipped, 0 fail (the plan said 526: the fix wave's two tests of the empty pane). PR 2 opened to `master` with `Fixes #159`.
- PR review (stage 6, 2026-12-05, unattended; a fresh session that did not write the code, against `master` at c9006d6). 0 Critical, 1 Important, 1 Minor, both gaps in tests; the code needed no change.
  - Each Review Focus item checked deliberately with 33 mutations in a throwaway clone, each applied alone and its tests run. 28 were caught at once; the five that survived were in the tests of Review Focus 1 and 3:
    - Important (finding 1): the tests of the mappings passed with the write queue removed, with the whole memory written over the file (a mapping removed by hand came back), and with the memory updated only after the write (the answer of the build that found a mapping would lack it; index.mjs relies on it).
    - Minor (finding 2): the test of a selection whose repository entry expired during its build ended 5 s past the expiry, so removing `keep: false`, or loosening `< 1` to `< 0`, passed. A build ending in its entry's last second gives a TTL of 0, which node-cache reads as "never expires".
  - Both fixed in 147191f `test: the mappings written one after the other, a hand removal kept, the answer's mapping, a build ending in its entry's last second`. The concurrent test holds the first write at its rename, a mapping removed by hand stays removed, the mapping is read from memory before the write is awaited, and a build ending in its entry's last second is not kept. Each assertion failed first against its mutation and passes on the code. Scoped re-review (a fresh Sonnet subagent, 147191f only): no finding. Each mutation fails exactly the assertion written for it, the tracked tests ran 30 times with no failure, nothing in the passing path depends on timing, and `npm test` gave 529 / 527 / 2 skipped / 0 fail.
  - Run on the built code, beyond the build's checks:
    - pitfalls 9 and 10 in headless Chrome over CDP, 8 of 8: Apply pushes one entry and keeps `q=`; Back and Forward push none; a late answer of a replaced load is dropped, A → B → A included (the first answer of A, truncated, came in during the second load of A and was not rendered);
    - Decision 18's glue end to end, on the non-fixture server with `fetch` replaced by a preload answering from the fixture world (no request left the machine): the first answer carries the mapping its build grew, and `tracked.json` gets it without `updatedAt`; two first loads at once both reach the file; the SYNC route lists nothing within 120 s;
    - Decision 12 on real code paths: `tracked.json` lost `products.oslc`, the server restarted, and each tab's check met the 404. An explicit tab replaced its entry with `?repository=products.web.oslc&jira=PRDOSLC` (10 rows, no push); a bare tab loaded again (117 rows) and stayed bare;
    - the owner's first start with a pre-PR 2 `config.js` and no `tracked.json` (the file written, 6 repositories, 3 Jira projects, nothing sent), and an invalid `tracked.json` (`"../secrets"`: exit 1, the file untouched);
    - the CRLF of the five files kept.
  - Not checked: the real Bitbucket and Jira (the glue ran against a fake); the page's unresolved 404 on real code paths (it needs a server that disagrees with its own `/api/tracked`; the build checked it with `fetch` faked); the filter pass (no page file changed in this stage, so the build's figures stand).
  - No issue filed: both findings were fixed.
  - `npm test` after it: 529 tests, 527 pass, 2 skipped, 0 fail (+1: the hand-removal test).

**Remains**
- The merge of PR 2 (the owner's).
- PR 3 (#160): the admin page, the catalogue, the mapping scan.
- PR 3's plan: a tracked set changed by a restart reaches an open tab only through `mappings` (repositories), never `jiraProjects`: the answers or the 404 path should refresh the whole tracked body (final review, Minor 2).
- ~~At release (the owner's): the version and the changelog (Decision 15).~~ Released in 4.0.0 (2026-12-26).

**Open minors (not planned)** (from the task reviews; the final review triaged them: they can wait)
- `tracked.mjs`: a failed mapping write keeps its pending additions, but the same keys found again add nothing new, so the write is retried only when a new key appears.
- `tracked.mjs` tests: no test of a read failure other than a missing file at start, of the mapping write meeting a missing file, of the pending additions kept after a failed write, of a failed first-start write still opening the store.
- `public/tree-toggle.js`: `migrateCollapseStates` removes each old entry before writing the merged one, so a failed write loses the old folds.
- `public/selection.js`: "everything" is told by counting names (sound while a selection holds tracked names only).
- `public/selection-panel.js`: a press-drag ending outside the panel closes it; the panel stays open across a selection change it did not make (Back, the 404 path's reload).
- At `?jira=PRDOSLC` the Collapse all / Expand all toolbar shows above the "No open pull request…" message, with nothing to fold.
- In a Jira-only selection, the no-match message still reads "No pull request matches the filters" when the filters hide every orphaned issue.

**No change (triaged by the final review)**
- The 4-at-a-time test settles with `setImmediate` turns (`mostAtOnce` covers it).
- The wording of project-data.mjs's comment on the listings.
- The fixtures' `?? []` for an unknown name (index.mjs validates the names first).
- The fixtures' `buildSyncStatuses` relies on `generateSyncStatuses` reading `pullRequests` only.
- `trackedNames` shadows its own name in selection.js.
- The tick functions return the same object for an unknown name (the panel lists tracked names only).
- `jiraProjectsByRepository` cuts at the first `/` with no `indexOf` guard (pull-request keys always hold one).
- `refreshTracked` paints its stale-page message before its generation check (staleness is the server's).

**By design**
- PR 2 matches the tracked repository names against `destination.repository.name`, the name a pull request gives its repository (its key, the collapse keys, the mappings). The code already relies on that name being the slug: the commit counts and SYNC put the source repository's `repository.name` in Bitbucket URLs (the destination's, but for a fork), while the listing uses the tracked slug itself. If a name differed from its slug (its case, say), the tree header would show it, and that repository's mappings and folds would not follow (plan review).
- Fixture mode has a fixed tracked set: the 404 "Not tracked" of a check after a restart cannot be reproduced there (Decision 12).
- Tab out of the open panel leaves it open (non-modal, Decision 16): `j`/`k` then act on the tree where the focus went, and Escape there does not close the panel.
- The test `fixture mode neither reads nor writes tracked.json` pins the write half (mtime); the read half is index.mjs in plain sight.
