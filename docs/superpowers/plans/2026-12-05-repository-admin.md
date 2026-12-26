# Admin Page, Catalogue and Mapping Scan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PR 3 of topic #157 (sub-issue #160): an admin page chooses the tracked repositories and Jira projects among everything the tokens see (the catalogue), reads the mapping of a repository on demand (the scan) and saves the tracked set to `tracked.json` while the server runs; `projects.js` goes. An open dashboard tab follows a Save at its next check.

**Architecture:** `tracked.mjs`'s store runs over a document, the file or memory (fixture mode), and gains `save` (the tracked sets, changed in place) and `replaceMappings` (a scan's dated mapping), on the one write queue of the mapping growth. `catalogue.mjs` reads the workspace's repositories and the site's Jira projects; `cache.mjs` keeps it an hour; `project-data.mjs` scans a repository under the listings limiter. index.mjs adds `GET /api/catalogue`, `POST /api/scan` and `PUT /api/tracked`, the first state-changing routes, behind JSON-only, page-build and catalogue checks; a selection entry is keyed by the store's revision, so a Save that changes the tracked Jira projects is read by the next build. The page gets a pure module (`admin-model.js`), the admin page (`admin.html`, `admin.js`) reusing selection.js's linked ticks over the catalogue, a gear link in the dashboard's banner, the "nothing tracked" state, and every answer's tracked set adopted by an open tab.

**Tech Stack:** Node.js 20.11+ ES modules, Express 5, node-cache 5, built-in `fetch`, `node:test`; vanilla ES modules in `public/`, no build step.

**Spec:** `docs/superpowers/specs/2026-12-05-repositories-instead-of-projects-design.md`: §1 to §5 (the anti-goals: a name from a request body reaching an Atlassian URL unmatched, a Bitbucket or Jira name through `innerHTML`, `tracked.json` written by a cross-site request), §6.3's PR 3 lines, §6.6 whole (with its "Changed on 2026-12-05 (owner, mockups)" passage), §6.7's last paragraph, §6.9 (PR 3), §7, §9's landing order, §10 to §14. Read them before any task; § numbers below are the spec's. PR 2's plan (`docs/superpowers/plans/2026-12-05-repository-selection.md`) is the house format and holds the code this plan builds on (its Decisions 6, 12, 16, 18, and its Status's Remains: Minor 2).

**Chosen design** (the owner, 2026-12-05, every recommendation of one batch of six questions; reference page `.superpowers/brainstorm/19557-1796475176/content/admin-page.html` in this worktree, served by the brainstorming companion or opened as a file):
1. **Layout (1A):** one page, `admin.html`, with the dashboard's banner style: "← Dashboard", the title "Tracked repositories and Jira projects", the theme toggle and the help. Below it a toolbar: one search box over both lists, a "Tracked only" checkbox, the catalogue's age with Refresh (6A). Then the two lists side by side, as in the view's panel: "Repositories" (its count "7 of 267 tracked"), grouped by Bitbucket project, each group a header "SEC_CORE SECollab Core · 3 of 9 tracked" (and "· 1 changed" when the last tick changed one of its repositories), folded unless it holds a ticked or changed repository, a search opening every group with a match; each repository row with its mapping and the mapping's origin at the right end ("SECOLLAB, WEBCMN · from the dashboard's loads", "SECOLLAB · scanned 3 days ago", "not scanned"). "Jira projects" (its count "4 of 279 tracked"), by key: the key, the name, and "N repositories" (or "none known") at the right end. The linked ticks are the view's, "vice versa": ticking a repository ticks its Jira projects, ticking a Jira project ticks the repositories whose mapping names it (one step), unticking a repository unticks the Jira projects no other ticked repository maps to, unticking a Jira project unticks nothing else; what the last tick changed besides the one clicked is highlighted. A footer: "Unsaved: 1 repository and 1 Jira project added" (or "No unsaved change"), Discard and Save (Save the primary button). Under 900 px the columns stack.
2. **Scan (2A):** scan buttons where the repositories are, each saying its request count: at the top "Scan the 37 repositories updated in the last 90 days and never scanned · 37 requests" (100 at most, the most recently updated first: "Scan 100 of the 143 repositories…"); on each group "Scan 4 · 4 requests" (its repositories never scanned); on each row "Scan" (shown on hover or focus, always when never scanned). While a scan runs: "Scanning 12 of 37…", a progress bar and Stop; the other scan buttons are disabled; ticking still works; rows done read "scanned just now", "no Jira key · scanned just now", the row in flight "scanning…". A scan never ticks anything; ticking a repository whose mapping is unknown scans it alone, then ticks its Jira projects.
3. **Save (3A):** the browser asks before leaving with unsaved changes (its own dialog); after Save, above the lists: "Saved at 14:32: 8 repositories and 4 Jira projects tracked. Open dashboard tabs follow at their next check." with a "← Dashboard" link. Discard drops the edit.
4. **Link (4A):** a gear icon among the dashboard banner's icons, before the theme toggle, named "Tracked repositories and Jira projects" (`aria-label` and tooltip); the view's panel is unchanged.
5. **Nothing tracked (5A):** the main pane says "No repository or Jira project is tracked yet. Choose the ones to follow in the admin page." with a "Choose what to track" button (a link to the admin page); the banner button reads "Nothing tracked", disabled.
6. **Catalogue age (6A):** "Catalogue read 12 minutes ago · ↻ Refresh" beside the search box; while it reads, "Reading the catalogue…".

**Baseline** (a0adcd6, 2026-12-05): `npm test` 529 tests, 527 pass, 2 skipped (shells not installed), 0 fail. Filter pass at the SECOLLAB selection's URL (112 rows): see "Baseline measurement" at the end.

## Global Constraints

- `cache.mjs`, `index.mjs`, `.gitignore`, `package-lock.json` and `public/multi-select.js` are CRLF (pitfall 17); `cache.mjs` has no newline after its last `}`. After each edit: `grep -c $'\r$' <file>` equals `wc -l < <file>`, and `git diff --stat <file>` counts only the lines meant. `.gitignore`, `package-lock.json` and `public/multi-select.js` are not touched by this plan.
- Every Atlassian request goes through the injected `fetch` (`atlassianFetch`); a tolerant fetcher rethrows `RateLimitError` (pitfall 3). No command reads `config.js` to call Bitbucket or Jira: the catalogue's real answers are the owner's check (the "Owner check" section).
- A name from a request (query or body) reaches an Atlassian URL or `tracked.json` only after an exact match through a `Set` (#105: `constructor` and `__proto__` are names like any other): the tracked sets for the selection routes, the catalogue for the scan and the Save. The names of `tracked.json` match `^(?!\.\.?$)[A-Za-z0-9._-]+$` and `^[A-Z][A-Z0-9_]*$`; the catalogue leaves out what does not.
- The write routes (`PUT /api/tracked`, `POST /api/scan`): the request guard first (unchanged), then JSON only (415), the page's build (409), `express.json({ limit: '100kb' })` on these two routes only (400, 413), the shape (400), the catalogue (400); every refusal is JSON and writes nothing (Decision 9).
- Bitbucket and Jira names reach the page as text: DOM nodes and `textContent`, never `innerHTML` (pitfall 2, NFR-SEC7: the admin lists 546 names from Atlassian). `admin.html` and the scripts have no inline style, script or handler (pitfall 14, CSP).
- Colours are tokens in both `:root` and `:root[data-theme="dark"]` (pitfall 15); text on `--primary-color` is `--on-accent-text`; a highlighted row's hint stays `--neutral-strong` (4.5:1 on `--selection-changed-bg`).
- Each control is named by its visible text or label, each icon is `aria-hidden`, an icon-only control has an `aria-label` (pitfall 16); no `outline: none`.
- Every `/api` request of the page goes through `apiFetch` (pitfall 9), writes included.
- Fixture mode reads and writes no `tracked.json` and sends nothing to Atlassian (§6.3, §6.7).
- No version, no changelog entry (Decision 24).
- Commits `type: description (#160)`, ending with the `Co-Authored-By:` line the session's attribution reminder gives (relay.md); files added by name; in this worktree one git command per Bash call. `npm test` passes before every commit.

## Review Focus

- A name from a request body that is not in the catalogue: `constructor`, `__proto__`, `toString`, `../products.oslc`, `products.oslc?x`, a number, 101 names, an empty list, a body that is a list. A 400, nothing sent to Atlassian, nothing written. Tests in Task 4.
- A write that is not the admin page's: from another site (the guard's 403, PUT and POST), a form (415: no `Content-Type: application/json`), a tab of another build (409), a body over 100 kB (413), a broken body (400). Each answer JSON, the tracked set unchanged. Tests in Task 4.
- A Save, a scan's mapping and a build's growth written at once, and a hand edit made meanwhile: nothing lost, the queue ends cleanly when a scan replaces a mapping whose growth is being written, an invalid file never overwritten. Tests in Task 1.
- A Save that untracks a Jira project: the next build reads none of its keys (not the answer cached before), a selection naming it gets a 404, an open dashboard tab adopts the new tracked set and loads the selection its URL now gives. Tests in Tasks 4 and 6; the tab in Task 7's browser checks.
- A 429 in the middle of a scan: what was scanned is kept and dated, nothing more is sent, the answer says so, the page stops. Tests in Task 2 (`scanRepositories`: the pause keeps what was scanned; `scanRepository` rethrows it); the route's wiring is index.mjs's glue (Decision 23); the page in Task 7's checks.
- Leaving the admin page with unsaved changes; Discard; a Save refused (the catalogue changed, a pause, a stale page): the draft is kept and the reason shown. Task 7's browser checks.

## Decisions

Numbered for the plan review; each has its recommendation, taken unless the review objects. Open ones are marked.

1. **PR 3 is not split** (*ruled 2026-12-05, plan review: kept*; the rehearsal went through every task at the planned counts). Eight tasks: 1 to 4 the server (the store, the catalogue and the scan, the fixtures, the routes and `projects.js`), 5 to 7 the page (the pure model, the dashboard, the admin page), 8 the documents. If the plan review splits it, the cut is after Task 4: PR 3a ships the routes with `tracked` and `mappings` both in the answers (the page still reads `mappings`), and keeps `projects.js` until PR 3b, which ships the page, drops `mappings`, removes `projects.js` and the documents. Recommendation: one PR, as PR 2's plan review ruled for PR 2: the write routes are four tests away from the page that sends to them, and a split adds a plan review, a build and a PR review. Between Task 4 and Task 6 the answers carry `tracked` and no `mappings`: app.js's `Array.isArray` guard skips the missing field, so an open tab's panel hints wait for a reload; harmless inside one PR. Cost if wrong: one long PR review; the security part (Task 4) is one commit, read on its own.
2. **One store, two documents.** `tracked.mjs`'s logic runs over a document: the file (durable write, read again before each write to keep hand edits, as in PR 2) or memory (fixture mode, `createMemoryTrackedStore`). Fixture mode runs the same code, never touches `tracked.json`, and a fixture Save holds until the server stops. Cost if wrong: a seam in one module.
3. **`save` changes the Sets in place, after the write succeeded,** queued with the mapping writes on the one write queue; it rejects (`TrackedFileError` for an invalid or unreadable file, which is never overwritten; `Error` for a failed write or a name outside the patterns) and the sets stay as they were. The route answers 500 with the reason, which the admin page shows. Cost if wrong: none.
4. **A scan's mapping (`replaceMappings`) is written into memory before any await,** dated, and supersedes a pending growth of the same repository; a growth after it adds to it and keeps its date. Never rejects (it logs, as `addMappings`). Cost if wrong: a mapping one build's growth behind.
5. **What a Save changes while the server runs** (spec §6.6: the sets were the start's in PR 2):
   - the store's two Sets, in place (index.mjs, `selectionFromRequest` and `/api/tracked` read them at each request): a name untracked gets the 404 at once;
   - index.mjs's start-time `trackedJiraProjects` and `trackedIssueKeys` go: each build computes them from the store (a regex over the tracked keys, microseconds);
   - the selection entries hold data built with the tracked Jira projects (the details search, the keys read): the store's `revision` counts the Saves that changed the tracked Jira projects, and a selection entry's key is `r<revision>:<selection key>`, so the next request builds with the new set and the old entries expire on their own (120 s at most). A Save that changes the repositories only keeps every entry (none depends on the tracked repositories);
   - the repository, boards, commit-count, SYNC and catalogue entries depend on no tracked set: unchanged.
   Cost if wrong: during an Atlassian pause, a Save that changes the Jira projects makes the open tabs' selections uncached: 503 until the pause ends (§6.4's rule for any selection not cached).
6. **Every answer of `/api/pull-requests` carries `tracked`** (the whole body of `/api/tracked`) instead of `mappings`, added at send time, outside the hash (PR 2's final review, Minor 2: a tracked set changed by a restart or a Save reached an open tab only through the repositories' mappings, never the Jira projects). The page adopts it (`adoptTracked`, Task 6): when the tracked names changed, it reads the URL against them as the 404 path does (Decision 12 of PR 2) and loads the selection the URL now gives when it differs (the entry replaced when a name was dropped), else it only updates the panel. A bare URL whose "everything" grew or shrank loads again. Cost if wrong: a few hundred bytes per answer; one more load in a tab after a Save.
7. **The catalogue is one cache entry, kept an hour;** `?refresh=1` reads it again even when cached, shared with a read in flight, replacing the entry only on success (a failed refresh keeps the old one; a refresh during a pause answers 503, and the admin page keeps the lists it shows). Its answer is joined at send time with the tracked set (`joinCatalogue`: each name's tracked state, each repository's mapping with its date, and `missing`, the tracked names the catalogue lacks), so a Save or a scan shows at once. Cost if wrong: none.
8. **The scan:** `POST /api/scan` takes 1 to 100 names of the catalogue, each scanned once (one request, the first 50 open pull requests' titles and branches) under the listings limiter (scans and listings share the 4 Bitbucket slots); the keys are read by the builds' rule (the title's keys, else the branch's) against every Jira project of the catalogue; a 429 ends it and keeps what was scanned (503 with `scanned`). Cost if wrong: a scan of 100 waits behind a selection's listings.
9. **The write routes refuse in this order,** each as JSON, nothing written: the request guard's 403 (another site, any method; its tests gain PUT and POST), 415 `JSON only` (no `Content-Type: application/json`, before the body is read: a form of another site cannot send one without a CORS preflight, which the guard refuses), 409 `Page build` (an `X-Page-Build` request header naming another build than the server's; a write with none goes ahead, §6.6), 400 `Body is not JSON` and 413 `Body over 100 kB` (`express.json({ limit: '100kb' })` on these two routes only, its errors answered as JSON), 400 for the shape, 400 `Not in the catalogue` (exact match through a `Set`). `apiFetch` takes request options and sends, on a write, the build it last read. Cost if wrong: the order of two refusals.
10. **A first start with neither `tracked.json` nor `projects.js` tracks nothing and writes the empty `tracked.json`:** one rule ("written at the first start", PR 2's Decision 4), and the dashboard points to the admin page (5A). A `projects.js` the user kept is still read when `tracked.json` is missing (the migration of §6.3). Cost if wrong: a user who adds a `projects.js` afterwards deletes `tracked.json` first.
11. **A `config.js` still requiring `./projects`** stops the start with a message naming the two lines (§6.3), recognised by `configRequiresProjects(error)` (tracked.mjs, tested on a real `import()` failure in a temporary directory). index.mjs prints it with `console.error`: `config.js` is imported before the log files are opened, so error.log does not get it. No test writes a `config.js` into the project directory (the owner's real one lives in the main checkout). Cost if wrong: the glue is read and run by the start check (Task 4 Step 6), not by a test.
12. **The fixture catalogue:** the six tracked repositories and three untracked ones in their two Bitbucket projects (`products.secollab.docs` updated 20 days ago, `products.secollab.server` 200 days, `products.oslc.samples` 60 days), five Jira projects (DOCS and WEBOSLC untracked), names invented. The fixture scan reads the first 50 world pull requests of a tracked repository, fixed titles for an untracked one. A repository tracked by a fixture Save has no pull request. Cost if wrong: fixture data only.
13. **The admin's linked ticks are selection.js's,** over a universe built from the catalogue (`adminUniverse`: every repository with the catalogue's Jira projects of its mapping, every Jira project of the catalogue): the same "vice versa" (one step) as the view, as §6.6 says. Ticking a Jira project ticks every repository of the catalogue whose known mapping names it, tracked or not. Cost if wrong: none (one rule for two places).
14. **"Never scanned" is a repository whose mapping has no `updatedAt`** (unknown, or grown by the builds): those are the scan buttons' candidates (2A). **Ticking a repository whose mapping is unknown** (`null`: nothing read, nothing grown) ticks it at once and scans it alone; when the scan answers and the repository is still ticked, its Jira projects tick and are highlighted, as a tick of a known repository would. Cost if wrong: a grown mapping (partial) is offered for scanning, which reads it whole.
15. **The page scans in batches of 5 names,** one request at a time, so the progress moves and Stop takes effect after the batch in flight (5 requests at most). While a batch scan runs the other scan buttons are disabled (2A); a tick's own scan is sent at once, outside the batches. Cost if wrong: the progress moves by 5.
16. **Tracked names the catalogue lacks** (*plan review: kept*; a deleted repository left tracked would fail every build that lists it, so one Save drops it) (`missing`: a repository deleted or renamed, a Jira project archived) cannot be saved (a Save names the catalogue only), so the page drops them from its draft at load: the footer shows them as removed ("Unsaved: 1 repository removed"), and a note above the lists names them: "Not found in Bitbucket or Jira, so unticked: products.old. Save to stop tracking them." A state the mockups did not show (*My call*). Cost if wrong: one note, worded again.
17. **"Tracked only" shows the items ticked in the draft and those the last tick changed,** so an untick stays in sight until the next tick; it is a view of the lists, not a tick. Cost if wrong: an unticked row stays one tick longer.
18. **Groups:** sorted by Bitbucket project key (a repository without one in a last group, "No Bitbucket project"), the repositories by name. With a search (trimmed, any case: a repository's name, a Jira project's key or name), the groups without a match are hidden. A group is open when the user opened it, closed when the user closed it, and otherwise, with a search, open, without one, open when it holds a ticked or changed repository; its toggle is a button with `aria-expanded`. The toggles of a search are kept apart from the others and forgotten when the search text changes (*changed on 2026-12-05, plan review*: a toggle did nothing during a search, then folded its group once the search was cleared), so a search opens every group with a match and leaves the folds made without it as they were. The counts read the draft. Cost if wrong: a fold rule.
19. **"← Dashboard"** goes to the dashboard view the gear was clicked from: the gear's `click` stores the dashboard's URL in the tab's sessionStorage (`prTree.dashboardView`), and the admin page takes it when it is this server's dashboard (same origin, path `/` or `/index.html`: the view and its filters come back), else `./`. *Changed on 2026-12-05, plan review*: it read `document.referrer`, which is always empty, the server sending `Referrer-Policy: no-referrer` (NFR-SEC8, #110, kept). It is a link: the browser's own "Leave site?" applies to it (3A). Cost if wrong: the bare dashboard after an admin page opened in a tab whose gear was never clicked (a middle click, a bookmark); in a tab whose gear was, the last view it stored.
20. **The admin page reuses the dashboard's shell:** `theme-bootstrap.js`, app-shell.js's theme toggle and help (two functions exported: `initializeTheme`, `initializeHelpModal`), the help `<dialog>` markup, and the page-updated indicator (a stale admin tab offers the reload; a write it sends gets the 409), its tooltip the admin page's own (*plan review*: the dashboard's spoke of the selection and the SYNC statuses; `initializePageUpdatedButton` takes a `title`). Cost if wrong: two exports.
21. **Nothing tracked:** `selectionButtonText` says "Nothing tracked" when the tracked set is empty, the panel's button is disabled, and the main pane shows the message of 5A with a "Choose what to track" link styled as the primary button. Unlike "nothing selected" (a message only, the owner's PR 2 choice), it has a link: the admin page is the only way forward. Such a tab has no selection, so no check: when it is shown again it reads `/api/tracked` (`checkTrackedSet`: one read at a time, an answer a load made late dropped) and adopts it (`adoptTracked`), so a Save made in another tab reaches it and an unchanged set leaves the message as it is (*plan review*: it never did). Cost if wrong: one message; one `/api/tracked` request each time such a tab is shown.
22. **The ages are the page's,** computed from `readAt` and `updatedAt` against the page's clock and written again every minute: "just now", "N minutes ago", "N hours ago", "N days ago" (singular for 1). Cost if wrong: an age off by the clocks' difference.
23. **index.mjs's composition outside fixture mode is read and started, not tested** (*ruled 2026-12-05, plan review: kept*; a test would have to write config.js into the project directory, which no test may; the plan review ran it against the fake-Atlassian preload: the catalogue paged, a 429 in the middle of a scan answering 503 with what was scanned written and nothing sent after it, the pause, a Save), as PR 2's Decision 18: the config message, the catalogue wiring, the scan through `projectData.scanRepository`. Fixture mode runs every route end to end (Task 4's server tests), and the start check of Task 4 Step 6 runs the config paths. Recommendation: the PR review reads the glue and runs it against the fake-Atlassian preload PR 2's review used. Cost if wrong: a wiring slip found at the owner's first scan.
24. **No version, no changelog in PR 3** (§6.9; the version is the owner's call at release). Cost if wrong: one line at release.

---

### Task 1: The tracked store: Save, scanned mappings, revision, the memory document (`tracked.mjs`)

**Files:**
- Modify: `tracked.mjs`, `test/tracked.test.mjs`

**Interfaces:**
- Produces:
  - `isRepositoryName(name: string): boolean`, `isJiraProjectKey(key: string): boolean` (the two patterns, exported);
  - `openTrackedStore({ filePath, readProjects: () => object | null, log, fileSystem? }): Promise<TrackedStore>` (as today; `readProjects` may return `null`: nothing tracked);
  - `createMemoryTrackedStore(content: object, { log? } = {}): TrackedStore` (validated like the file, `TrackedFileError` with the source `the fixture tracked set`; synchronous);
  - `TrackedStore = { repositories: Set<string>, jiraProjects: Set<string>, readonly revision: number, body(), allMappings(): Map<string, { jiraProjects: string[], updatedAt?: string }>, addMappings(found): Promise<boolean>, replaceMappings(found: Map<string, Iterable<string>>, updatedAt: string): Promise<boolean>, save({ repositories: string[], jiraProjects: string[] }): Promise<void> }`;
  - `configRequiresProjects(error: unknown): string | null`.

- [x] **Step 1: Write the failing tests**

In `test/tracked.test.mjs`: the import becomes `import { openTrackedStore, createMemoryTrackedStore, selectionFromRequest, configRequiresProjects, TrackedFileError } from '../tracked.mjs';`, plus `import { pathToFileURL } from 'node:url';`. The header comment adds "the Saves of the admin page and the mappings its scans date". Add a helper after `readJson`:

```js
// Holds the first rename of a write until released: the writes queued meanwhile must wait for it
function holdingFirstRename() {
    let reads = 0;
    let reachRename;
    const renameReached = new Promise(resolve => { reachRename = resolve; });
    let release;
    const released = new Promise(resolve => { release = resolve; });
    let renames = 0;
    const fileSystem = {
        ...fsPromises,
        readFile: async (...args) => { reads++; return fsPromises.readFile(...args); },
        rename: async (...args) => {
            if (++renames === 1) {
                reachRename();
                await released;
            }
            return fsPromises.rename(...args);
        }
    };
    return { fileSystem, renameReached, release, reads: () => reads, resetReads: () => { reads = 0; } };
}
const turns = async count => { for (let turn = 0; turn < count; turn++) await new Promise(resolve => setImmediate(resolve)); };
```

Then the tests:

```js
test('a save replaces the tracked sets in the file and in place in memory, keeps the mappings, their dates and the fields not known, and counts the changes of the Jira projects (#160)', async t => {
    const filePath = trackedFile(t, {
        version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'],
        mappings: { 'repo-a': { jiraProjects: ['PROJ'], updatedAt: '2026-12-01T10:00:00Z' }, 'repo-x': { jiraProjects: ['OTHER'] } },
        note: 'kept'
    });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    const { repositories, jiraProjects } = store;
    assert.equal(store.revision, 0);
    await store.save({ repositories: ['repo-x', 'repo-a', 'repo-x'], jiraProjects: ['PROJ'] });
    assert.equal(store.revision, 0, 'the same Jira projects');
    assert.equal(store.repositories, repositories, 'the same Set, changed in place: index.mjs holds it');
    assert.deepEqual([...store.repositories].sort(), ['repo-a', 'repo-x']);
    await store.save({ repositories: ['repo-x'], jiraProjects: ['OTHER', 'PROJ'] });
    assert.equal(store.revision, 1);
    assert.equal(store.jiraProjects, jiraProjects);
    assert.deepEqual(readJson(filePath), {
        version: 1, repositories: ['repo-x'], jiraProjects: ['OTHER', 'PROJ'],
        mappings: { 'repo-a': { jiraProjects: ['PROJ'], updatedAt: '2026-12-01T10:00:00Z' }, 'repo-x': { jiraProjects: ['OTHER'] } },
        note: 'kept'
    });
    assert.deepEqual(store.body(), { repositories: [{ name: 'repo-x', jiraProjects: ['OTHER'] }], jiraProjects: ['OTHER', 'PROJ'] });
});

test('a save over an invalid tracked.json, one that cannot be written, or one naming what a tracked set cannot hold is refused: the file and the sets stay as they were, and the next save goes through (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {} });
    let failRename = false;
    const fileSystem = { ...fsPromises, rename: async (...args) => { if (failRename) throw new Error('disk full'); return fsPromises.rename(...args); } };
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log, fileSystem });
    writeFileSync(filePath, '{ "version": 1, "repositories": ['); // a hand edit half saved
    await assert.rejects(store.save({ repositories: ['repo-b'], jiraProjects: ['PROJ'] }),
        error => error instanceof TrackedFileError && /^tracked\.json: not JSON/.test(error.message));
    assert.equal(readFileSync(filePath, 'utf8'), '{ "version": 1, "repositories": [');
    writeFileSync(filePath, JSON.stringify({ version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {} }));
    failRename = true;
    await assert.rejects(store.save({ repositories: ['repo-b'], jiraProjects: ['OTHER'] }), /disk full/);
    failRename = false;
    await assert.rejects(store.save({ repositories: ['../repo'], jiraProjects: [] }), /"\.\.\/repo" is not a repository name/);
    await assert.rejects(store.save({ repositories: [], jiraProjects: ['proj'] }), /"proj" is not a Jira project key/);
    assert.deepEqual([[...store.repositories], [...store.jiraProjects], store.revision], [['repo-a'], ['PROJ'], 0]);
    assert.deepEqual(readJson(filePath).repositories, ['repo-a']);
    await store.save({ repositories: ['repo-b'], jiraProjects: ['PROJ'] });
    assert.deepEqual(readJson(filePath).repositories, ['repo-b']);
});

test('a save waits for a mapping write in flight, and both reach the file (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {} });
    const holding = holdingFirstRename();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log, fileSystem: holding.fileSystem });
    holding.resetReads();
    const grown = store.addMappings(new Map([['repo-a', ['PROJ']]]));
    await holding.renameReached;
    const saved = store.save({ repositories: ['repo-a', 'repo-b'], jiraProjects: ['OTHER', 'PROJ'] });
    await turns(20);
    assert.equal(holding.reads(), 1, 'the save waits for the write in flight');
    assert.deepEqual([...store.repositories], ['repo-a'], 'nothing changed before its write');
    holding.release();
    assert.deepEqual(await Promise.all([grown, saved]), [true, undefined]);
    assert.deepEqual(readJson(filePath), { version: 1, repositories: ['repo-a', 'repo-b'], jiraProjects: ['OTHER', 'PROJ'], mappings: { 'repo-a': { jiraProjects: ['PROJ'] } } });
});

test('a scan replaces and dates the mapping of each repository it read, tracked or not, untracked Jira projects kept; memory first; a later growth adds to it, keeping the date (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: { 'repo-a': { jiraProjects: ['OLD', 'PROJ'] } } });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    const date = '2026-12-05T14:00:00.000Z';
    const written = store.replaceMappings(new Map([['repo-a', ['WEB', 'PROJ']], ['repo-z', []], ['bad name', ['PROJ']], ['repo-b', ['proj', 'WEB']]]), date);
    // Before any await: the answer of the scan reads them
    assert.deepEqual(store.body().repositories, [{ name: 'repo-a', jiraProjects: ['PROJ'] }]);
    const scanned = {
        'repo-a': { jiraProjects: ['PROJ', 'WEB'], updatedAt: date },
        'repo-b': { jiraProjects: ['WEB'], updatedAt: date },
        'repo-z': { jiraProjects: [], updatedAt: date }
    };
    assert.deepEqual(Object.fromEntries(store.allMappings()), scanned);
    assert.equal(await written, true);
    assert.deepEqual(readJson(filePath).mappings, scanned);
    assert.equal(await store.addMappings(new Map([['repo-a', ['OTHER']]])), true);
    assert.deepEqual(readJson(filePath).mappings['repo-a'], { jiraProjects: ['OTHER', 'PROJ', 'WEB'], updatedAt: date });
    assert.deepEqual(store.allMappings().get('repo-a'), { jiraProjects: ['OTHER', 'PROJ', 'WEB'], updatedAt: date });
});

test('a scan during a mapping write in flight: the write ends cleanly, the scan\'s mapping replaces what it wrote (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {} });
    const holding = holdingFirstRename();
    const { lines, log } = logs();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log, fileSystem: holding.fileSystem });
    const grown = store.addMappings(new Map([['repo-a', ['GROWN']]]));
    await holding.renameReached;
    const replaced = store.replaceMappings(new Map([['repo-a', ['SCANNED']]]), '2026-12-05T14:00:00.000Z');
    holding.release();
    assert.deepEqual(await Promise.all([grown, replaced]), [true, true]);
    assert.deepEqual(lines.error, []);
    assert.deepEqual(readJson(filePath).mappings['repo-a'], { jiraProjects: ['SCANNED'], updatedAt: '2026-12-05T14:00:00.000Z' });
});

test('a growth found again after a scan replaced its mapping during a write reaches the file: the write in flight clears only the pending entry it took (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['K', 'L'], mappings: {} });
    const holding = holdingFirstRename();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log, fileSystem: holding.fileSystem });
    const grown = store.addMappings(new Map([['repo-a', ['K']]]));
    await holding.renameReached;
    const replaced = store.replaceMappings(new Map([['repo-a', ['L']]]), '2026-12-05T14:00:00.000Z');
    const grownAgain = store.addMappings(new Map([['repo-a', ['K']]]));
    holding.release();
    await Promise.all([grown, replaced, grownAgain]);
    const expected = { jiraProjects: ['K', 'L'], updatedAt: '2026-12-05T14:00:00.000Z' };
    assert.deepEqual(store.allMappings().get('repo-a'), expected);
    assert.deepEqual(readJson(filePath).mappings['repo-a'], expected);
});

test('the in-memory store of fixture mode keeps the same rules and writes no file (#160)', async () => {
    const store = createMemoryTrackedStore({ version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: { 'repo-a': { jiraProjects: ['PROJ'] } } });
    assert.deepEqual(store.body(), { repositories: [{ name: 'repo-a', jiraProjects: ['PROJ'] }], jiraProjects: ['PROJ'] });
    assert.equal(await store.addMappings(new Map([['repo-a', ['OTHER']]])), true);
    await store.save({ repositories: ['repo-a', 'repo-b'], jiraProjects: ['OTHER', 'PROJ'] });
    assert.equal(store.revision, 1);
    assert.deepEqual(store.body().repositories, [{ name: 'repo-a', jiraProjects: ['OTHER', 'PROJ'] }, { name: 'repo-b', jiraProjects: [] }]);
    assert.throws(() => createMemoryTrackedStore({ version: 1, repositories: ['../x'], jiraProjects: [] }),
        error => error instanceof TrackedFileError && /^the fixture tracked set: "\.\.\/x" is not a repository name/.test(error.message));
});

test('a first start with neither tracked.json nor projects.js tracks nothing and writes the empty file (#160)', async t => {
    const filePath = trackedFile(t);
    const { lines, log } = logs();
    const store = await openTrackedStore({ filePath, readProjects: () => null, log });
    assert.deepEqual(store.body(), { repositories: [], jiraProjects: [] });
    assert.deepEqual(readJson(filePath), { version: 1, repositories: [], jiraProjects: [], mappings: {} });
    assert.match(lines.access.at(-1), /^tracked\.json written: nothing tracked \(no projects\.js\), choose the repositories in the admin page/);
});

test('a config.js still requiring ./projects is recognised, with the two lines to remove; any other failure is not (#160)', async t => {
    const directory = mkdtempSync(path.join(tmpdir(), 'pr-tree-config-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(path.join(directory, 'config.js'), "const projects = require('./projects');\nmodule.exports = { projects: projects };\n");
    writeFileSync(path.join(directory, 'other.js'), "require('./no-such-module');\nmodule.exports = {};\n");
    const failureOf = file => import(pathToFileURL(path.join(directory, file)).href).then(() => null, error => error);
    assert.equal(configRequiresProjects(await failureOf('config.js')),
        "config.js requires ./projects, which is gone: remove the lines `const projects = require('./projects');` and `projects: projects,` from config.js, then start again");
    assert.equal(configRequiresProjects(await failureOf('other.js')), null);
    assert.equal(configRequiresProjects(new SyntaxError('Unexpected token')), null);
    assert.equal(configRequiresProjects(undefined), null);
});
```

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/tracked.test.mjs`
Expected: FAIL: the file fails to load as a whole (`does not provide an export named …`: Node 24 names `configRequiresProjects`, one of the missing exports).

- [x] **Step 3: Implement**

`tracked.mjs`, the header: the tracked repositories and Jira projects (read at start, changed by the admin page's Save, never by a hand edit while the server runs: that one is read at the next start), their mappings (grown by the builds, replaced and dated by the scans), the names a request may carry; the file is the store's document, fixture mode's document is memory. It does not fetch anything.

- `isRepositoryName` and `isJiraProjectKey` export the two patterns (`parseTracked` uses them).
- **Documents.** `fileDocument(filePath, fileSystem)` → `{ name: path.basename(filePath), read, write }`: `read()` resolves the text, `undefined` on `ENOENT`, and throws `TrackedFileError(`${name}: cannot be read (${message})`)` otherwise; `write(text)` is `writeFileDurably(filePath, text, { fileSystem })`. `memoryDocument(name, text)` → `read` resolves the text held, `write` replaces it.
- **`openTrackedStore`** keeps its steps (temporary files removed, file read, first start), through the file document. At a first start, `readProjects()` returning `null` (or `undefined`) means empty sets; the access line is then `tracked.json written: nothing tracked (no projects.js), choose the repositories in the admin page`, otherwise today's. It then returns `createStore({ document, tracked, log })`.
- **`createMemoryTrackedStore(content, { log = { access() {}, error() {} } } = {})`:** `parseTracked(JSON.stringify(content), 'the fixture tracked set')`, then `createStore` over `memoryDocument('the fixture tracked set', serialize(tracked))`.
- **`createStore({ document, tracked, log })`** (internal) holds:
  - `repositories`, `jiraProjects`: the Sets, created once, changed in place by `save`;
  - `memory`: each repository's Jira projects (as today), `dates`: each repository's `updatedAt` read from the file or set by a scan;
  - `pending` (additions not written, as today) and `replacements` (`Map<name, { jiraProjects: string[], updatedAt }>` not written);
  - `revision`, 0 at start;
  - `writing`, the queue (a promise chain that never rejects).
- **The one writer** `write(change, { strict })`: queued behind `writing` (`const result = writing.then(() => writeDocument(change, strict)); writing = result.catch(() => {}); return result;`). `writeDocument` takes snapshots of `pending` and `replacements`, reads the document (missing: the current sets with every mapping of memory, dated where `dates` has one; invalid: `TrackedFileError`), builds the mappings of the file then sets each replacement (`{ ...existing, jiraProjects, updatedAt }`), then adds each pending addition (sorted union, the file's other fields kept, as today), applies `change` (`content => content`, or a save's), writes `serialize(content)`. On a failure: with `strict` it rethrows (nothing logged); otherwise it logs as today (`${message}: the mappings are written at the next change` for a `TrackedFileError`, `Error writing ${document.name}: ${message}` otherwise) and resolves `false`. On success it removes the keys it wrote from a `pending` entry only when that entry is still the one it took (`taken = new Map(pending)` beside the snapshot; `pending.get(name) === taken.get(name)`): a scan deleted it meanwhile, and a later growth made a new one, not written yet (Review Focus 3; without the check the scan's write loses that growth on disk), from `replacements` each entry that is still the snapshot's object (`replacements.get(name) === written`), and resolves `true`. With nothing pending, nothing replaced and no change, it resolves `false` without reading.
- **`addMappings(found)`** as today (memory and `pending` before any await), then `write(null, { strict: false })`.
- **`replaceMappings(found, updatedAt)`**: for each repository whose name passes `isRepositoryName`, its keys filtered by `isJiraProjectKey`, sorted, once each: `memory.set(name, new Set(keys))`, `dates.set(name, updatedAt)`, `pending.delete(name)` (an earlier growth is superseded), `replacements.set(name, { jiraProjects: keys, updatedAt })`; all before any await. Nothing valid: resolves `false`. Otherwise `write(null, { strict: false })`.
- **`save({ repositories: names, jiraProjects: keys })`**: an `async` function. Checks each name with `isRepositoryName` (`throw new Error(`"${name}" is not a repository name`)`) and each key with `isJiraProjectKey` (`"${key}" is not a Jira project key`) before anything. Sorts and dedupes both. Then `await write(content => ({ ...content, repositories: sortedNames, jiraProjects: sortedKeys }), { strict: true })`. After the write: `jiraChanged` = the sorted keys differ from the Set's sorted content; clear and refill both Sets in place; `revision += 1` when `jiraChanged`; `log.access(`${document.name} saved: ${names} repositories, ${keys} Jira projects`)`. Resolves `undefined`.
- **`allMappings()`**: a new `Map` sorted by name: each repository of `memory` → `{ jiraProjects: sorted, ...(dates.has(name) ? { updatedAt } : {}) }`.
- **`body()`** unchanged (it reads the Sets).
- **`get revision()`** on the returned object.
- **`configRequiresProjects(error)`**: `error?.code === 'MODULE_NOT_FOUND' && /^Cannot find module '\.\/projects(?:\.js)?'/.test(error.message)` gives the message of the test, otherwise `null`. JSDoc: index.mjs prints it when `config.js` fails to load.

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/tracked.test.mjs test/sync-cache.test.mjs test/durable-file.test.mjs`
Expected: PASS, every test (the 9 tracked tests of PR 2 unchanged).

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS, 538 tests (529 + 9), 2 skipped.

```bash
git add tracked.mjs test/tracked.test.mjs
git commit -m "feat: the tracked store saves the tracked sets and dates the scanned mappings; one store over a file or memory (#160)"
```

---

### Task 2: The catalogue and the scan (`catalogue.mjs`, `cache.mjs`, `project-data.mjs`, `project-assembly.mjs`)

**Files:**
- Create: `catalogue.mjs`, `test/catalogue.test.mjs`
- Modify: `cache.mjs` (CRLF, no final newline), `project-data.mjs`, `project-assembly.mjs`, `test/cache.test.mjs`, `test/project-data.test.mjs`, `test/project-assembly.test.mjs`

**Interfaces:**
- Consumes: `isRepositoryName`, `isJiraProjectKey` (Task 1).
- Produces:
  - `project-assembly.mjs`: `issueKeysOf(pullRequest, jiraRegex): string[]` (the title's keys, else the branch's, upper-cased), `jiraProjectOf(key): string`; `createJiraIssuesMap` and `jiraProjectsByRepository` use them;
  - `project-data.mjs`: `scanRepository(repoName: string, jiraRegex: RegExp): Promise<string[]>` (the Jira projects, sorted, once each), from the factory;
  - `catalogue.mjs`: `createCatalogue({ fetch, workspace, bbAuth, jiraSiteName, jiraAuth, log, timeoutMs = 30000 })` → `{ readCatalogue(): Promise<{ repositories: { name, project: { key, name } | null, updatedOn }[], jiraProjects: { key, name }[] }> }`; `joinCatalogue(catalogue, store)` → the answer of `GET /api/catalogue`; `scanRepositories({ names, jiraRegex, scanRepository, store, now? })` → `Promise<{ scanned, failed, rateLimited }>` (the work of `POST /api/scan` once its names are checked);
  - `cache.mjs`: `getCachedCatalogue(readCatalogue: () => Promise<object>, { refresh = false } = {}): Promise<object>`.

- [x] **Step 1: Write the failing tests**

`test/project-assembly.test.mjs`: the import gains `issueKeysOf, jiraProjectOf`.

```js
test('issueKeysOf: the keys of a pull request\'s title, or of its branch when the title names none; it needs neither the repository nor the id (the scan reads titles and branches only)', () => {
    const regex = issueKeyRegex(['PROJ', 'OTHER']);
    assert.deepEqual(issueKeysOf({ title: 'PROJ-1 and other-2', source: { branch: { name: 'feature/PROJ-3' } } }, regex), ['PROJ-1', 'OTHER-2']);
    assert.deepEqual(issueKeysOf({ title: 'no key', source: { branch: { name: 'AB_251205_proj-4_Slug' } } }, regex), ['PROJ-4']);
    assert.deepEqual(issueKeysOf({ title: 'no key' }, regex), []);
    assert.equal(jiraProjectOf('SE_2-12'), 'SE_2');
});
```

`test/cache.test.mjs`: the import gains `getCachedCatalogue`. Add, at the end:

```js
test('the catalogue is kept one hour; a refresh reads it again at once, shared with a read in flight, and replaces it only when the read succeeds (#160)', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        let reads = 0;
        const reading = value => async () => { reads++; return value; };
        assert.equal(await getCachedCatalogue(reading('first')), 'first');
        mock.timers.tick(3599 * 1000);
        assert.equal(await getCachedCatalogue(reading('again')), 'first');
        assert.equal(await getCachedCatalogue(reading('refreshed'), { refresh: true }), 'refreshed');
        assert.equal(await getCachedCatalogue(reading('again')), 'refreshed');
        await assert.rejects(getCachedCatalogue(async () => { reads++; throw new Error('Bitbucket down'); }, { refresh: true }), /Bitbucket down/);
        assert.equal(await getCachedCatalogue(reading('again')), 'refreshed', 'a failed refresh keeps the entry');
        const [one, other] = await Promise.all([getCachedCatalogue(reading('shared'), { refresh: true }), getCachedCatalogue(reading('not read'), { refresh: true })]);
        assert.deepEqual([one, other], ['shared', 'shared']);
        mock.timers.tick(3601 * 1000);
        assert.equal(await getCachedCatalogue(reading('later')), 'later');
        assert.equal(reads, 5);
    } finally {
        mock.timers.reset();
    }
});
```

`test/project-data.test.mjs`: `import { issueKeyRegex } from '../project-assembly.mjs';`. Add, after `a selection reads its repositories 4 at a time…`:

```js
test('a scan sends one request, the first 50 open pull requests of a repository, titles and branches only, and answers the Jira projects of their keys, the title first (#160)', async () => {
    const { scanRepository, requests } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [[
        { title: 'PROJ-1 fix', source: { branch: { name: 'feature/OTHER-2' } } },
        { title: 'no key', source: { branch: { name: 'FR_251205_OTHER-3_Slug' } } },
        { title: 'release-3 and xSE-4', source: { branch: { name: 'main' } } }
    ], [{ title: 'SE-9 on the second page', source: { branch: { name: 'x' } } }]] } }));
    assert.deepEqual(await scanRepository('repo-a', issueKeyRegex(['OTHER', 'PROJ', 'SE'])), ['OTHER', 'PROJ']);
    assert.deepEqual(requests.map(request => request.url), [`${bitbucket('repo-a')}/pullrequests?state=OPEN&pagelen=50&fields=values.title,values.source.branch.name`]);
    assert.equal(requests[0].options.headers.Authorization, `Basic ${bbAuth}`);
});

test('scans share the 4 slots of the listings; a failed scan rejects, a rate-limit pause passes through (#160)', async () => {
    const names = ['repo-1', 'repo-2', 'repo-3', 'repo-4', 'repo-5'];
    const holding = holdingListings(fakeAtlassian({ pullRequests: Object.fromEntries(names.map(name => [name, [[{ title: 'PROJ-1', source: { branch: { name: 'x' } } }]]])) }));
    const { scanRepository, listRepositoryPullRequests } = setUp(holding);
    const regex = issueKeyRegex(['PROJ']);
    const scans = [scanRepository('repo-1', regex), scanRepository('repo-2', regex), listRepositoryPullRequests('repo-3'), scanRepository('repo-4', regex), scanRepository('repo-5', regex)];
    for (let turn = 0; holding.held < 4 && turn < 1000; turn++) await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(holding.held, 4);
    holding.release();
    const answers = await Promise.all(scans);
    assert.deepEqual([answers[0], answers[1], answers[3], answers[4]], [['PROJ'], ['PROJ'], ['PROJ'], ['PROJ']]);
    assert.equal(holding.mostAtOnce, 4);

    const failing = setUp(fakeAtlassian({ intercept: url => (url.includes('/repo-x/') ? new Response('', { status: 500 }) : undefined) }));
    await assert.rejects(failing.scanRepository('repo-x', regex), /Request failed with status code 500/);
    const paused = setUp({ requests: [], fetch: async () => { throw new RateLimitError(); } });
    await assert.rejects(paused.scanRepository('repo-a', regex), RateLimitError);
});
```

Create `test/catalogue.test.mjs`:

```js
/**
 * The catalogue against a fake Atlassian: every repository of the workspace
 * and every Jira project of the site, every page, only the names a tracked
 * set may hold; and the answer of /api/catalogue joined with the tracked set (#160).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogue, joinCatalogue, scanRepositories } from '../catalogue.mjs';
import { RateLimitError } from '../atlassian-fetch.mjs';

const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const repositoriesUrl = 'https://api.bitbucket.org/2.0/repositories/ws?pagelen=100&fields=next,values.slug,values.project.key,values.project.name,values.updated_on';
const projectSearchUrl = startAt => `https://site.atlassian.net/rest/api/3/project/search?maxResults=100&startAt=${startAt}`;
const repository = (slug, project = 'CORE', updated = '2026-12-01T10:00:00.000000+00:00') => ({ slug, project: { key: project, name: `${project} name` }, updated_on: updated });

// Bitbucket's pages follow `next` (the first URL plus page=n); Jira's are asked by `startAt` and say `isLast`
function fakeAtlassian({ repositoryPages = [[]], projectPages = [[]], intercept = () => undefined } = {}) {
    const requests = [];
    async function fetch(url, options) {
        requests.push({ url, options });
        const replaced = intercept(url);
        if (replaced) return replaced;
        const { origin, pathname, searchParams } = new URL(url);
        if (origin === 'https://api.bitbucket.org' && pathname === '/2.0/repositories/ws') {
            const page = Number(searchParams.get('page') ?? 1);
            const body = { values: repositoryPages[page - 1] };
            if (page < repositoryPages.length) body.next = `${repositoriesUrl}&page=${page + 1}`;
            return json(body);
        }
        if (origin === 'https://site.atlassian.net' && pathname === '/rest/api/3/project/search') {
            const startAt = Number(searchParams.get('startAt'));
            let index = 0;
            for (let seen = 0; seen < startAt; index++) seen += projectPages[index].length;
            return json({ startAt, maxResults: 100, isLast: index === projectPages.length - 1, values: projectPages[index] });
        }
        throw new Error(`unexpected request: ${url}`);
    }
    return { fetch, requests };
}
function setUp(atlassian) {
    const logs = { access: [], error: [], performance: [] };
    const catalogue = createCatalogue({
        fetch: atlassian.fetch, workspace: 'ws', bbAuth: 'YmI6YmI=', jiraSiteName: 'site', jiraAuth: 'amlyYTpqaXJh',
        log: { access: m => logs.access.push(m), error: m => logs.error.push(m), performance: m => logs.performance.push(m) }
    });
    return { ...catalogue, logs, requests: atlassian.requests };
}

test('the catalogue reads every repository of the workspace and every Jira project of the site, page by page, each with its credentials, sorted', async () => {
    const { readCatalogue, requests } = setUp(fakeAtlassian({
        repositoryPages: [[repository('repo-b'), repository('repo-a', 'TOOLS', '2026-11-02T08:00:00.000000+00:00')], [repository('repo-c')]],
        projectPages: [[{ key: 'WEB', name: 'Web', id: '1' }, { key: 'ATL', name: 'Atlas', id: '2' }], [{ key: 'PROJ', name: 'Project', id: '3' }]]
    }));
    assert.deepEqual(await readCatalogue(), {
        repositories: [
            { name: 'repo-a', project: { key: 'TOOLS', name: 'TOOLS name' }, updatedOn: '2026-11-02T08:00:00.000000+00:00' },
            { name: 'repo-b', project: { key: 'CORE', name: 'CORE name' }, updatedOn: '2026-12-01T10:00:00.000000+00:00' },
            { name: 'repo-c', project: { key: 'CORE', name: 'CORE name' }, updatedOn: '2026-12-01T10:00:00.000000+00:00' }
        ],
        jiraProjects: [{ key: 'ATL', name: 'Atlas' }, { key: 'PROJ', name: 'Project' }, { key: 'WEB', name: 'Web' }]
    });
    assert.deepEqual(requests.map(request => request.url).sort(), [repositoriesUrl, `${repositoriesUrl}&page=2`, projectSearchUrl(0), projectSearchUrl(2)].sort());
    for (const { url, options } of requests) {
        assert.equal(options.headers.Authorization, url.startsWith('https://api.bitbucket.org') ? 'Basic YmI6YmI=' : 'Basic amlyYTpqaXJh', url);
    }
});

test('a name a tracked set cannot hold is left out, logged in one line (#160)', async () => {
    const { readCatalogue, logs } = setUp(fakeAtlassian({
        repositoryPages: [[repository('repo-a'), repository('..'), repository('bad name')]],
        projectPages: [[{ key: 'PROJ', name: 'Project' }, { key: 'lower', name: 'Odd' }]]
    }));
    const catalogue = await readCatalogue();
    assert.deepEqual(catalogue.repositories.map(entry => entry.name), ['repo-a']);
    assert.deepEqual(catalogue.jiraProjects.map(entry => entry.key), ['PROJ']);
    assert.deepEqual(logs.error, ['Catalogue: left out, not names tracked.json can hold: "..", "bad name", "lower"']);
});

test('a failed page fails the catalogue; a rate-limit pause passes through', async () => {
    const failing = setUp(fakeAtlassian({
        repositoryPages: [[repository('repo-a')], [repository('repo-b')]],
        intercept: url => (url.endsWith('&page=2') ? new Response('', { status: 502 }) : undefined)
    }));
    await assert.rejects(failing.readCatalogue(), /Request failed with status code 502/);
    const paused = setUp({ requests: [], fetch: async () => { throw new RateLimitError(); } });
    await assert.rejects(paused.readCatalogue(), RateLimitError);
});

test('the answer of /api/catalogue: each name with its tracked state and its mapping, and the tracked names the catalogue lacks (#160)', () => {
    const catalogue = {
        readAt: '2026-12-05T13:00:00.000Z',
        repositories: [{ name: 'repo-a', project: { key: 'CORE', name: 'Core' }, updatedOn: 'x' }, { name: 'constructor', project: { key: 'CORE', name: 'Core' }, updatedOn: 'y' }],
        jiraProjects: [{ key: 'ATL', name: 'Atlas' }, { key: 'PROJ', name: 'Project' }]
    };
    const store = {
        repositories: new Set(['repo-a', 'repo-gone']),
        jiraProjects: new Set(['PROJ', 'GONE']),
        allMappings: () => new Map([['repo-a', { jiraProjects: ['ATL'], updatedAt: '2026-12-04T10:00:00.000Z' }], ['repo-gone', { jiraProjects: [] }]])
    };
    assert.deepEqual(joinCatalogue(catalogue, store), {
        readAt: '2026-12-05T13:00:00.000Z',
        repositories: [
            { name: 'repo-a', project: { key: 'CORE', name: 'Core' }, updatedOn: 'x', tracked: true, mapping: { jiraProjects: ['ATL'], updatedAt: '2026-12-04T10:00:00.000Z' } },
            { name: 'constructor', project: { key: 'CORE', name: 'Core' }, updatedOn: 'y', tracked: false, mapping: null }
        ],
        jiraProjects: [{ key: 'ATL', name: 'Atlas', tracked: false }, { key: 'PROJ', name: 'Project', tracked: true }],
        missing: { repositories: ['repo-gone'], jiraProjects: ['GONE'] }
    });
});

test('scanRepositories: each name once, the mappings found replaced and dated in the store, a failure listed, a rate-limit pause ending the scan with what was scanned kept (#160)', async () => {
    const replaced = [];
    const store = { replaceMappings: (found, updatedAt) => { replaced.push([[...found], updatedAt]); return Promise.resolve(true); } };
    const asked = [];
    const scanRepository = async name => {
        asked.push(name);
        if (name === 'repo-fail') throw new Error('Request failed with status code 500');
        if (name === 'repo-pause') throw new RateLimitError();
        return name === 'repo-a' ? ['PROJ'] : [];
    };
    const now = () => new Date('2026-12-05T14:00:00.000Z');
    const result = await scanRepositories({ names: ['repo-a', 'repo-b', 'repo-a', 'repo-fail', 'repo-pause'], jiraRegex: /x/g, scanRepository, store, now });
    assert.deepEqual(asked, ['repo-a', 'repo-b', 'repo-fail', 'repo-pause']);
    assert.deepEqual(result, {
        scanned: { 'repo-a': { jiraProjects: ['PROJ'], updatedAt: '2026-12-05T14:00:00.000Z' }, 'repo-b': { jiraProjects: [], updatedAt: '2026-12-05T14:00:00.000Z' } },
        failed: ['repo-fail'],
        rateLimited: true
    });
    assert.deepEqual(replaced, [[[['repo-a', ['PROJ']], ['repo-b', []]], '2026-12-05T14:00:00.000Z']]);
    const none = await scanRepositories({ names: ['repo-pause'], jiraRegex: /x/g, scanRepository, store, now });
    assert.deepEqual([none, replaced.length], [{ scanned: {}, failed: [], rateLimited: true }, 1]);
});
```

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/catalogue.test.mjs test/cache.test.mjs test/project-data.test.mjs test/project-assembly.test.mjs`
Expected: FAIL: each file fails to load (`Cannot find module '../catalogue.mjs'`; `does not provide an export named 'getCachedCatalogue'`, `'issueKeysOf'`); project-data's two new tests fail (`scanRepository is not a function`).

- [x] **Step 3: Implement**

- `project-assembly.mjs`: `issueKeysOf(pullRequest, jiraRegex)` = `createJiraIssuesMap`'s rule (`titleKeys.length > 0 ? titleKeys : extractJiraIssues(pullRequest.source?.branch?.name ?? '', jiraRegex)`, the title read as `pullRequest.title ?? ''`); `jiraProjectOf(key)` = `key.slice(0, key.lastIndexOf('-'))`. `createJiraIssuesMap` and `jiraProjectsByRepository` call them. JSDoc of `issueKeysOf`: shared by the builds and the scan, which reads no repository and no id.
- `project-data.mjs`, in the factory, next to `listRepositoryPullRequests`: `scanRepository(repoName, jiraRegex)` runs inside `listingsLimiter` (one slot): `bitbucketJson(`https://api.bitbucket.org/2.0/repositories/${workspace}/${repoName}/pullrequests?state=OPEN&pagelen=50&fields=values.title,values.source.branch.name`)` once, the keys of each value by `issueKeysOf`, their `jiraProjectOf`, a `Set`, sorted. A failure other than a `RateLimitError` is logged `Error scanning ${repoName}: ${message}` and rethrown; a `RateLimitError` is rethrown unlogged. `log.performance(`Scan of ${repoName}: ${values} pull requests read - Duration: ${ms}ms`)`. Exported in the returned object. The header gains one sentence: the scan of the admin page reads the first page of a repository's titles and branches through the same limiter.
- `catalogue.mjs`, header: what the admin page lists, every repository of the workspace (its Bitbucket project, its last update) and every Jira project of the site (its name), read page by page through the injected `fetch` (atlassianFetch), only the names `tracked.json` can hold; cached by cache.mjs, joined with the tracked set at each answer (`joinCatalogue`). It reads no config.js. Nothing is written.
  - `getJson(url, auth)` as project-data's (timeout, `Accept`, `Authorization: Basic …`, the error `Request failed with status code ${status}` after draining the body).
  - Bitbucket: from `https://api.bitbucket.org/2.0/repositories/${workspace}?pagelen=100&fields=next,values.slug,values.project.key,values.project.name,values.updated_on`, following `next`; each value → `{ name: value.slug, project: value.project ? { key: value.project.key, name: value.project.name } : null, updatedOn: value.updated_on ?? null }`.
  - Jira: `https://${jiraSiteName}.atlassian.net/rest/api/3/project/search?maxResults=100&startAt=${startAt}`, `startAt` growing by the values read, until `isLast` is true or a page is empty; each value → `{ key, name }`.
  - Both at once (`Promise.all`); then the names failing `isRepositoryName` / `isJiraProjectKey` left out, one `log.error` line `Catalogue: left out, not names tracked.json can hold: "a", "b"` (repositories first, each JSON-quoted) when any; both lists sorted (`localeCompare`-free: `a < b`); `log.performance(`Catalogue: ${r} repositories, ${j} Jira projects, ${requests} requests - Duration: ${ms}ms`)` (`requests` counted per read, not over the factory's life).
  - `joinCatalogue(catalogue, store)`: `const mappings = store.allMappings()`; repositories each `{ ...entry, tracked: store.repositories.has(name), mapping: mappings.get(name) ?? null }`; Jira projects each `{ ...entry, tracked: store.jiraProjects.has(key) }`; `missing`: the tracked names (sorted) not in the catalogue (a `Set` of its names); the answer is `{ ...catalogue, repositories, jiraProjects, missing }` (the catalogue's other fields, `readAt`, kept).
  - `scanRepositories({ names, jiraRegex, scanRepository, store, now = () => new Date() })` (imports `RateLimitError` from `./atlassian-fetch.mjs`): the names once each (`[...new Set(names)]`), `Promise.allSettled` of `scanRepository(name, jiraRegex)`; a fulfilled one into `found` (a `Map`), a `RateLimitError` sets `rateLimited` (the circuit breaker refuses the scans still queued without sending them), any other rejection into `failed` (the scan logged it); when `found` is not empty, `store.replaceMappings(found, updatedAt)` with `updatedAt = now().toISOString()`, not awaited (memory is updated at once, the write logs its own failure); resolves `{ scanned: { [name]: { jiraProjects, updatedAt } }, failed, rateLimited }`, `scanned` built with `Object.fromEntries` (an own property for any name: assigned, a repository named `__proto__` would become the object's prototype and leave the answer). JSDoc as the function's role: the work of `POST /api/scan` once the route checked the names.
- `cache.mjs` (CRLF):
  - `getOrBuild(key, build, { fresh = false } = {})`: with `fresh` it skips `cache.get` (a build in flight is still shared).
  - `CACHE_KEYS.CATALOGUE: 'catalogue'`; `const catalogueTtl = 3600;`
  - `export async function getCachedCatalogue(readCatalogue, { refresh = false } = {})` → `getOrBuild(CACHE_KEYS.CATALOGUE, async () => ({ data: await readCatalogue(), ttl: catalogueTtl }), { fresh: refresh })`, with a JSDoc: kept an hour, a refresh reads it again and replaces it only on success, raised during a pause like every entry.
  - `grep -c $'\r$' cache.mjs` equals `wc -l < cache.mjs`; it still ends with `}` and no newline.

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/catalogue.test.mjs test/cache.test.mjs test/project-data.test.mjs test/project-assembly.test.mjs test/fixtures.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS, 547 tests (538 + 9), 2 skipped.

```bash
git add catalogue.mjs cache.mjs project-data.mjs project-assembly.mjs test/catalogue.test.mjs test/cache.test.mjs test/project-data.test.mjs test/project-assembly.test.mjs
git commit -m "feat: the catalogue of the workspace's repositories and the site's Jira projects, kept an hour; the scan of a repository's Jira projects (#160)"
```

---

### Task 3: The fixture catalogue, the fixture scan, the fixture store in memory (`fixtures/generate.mjs`, `fixtures/index.mjs`)

**Files:**
- Modify: `fixtures/generate.mjs`, `fixtures/index.mjs`, `test/fixtures.test.mjs`

**Interfaces:**
- Consumes: `createMemoryTrackedStore` (Task 1); `issueKeysOf`, `jiraProjectOf` (Task 2).
- Produces:
  - `generate.mjs`: `fixtureCatalogue(now = Date.now()): { repositories, jiraProjects }` (the shape of `readCatalogue`); `fixtureScan(repoName, jiraRegex, { scale, chainDepth } = {}): string[]`; `generateSelectionData(selection, { scale, chainDepth, trackedJiraProjects })` (default: the three);
  - `createFixtureSource(…)` returns also `readCatalogue(): object`, `scanRepository(name, jiraRegex): Promise<string[]>`; its `tracked` is a memory store (Task 1); its `buildSelectionData(selection, { trackedJiraProjects } = {})`.

- [x] **Step 1: Write the failing tests**

`test/fixtures.test.mjs`: the generate import gains `fixtureCatalogue, fixtureScan, fixtureWorld, trackedRepositories`; the project-assembly import gains `createJiraIssuesMap, jiraProjectsByRepository`. Add:

```js
test('the fixture catalogue: the six tracked repositories and three more in two Bitbucket projects, five Jira projects; a scan reads the first 50 pull requests of a repository, or the fixed titles of one the fixtures do not track (#160)', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    const catalogue = fixtureCatalogue(now);
    assert.deepEqual(catalogue.repositories.map(repository => [repository.name, repository.project.key]), [
        ['products.oslc', 'SEC_EILD_OSLC'], ['products.oslc.samples', 'SEC_EILD_OSLC'], ['products.secollab', 'SEC_CORE'],
        ['products.secollab.client', 'SEC_CORE'], ['products.secollab.docs', 'SEC_CORE'], ['products.secollab.packaging', 'SEC_CORE'],
        ['products.secollab.server', 'SEC_CORE'], ['products.web.common', 'SEC_EILD_OSLC'], ['products.web.oslc', 'SEC_EILD_OSLC']
    ]);
    assert.ok(trackedRepositories.every(name => catalogue.repositories.some(repository => repository.name === name)));
    const daysOld = name => (now - Date.parse(catalogue.repositories.find(repository => repository.name === name).updatedOn)) / 86400000;
    assert.deepEqual(['products.secollab.docs', 'products.secollab.server', 'products.oslc.samples'].map(daysOld), [20, 200, 60]);
    assert.deepEqual(catalogue.jiraProjects.map(project => project.key), ['DOCS', 'PRDOSLC', 'SECOLLAB', 'WEBCMN', 'WEBOSLC']);
    assert.ok(catalogue.jiraProjects.every(project => project.name.length > 0));

    const regex = issueKeyRegex(catalogue.jiraProjects.map(project => project.key));
    assert.deepEqual(fixtureScan('products.oslc.samples', regex), ['PRDOSLC', 'WEBOSLC']);
    assert.deepEqual(fixtureScan('products.secollab.server', regex), ['SECOLLAB']);
    assert.deepEqual(fixtureScan('products.secollab.docs', regex), []);
    const world = fixtureWorld().pullRequestsByRepository;
    const readFrom = (name, pullRequests) => [...(jiraProjectsByRepository(createJiraIssuesMap(pullRequests, regex)).get(name) ?? [])].sort();
    assert.deepEqual(fixtureScan('products.web.oslc', regex), readFrom('products.web.oslc', world.get('products.web.oslc')));
    assert.deepEqual(fixtureScan('products.secollab', regex), readFrom('products.secollab', world.get('products.secollab').slice(0, 50)));
});

test('a fixture build reads the keys of the Jira projects tracked now: an untracked WEBCMN is read nowhere (#160)', () => {
    const selection = { repositories: ['products.web.common'], jiraProjects: [] };
    assert.ok(Object.values(generateSelectionData(selection).jiraIssuesMap).flat().some(key => key.startsWith('WEBCMN-')));
    const untracked = generateSelectionData(selection, { trackedJiraProjects: ['PRDOSLC', 'SECOLLAB'] });
    assert.deepEqual(Object.values(untracked.jiraIssuesMap).flat().filter(key => key.startsWith('WEBCMN-')), []);
    assert.ok(untracked.jiraIssuesDetails.every(issue => !issue.key.startsWith('WEBCMN-')));
});
```

The test `the fixture source tracks the six repositories and three Jira projects…` becomes `the fixture source tracks the six repositories and three Jira projects with the mappings of the generator, in memory, each source its own, and serves selections`: its `addMappings` line is replaced by

```js
    await source.tracked.save({ repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'] });
    assert.deepEqual(source.tracked.body(), { repositories: [{ name: 'products.oslc', jiraProjects: ['PRDOSLC'] }], jiraProjects: ['PRDOSLC'] });
    assert.deepEqual(createFixtureSource().tracked.body().jiraProjects, ['PRDOSLC', 'SECOLLAB', 'WEBCMN'], 'each source its own');
    assert.deepEqual(source.readCatalogue().jiraProjects.length, 5);
    assert.deepEqual(await source.scanRepository('products.secollab.server', issueKeyRegex(['SECOLLAB'])), ['SECOLLAB']);
```

(the build and SYNC lines after it unchanged: they name their selection).

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/fixtures.test.mjs`
Expected: FAIL: the file fails to load (`does not provide an export named 'fixtureCatalogue'`).

- [x] **Step 3: Implement**

- `generate.mjs`:
  - after `fixtureMappings`, the catalogue of fixture mode (comment: everything the fixture tokens "see", names invented): `bitbucketProjects = { SEC_CORE: 'SECollab Core', SEC_EILD_OSLC: 'OSLC Connectors' }`; `catalogueRepositories = { 'products.secollab': ['SEC_CORE', 1], 'products.secollab.client': ['SEC_CORE', 3], 'products.secollab.packaging': ['SEC_CORE', 40], 'products.secollab.docs': ['SEC_CORE', 20], 'products.secollab.server': ['SEC_CORE', 200], 'products.oslc': ['SEC_EILD_OSLC', 2], 'products.web.common': ['SEC_EILD_OSLC', 10], 'products.web.oslc': ['SEC_EILD_OSLC', 1], 'products.oslc.samples': ['SEC_EILD_OSLC', 60] }` (Bitbucket project, days since the last update); `catalogueJiraProjects = [['DOCS', 'Documentation'], ['PRDOSLC', 'OSLC Connect'], ['SECOLLAB', 'SECollab'], ['WEBCMN', 'Web Common'], ['WEBOSLC', 'Web OSLC']]`; `untrackedRepositoryTitles = { 'products.secollab.docs': [], 'products.secollab.server': ['SECOLLAB-5120 Server start-up time', 'Bump the base image'], 'products.oslc.samples': ['WEBOSLC-241 Sample link picker', 'PRDOSLC-1401 Sample for Jira'] }`.
  - `fixtureCatalogue(now)`: the repositories sorted by name, `{ name, project: { key, name: bitbucketProjects[key] }, updatedOn: new Date(now - days * 86400000).toISOString() }`; the Jira projects `{ key, name }`.
  - `fixtureScan(repoName, jiraRegex, options)`: the pull requests are `untrackedRepositoryTitles[repoName]` as `{ title, source: { branch: { name: 'develop' } } }` when `Object.hasOwn(untrackedRepositoryTitles, repoName)`, else the first 50 of `fixtureWorld(options).pullRequestsByRepository.get(repoName) ?? []` (Bitbucket's first page); their `issueKeysOf`, `jiraProjectOf`, once each, sorted.
  - `generateSelectionData(selection, { scale, chainDepth, trackedJiraProjects: trackedKeys = trackedJiraProjects } = {})`: the issue map reads `issueKeyRegex(trackedKeys)` instead of the module's `trackedIssueKeys`; the rest unchanged (the sprint issues still read the world's three Jira projects: a Jira project the fixtures do not generate has no sprint).
- `fixtures/index.mjs`:
  - `tracked` becomes `createMemoryTrackedStore({ version: 1, repositories: trackedRepositories, jiraProjects: trackedJiraProjects, mappings: Object.fromEntries(Object.entries(fixtureMappings()).map(([name, jiraProjects]) => [name, { jiraProjects }])) })`, one per source;
  - `selectionData`'s key adds the tracked Jira projects (`${selection.repositories}|${selection.jiraProjects}|${trackedJiraProjects}`); `buildSelectionData: async (selection, { trackedJiraProjects: trackedKeys = trackedJiraProjects } = {})` passes it on (not named `tracked`: the source's store has that name);
  - `readCatalogue: () => fixtureCatalogue(createdAt)` (`createdAt = Date.now()` at the source's creation, so the ages stay put while it runs), `scanRepository: async (name, jiraRegex) => fixtureScan(name, jiraRegex, options)`;
  - the header: the tracked set lives in memory, a Save changes it until the server stops; the catalogue and the scan come from the generator.

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/fixtures.test.mjs test/server.test.mjs`
Expected: PASS, every test (index.mjs reads the memory store like the fixed object it replaces).

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS, 549 tests (547 + 2), 2 skipped.

```bash
git add fixtures/generate.mjs fixtures/index.mjs test/fixtures.test.mjs
git commit -m "feat: the fixture catalogue and scan; fixture mode keeps its tracked set in memory (#160)"
```

---

### Task 4: The routes and their security; `apiFetch` sends writes; `projects.js` removed (`index.mjs`, `public/page-updated.js`)

**Files:**
- Modify: `index.mjs` (CRLF), `public/page-updated.js`, `package.json` (the coverage pattern of `projects.js`), `test/server.test.mjs`, `test/request-guard.test.mjs`, `test/page-updated.test.mjs`
- Delete: `projects.js`

**Interfaces:**
- Consumes: Task 1 (`save`, `replaceMappings`, `revision`, `configRequiresProjects`), Task 2 (`createCatalogue`, `joinCatalogue`, `scanRepositories`, `getCachedCatalogue`, `scanRepository`, `issueKeyRegex`), Task 3 (`fixtureSource.readCatalogue`, `.scanRepository`, `.buildSelectionData(selection, { trackedJiraProjects })`).
- Produces:
  - `GET /api/catalogue[?refresh=1]` → `joinCatalogue(…)`; 503 `{ error, rateLimitedUntil }` during a pause when it must be read (not cached, or `?refresh=1`: the entry is kept and serves the next plain request); 500 otherwise.
  - `POST /api/scan` `{ repositories: string[1..100] }` → `{ scanned: { [name]: { jiraProjects, updatedAt } }, failed: string[] }`; 503 `{ error, rateLimitedUntil, scanned, failed }` when a 429 ends it.
  - `PUT /api/tracked` `{ repositories: string[], jiraProjects: string[] }` → the new body of `/api/tracked`.
  - The refusals of Decision 9; `/api/pull-requests` answers carry `tracked`, not `mappings`.
  - `apiFetch(url, { fetch?, method = 'GET', headers = {}, body } = {})`: a write sends `X-Page-Build` with the build last read.

- [x] **Step 1: Write the failing tests**

`test/request-guard.test.mjs`, after `an /api request from another site gets a 403…`:

```js
test('a write from another site gets a 403 like any /api request, PUT and POST included; from the same origin or with no header it passes (#160)', () => {
    const { guard, logged } = guardWith();
    for (const [method, path] of [['PUT', '/api/tracked'], ['POST', '/api/scan']]) {
        for (const site of ['cross-site', 'same-site']) {
            const result = run(guard, { method, path, site });
            assert.deepEqual([result.passed, result.status, result.body], [false, 403, { error: 'Cross-site request refused' }], `${method} ${site}`);
        }
        for (const site of ['same-origin', undefined]) assert.equal(run(guard, { method, path, site }).passed, true, `${method} ${site}`);
    }
    assert.match(logged[0], /^Refused PUT \/api\/tracked: request from another site/);
});
```

`test/page-updated.test.mjs`, after `apiFetch rejects as fetch does…`:

```js
test('apiFetch: a write sends its method, headers and body with the build last read; before any answer it sends none; a read sends the URL alone, as before (#160)', async t => {
    t.after(resetPageBuild);
    withDocument(t, fakeIndicator());
    const sent = [];
    const fetch = async (...args) => { sent.push(args); return answer('aaaa'); };
    const headers = { 'Content-Type': 'application/json' };
    const body = JSON.stringify({ repositories: [], jiraProjects: [] });
    await apiFetch('/api/tracked', { method: 'PUT', headers, body, fetch });
    await apiFetch('/api/catalogue', { fetch });
    await apiFetch('/api/scan', { method: 'POST', headers, body, fetch });
    assert.deepEqual(sent, [
        ['/api/tracked', { method: 'PUT', headers, body }],
        ['/api/catalogue'],
        ['/api/scan', { method: 'POST', headers: { ...headers, [pageBuildHeader]: 'aaaa' }, body }]
    ]);
});

test('apiFetch: a write the server refuses for another build makes the page stale and gives null (#160)', async t => {
    t.after(resetPageBuild);
    const elements = fakeIndicator();
    withDocument(t, elements);
    const server = fakeFetch('aaaa', 'bbbb');
    await apiFetch('/api/catalogue', server);
    assert.equal(await apiFetch('/api/tracked', { method: 'PUT', body: '{}', fetch: server.fetch }), null);
    assert.equal(pageIsStale(), true);
    assert.equal(elements.indicator.hidden, false);
});
```

`test/server.test.mjs`:
- After `rawGet`, a helper:

```js
// A request with a method, headers and a body of our choosing (fetch adds a Content-Type of its own to a string body)
function rawRequest(method, urlPath, headers = {}, body = undefined) {
    return new Promise((resolve, reject) => {
        const port = new URL(baseUrl).port;
        const request_ = request({ host: '127.0.0.1', port, method, path: urlPath, headers: { Host: `localhost:${port}`, ...headers } }, response => {
            let text = '';
            response.on('data', chunk => { text += chunk; });
            response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: text }));
        });
        request_.on('error', reject);
        request_.end(body);
    });
}
const writeJson = (method, route, body) => fetch(`${baseUrl}/api/${route}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
```

- `every /api answer names the build…`: the routes gain `'catalogue'`.
- `the pull requests of a selection have the documented shape, the mappings of /api/tracked…` becomes `…, the tracked set of /api/tracked…`: `'mappings'` becomes `'tracked'` in the key list, and its last line `assert.deepEqual(data.tracked, await (await fetch(`${baseUrl}/api/tracked`)).json());`.
- Four tests, in this order, just before `fixture mode neither reads nor writes tracked.json` (the tests of a file run in order: that one then also pins that the saves wrote no file; the last of the four restores the tracked set for the tests after it):

```js
test('the catalogue of fixture mode: the tracked repositories and three more in two Bitbucket projects, five Jira projects, each with its tracked state and mapping; kept, read again on demand (#160)', async () => {
    const body = await (await fetch(`${baseUrl}/api/catalogue`)).json();
    assert.deepEqual(Object.keys(body).sort(), ['jiraProjects', 'missing', 'readAt', 'repositories']);
    assert.deepEqual(body.repositories.filter(repository => !repository.tracked).map(repository => repository.name), ['products.oslc.samples', 'products.secollab.docs', 'products.secollab.server']);
    assert.deepEqual([...new Set(body.repositories.map(repository => repository.project.key))].sort(), ['SEC_CORE', 'SEC_EILD_OSLC']);
    assert.deepEqual(body.jiraProjects.map(project => [project.key, project.tracked]), [['DOCS', false], ['PRDOSLC', true], ['SECOLLAB', true], ['WEBCMN', true], ['WEBOSLC', false]]);
    assert.deepEqual(body.repositories.find(repository => repository.name === 'products.web.oslc').mapping, { jiraProjects: ['PRDOSLC', 'WEBCMN'] });
    assert.equal(body.repositories.find(repository => repository.name === 'products.secollab.docs').mapping, null);
    assert.deepEqual(body.missing, { repositories: [], jiraProjects: [] });
    assert.equal((await (await fetch(`${baseUrl}/api/catalogue`)).json()).readAt, body.readAt, 'kept');
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok((await (await fetch(`${baseUrl}/api/catalogue?refresh=1`)).json()).readAt > body.readAt, 'read again');
});

test('a scan reads the Jira projects of each repository given and dates its mapping; a name outside the catalogue, none or over 100 is refused (#160)', async () => {
    const response = await writeJson('POST', 'scan', { repositories: ['products.oslc.samples', 'products.secollab.docs', 'products.oslc.samples'] });
    assert.equal(response.status, 200);
    const { scanned, failed } = await response.json();
    assert.deepEqual(failed, []);
    assert.deepEqual(Object.keys(scanned).sort(), ['products.oslc.samples', 'products.secollab.docs']);
    assert.deepEqual([scanned['products.oslc.samples'].jiraProjects, scanned['products.secollab.docs'].jiraProjects], [['PRDOSLC', 'WEBOSLC'], []]);
    assert.ok(!Number.isNaN(Date.parse(scanned['products.oslc.samples'].updatedAt)));
    const catalogue = await (await fetch(`${baseUrl}/api/catalogue`)).json();
    assert.deepEqual(catalogue.repositories.find(repository => repository.name === 'products.oslc.samples').mapping, scanned['products.oslc.samples']);
    for (const [body, error] of [
        [{ repositories: ['products.gone'] }, { error: 'Not in the catalogue', name: 'products.gone' }],
        [{ repositories: ['constructor'] }, { error: 'Not in the catalogue', name: 'constructor' }],
        [{ repositories: ['toString'] }, { error: 'Not in the catalogue', name: 'toString' }],
        [{ repositories: ['../products.oslc'] }, { error: 'Not in the catalogue', name: '../products.oslc' }],
        [{ repositories: ['products.oslc?x'] }, { error: 'Not in the catalogue', name: 'products.oslc?x' }],
        [{ repositories: [] }, { error: 'From 1 to 100 repository names' }],
        [{ repositories: Array.from({ length: 101 }, () => 'products.oslc') }, { error: 'From 1 to 100 repository names' }],
        [{ repositories: 'products.oslc' }, { error: 'From 1 to 100 repository names' }],
        [[], { error: 'From 1 to 100 repository names' }]
    ]) {
        const refused = await writeJson('POST', 'scan', body);
        assert.deepEqual([refused.status, await refused.json()], [400, error], JSON.stringify(body).slice(0, 60));
    }
});

test('the write routes take JSON only, from a page of the build served, 100 kB at most, names of the catalogue only; each refusal is JSON and writes nothing (#160)', async () => {
    const before = await (await fetch(`${baseUrl}/api/tracked`)).json();
    const save = JSON.stringify({ repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'] });
    const json = { 'Content-Type': 'application/json' };
    for (const [method, route] of [['PUT', '/api/tracked'], ['POST', '/api/scan']]) {
        for (const type of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
            const response = await rawRequest(method, route, type ? { 'Content-Type': type } : {}, save);
            assert.deepEqual([response.status, JSON.parse(response.body)], [415, { error: 'JSON only' }], `${method} ${type}`);
        }
        const stale = await rawRequest(method, route, { ...json, [pageBuildHeader]: '0000000000000000' }, save);
        assert.deepEqual([stale.status, JSON.parse(stale.body)], [409, { error: 'Page build' }], method);
        assert.equal(stale.headers[pageBuildHeader.toLowerCase()], pageBuildOf(path.join(root, 'public')));
        const broken = await rawRequest(method, route, json, '{ "repositories": [');
        assert.deepEqual([broken.status, JSON.parse(broken.body)], [400, { error: 'Body is not JSON' }], method);
        const large = await rawRequest(method, route, json, JSON.stringify({ repositories: ['x'.repeat(101 * 1024)] }));
        assert.deepEqual([large.status, JSON.parse(large.body)], [413, { error: 'Body over 100 kB' }], method);
        assert.equal((await rawRequest(method, route, { ...json, 'Sec-Fetch-Site': 'cross-site' }, save)).status, 403, method);
    }
    for (const [body, error] of [
        [{ repositories: 'products.oslc', jiraProjects: [] }, { error: 'repositories and jiraProjects must be lists of names' }],
        [{ repositories: ['products.oslc', 7], jiraProjects: [] }, { error: 'repositories and jiraProjects must be lists of names' }],
        [{ repositories: ['products.gone'], jiraProjects: [] }, { error: 'Not in the catalogue', name: 'products.gone' }],
        [{ repositories: ['toString'], jiraProjects: [] }, { error: 'Not in the catalogue', name: 'toString' }],
        [{ repositories: [], jiraProjects: ['__proto__'] }, { error: 'Not in the catalogue', name: '__proto__' }]
    ]) {
        const refused = await writeJson('PUT', 'tracked', body);
        assert.deepEqual([refused.status, await refused.json()], [400, error], JSON.stringify(body));
    }
    assert.deepEqual(await (await fetch(`${baseUrl}/api/tracked`)).json(), before);
});

test('a save changes the tracked set at once: the next build reads the keys of the Jira projects tracked now, a name no longer tracked gets a 404, each answer carries the tracked set (#160)', async () => {
    const before = await (await fetch(`${baseUrl}/api/tracked`)).json();
    const keysOf = data => Object.values(data.jiraIssuesMap).flat();
    const common = await (await fetch(`${baseUrl}/api/pull-requests?repository=products.web.common`)).json();
    assert.ok(keysOf(common).some(key => key.startsWith('WEBCMN-')));
    try {
        const saved = await writeJson('PUT', 'tracked', { repositories: before.repositories.map(repository => repository.name), jiraProjects: ['PRDOSLC', 'SECOLLAB'] });
        assert.equal(saved.status, 200);
        const body = await saved.json();
        assert.deepEqual(body, await (await fetch(`${baseUrl}/api/tracked`)).json());
        assert.deepEqual(body.jiraProjects, ['PRDOSLC', 'SECOLLAB']);
        const after = await (await fetch(`${baseUrl}/api/pull-requests?repository=products.web.common`)).json();
        assert.deepEqual(keysOf(after).filter(key => key.startsWith('WEBCMN-')), [], 'not the answer cached before the save');
        assert.notEqual(after.dataHash, common.dataHash);
        assert.deepEqual(after.tracked, body);
        const gone = await fetch(`${baseUrl}/api/pull-requests?repository=products.web.common&jira=WEBCMN`);
        assert.deepEqual([gone.status, await gone.json()], [404, { error: 'Not tracked', name: 'WEBCMN' }]);
        const fewer = await writeJson('PUT', 'tracked', { repositories: ['products.oslc', 'products.oslc.samples'], jiraProjects: ['PRDOSLC', 'WEBOSLC'] });
        assert.deepEqual((await fewer.json()).repositories.map(repository => repository.name), ['products.oslc', 'products.oslc.samples']);
        assert.equal((await fetch(`${baseUrl}/api/pull-requests?repository=products.web.common`)).status, 404);
        const added = await (await fetch(`${baseUrl}/api/pull-requests?repository=products.oslc.samples&jira=WEBOSLC`)).json();
        assert.deepEqual(added.pullRequests, [], 'the fixtures generate no pull request for a repository they do not track at start');
    } finally {
        const restored = await writeJson('PUT', 'tracked', { repositories: before.repositories.map(repository => repository.name), jiraProjects: before.jiraProjects });
        assert.equal(restored.status, 200);
    }
    assert.deepEqual(await (await fetch(`${baseUrl}/api/tracked`)).json(), before);
});
```

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/server.test.mjs test/request-guard.test.mjs test/page-updated.test.mjs`
Expected: FAIL: the request-guard test passes already (the guard checks no method: it pins that it never will); page-updated's first new test fails (the write is sent as a GET of the URL alone), the second passes already (the fake answers another build whatever the method: it pins the write path); server: the build list (`/api/catalogue` 404 still carries the header: passes), the selection shape (`mappings`), the four new tests (404s, then 415 on nothing).

- [x] **Step 3: Implement**

- `public/page-updated.js`: `apiFetch(url, { fetch: send = (...args) => fetch(...args), method = 'GET', headers = {}, body } = {})`. A read (`GET`) calls `send(url)` as today. A write calls `send(url, { method, headers: pageBuild.loaded ? { ...headers, [pageBuildHeader]: pageBuild.loaded } : headers, body })`. The answer goes through `checkPageBuild` either way. The JSDoc: a write names the build last read, so a server serving another page refuses it (409) and writes nothing; the 409's own header then makes the page stale.
- `index.mjs` (CRLF):
  - imports: `createCatalogue, joinCatalogue, scanRepositories` from `./catalogue.mjs`; `getCachedCatalogue` from `./cache.mjs`; `configRequiresProjects` from `./tracked.mjs`.
  - The config: outside fixture mode, `import('./config.js')` in a `try`; a failure `configRequiresProjects` recognises is printed with `console.error(`${new Date().toISOString()} - ${message}`)` and ends the start with `process.exit(1)` (Decision 11); any other is rethrown.
  - `readProjects: () => (fs.existsSync(path.join(__dirname, 'projects.js')) ? createRequire(import.meta.url)('./projects.js') : null)`; the remedy of an invalid `tracked.json` reads `fix the file or remove it (a start without it tracks nothing, or reads projects.js when there is one), then start again`.
  - `trackedJiraProjects` and `trackedIssueKeys` go. `buildSelection(selection, entries)` computes `const trackedJiraProjects = [...tracked.jiraProjects].sort();` first; fixture mode gives `fixtureSource.buildSelectionData(selection, { trackedJiraProjects })`; otherwise `jiraRegex: issueKeyRegex(trackedJiraProjects)` and `trackedJiraProjects` as today.
  - `/api/pull-requests`: `getCachedSelectionData(`r${tracked.revision}:${selection.key}`, …)` (the revision read when the request arrives: a build started before a save is kept under the old revision, which no later request asks for); the answer `{ ...data, rateLimitedUntil, tracked: tracked.body() }`. A comment: a save that changes the tracked Jira projects changes the key, so the next request builds with them (Decision 5).
  - The catalogue: `const catalogue = createCatalogue({ fetch: atlassianFetch, workspace: config.bitbucket.workspace, bbAuth, jiraSiteName: config.jira.siteName, jiraAuth, log: { access, error, performance } })` after `projectData`; `const readCachedCatalogue = ({ refresh = false } = {}) => getCachedCatalogue(async () => ({ readAt: new Date().toISOString(), ...(fixtureSource ? fixtureSource.readCatalogue() : await catalogue.readCatalogue()) }), { refresh });`.
  - `GET /api/catalogue`: `refresh` is `new URL(req.originalUrl, 'http://localhost').searchParams.get('refresh') === '1'`; answers `joinCatalogue(await readCachedCatalogue({ refresh }), tracked)`. A failure: `log(`Error reading the catalogue: ${message}`, errorLogStream)`; a `RateLimitError` answers 503 `{ error, rateLimitedUntil: atlassian.pause().rateLimitedUntil }`, any other 500 `{ error: 'Internal Server Error' }`.
  - The write guards, for these two routes only, in this order (Decision 9):
    - `requireJson`: `/^application\/json\s*(?:;|$)/i.test(req.headers['content-type'] ?? '')`, else 415 `{ error: 'JSON only' }`, before the body is read;
    - `samePageBuild`: `const sent = req.get(pageBuildHeader); if (sent && sent !== pageBuild) 409 { error: 'Page build' }` (the `/api` middleware has set the server's header already);
    - `jsonBody`: `const parseJson = express.json({ limit: '100kb' });` wrapped as `(req, res, next) => parseJson(req, res, error => { if (!error) return next(); const status = [413, 415].includes(error.status) ? error.status : 400; res.status(status).json({ error: status === 413 ? 'Body over 100 kB' : status === 415 ? 'JSON only' : 'Body is not JSON' }); })` (an error answered here, never Express's HTML page);
    - `const writeGuards = [requireJson, samePageBuild, jsonBody];`, a comment: the request guard (first in the chain) has refused another site already; JSON only, so no form of another site can send one without a preflight; the page's build, so a stale tab writes nothing (§6.6).
  - `firstUnknown(names, known)` (`known` a `Set`): the first name not in it, or `undefined`.
  - `POST /api/scan`: `const names = req.body?.repositories;` refused (400 `{ error: 'From 1 to 100 repository names' }`) unless an array of 1 to 100 strings. Then, in a `try`: the catalogue (`readCachedCatalogue()`); the first name not in its repositories → 400 `{ error: 'Not in the catalogue', name }`; `const jiraRegex = issueKeyRegex(catalogue.jiraProjects.map(project => project.key));` `const { scanned, failed, rateLimited } = await scanRepositories({ names, jiraRegex, scanRepository: (fixtureSource ?? projectData).scanRepository, store: tracked });` (Task 2); `log(`Scan of ${names.length} repositories: ${Object.keys(scanned).length} read, ${failed.length} failed - Duration: ${ms}ms`, performanceLogStream)`. With `rateLimited`: 503 `{ error: new RateLimitError().message, rateLimitedUntil: atlassian.pause().rateLimitedUntil, scanned, failed }`; otherwise `{ scanned, failed }`. The `catch` (the catalogue's failure): as `/api/catalogue`'s.
  - `PUT /api/tracked`: `const { repositories, jiraProjects } = req.body ?? {};` 400 `{ error: 'repositories and jiraProjects must be lists of names' }` unless both are arrays of strings. In a `try`: the catalogue; the first repository not in it, then the first Jira project → 400 `{ error: 'Not in the catalogue', name }`; `await tracked.save({ repositories, jiraProjects })`; answers `tracked.body()` (the store logs the save: no line of the route's own). The `catch`: logged `Error saving the tracked set: ${message}`; a `RateLimitError` 503 as above; any other 500 `{ error: error.message }` (a `tracked.json` invalid on disk says why, and the admin page shows it).
  - `grep -c $'\r$' index.mjs` equals `wc -l < index.mjs`.
- `git rm projects.js`; `package.json`'s `test:coverage` loses `--test-coverage-include=projects.js`.

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/server.test.mjs test/request-guard.test.mjs test/page-updated.test.mjs test/tracked.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS, 556 tests (549 + 7), 2 skipped.

```bash
git add index.mjs public/page-updated.js package.json test/server.test.mjs test/request-guard.test.mjs test/page-updated.test.mjs
git rm projects.js
git commit -m "feat: the catalogue, scan and save routes, JSON only from a page of the build served; each answer carries the tracked set; projects.js removed (#160)"
```

- [x] **Step 6: Check the start on real code paths that send nothing (after the commit)**

In a scratch copy of the commit (`git clone --no-hardlinks . <scratchpad>/start-check`, `npm ci` there), each server stopped by its PID before any page is opened:
1. `git show 088ed48:config.js.default > config.js` (the template before PR 2, with `require('./projects')` and `projects: projects,`): `PORT=3102 node index.mjs` exits 1, its last line ending with `config.js requires ./projects, which is gone: remove the lines …`.
2. `cp config.js.default config.js`, no `tracked.json`: the server starts, logs `tracked.json written: nothing tracked (no projects.js), choose the repositories in the admin page`, and the file holds empty lists.
3. `rm tracked.json; git show a0adcd6:projects.js > projects.js` (a `projects.js` the user kept): the server writes `tracked.json` from it (6 repositories, 3 Jira projects).

Delete the copy.

### Task 5: The admin page's pure parts, and the names of an empty tracked set (`public/admin-model.js`, `public/selection.js`)

**Files:**
- Create: `public/admin-model.js`, `test/admin-model.test.mjs`
- Modify: `public/selection.js`, `test/selection.test.mjs`

**Interfaces:**
- Consumes: the answer of `GET /api/catalogue` (Task 4: `{ readAt, repositories: [{ name, project: { key, name } | null, updatedOn, tracked, mapping: { jiraProjects, updatedAt? } | null }], jiraProjects: [{ key, name, tracked }], missing: { repositories, jiraProjects } }`), `POST /api/scan`'s `scanned`; selection.js's tick functions.
- Produces:
  - `admin-model.js` (pure: no DOM, no storage, no fetch):
    - `adminUniverse(catalogue)` → `{ repositories: { name, jiraProjects }[], jiraProjects: string[] }`, the shape selection.js's tick functions read: every repository with the catalogue's Jira projects of its mapping (`[]` when unknown), every Jira project's key;
    - `trackedSets(catalogue)` → `{ saved, draft }`: `saved` the server's tracked set (the catalogue's tracked names plus `missing`), `draft` the same without `missing` (Decision 16), each `{ repositories, jiraProjects }` sorted;
    - `missingNote(catalogue)` → string | null;
    - `mappingHint(mapping, now)` → `{ keys, origin }`; `ageText(iso, now)`; `catalogueAgeText(readAt, now)`;
    - `repositoryGroups({ catalogue, draft, changed, search, trackedOnly, opened, now })` → `{ key, name, total, ticked, changedCount, open, scan, repositories: { name, checked, changed, keys, origin, neverScanned, unknown }[] }[]`;
    - `jiraRows({ catalogue, universe, draft, changed, search, trackedOnly })` → `{ key, name, checked, changed, hint }[]`;
    - `recentScan(catalogue, now)` → `{ names, total }`; `recentScanText({ names, total })`; `groupScanText(count)`;
    - `unsavedSummary(saved, draft)`, `isUnsaved(saved, draft)`, `savedText(body, date)`;
    - `dashboardHref(stored, origin)` (`stored`: the dashboard URL the gear put in the tab's sessionStorage, or null); `scanBatches(names, size = 5)`; `applyScan(catalogue, scanned)`.
  - `selection.js`: `selectionButtonText` says `Nothing tracked` for an empty tracked set; `trackedNamesChanged(before, after)` → boolean (the repository names or the Jira projects differ; the mappings do not count; `before` null counts as changed).

- [x] **Step 1: Write the failing tests**

In `test/selection.test.mjs`, the import gains `trackedNamesChanged`; add:

```js
test('the banner button says Nothing tracked when the tracked set is empty (#160)', () => {
    assert.equal(selectionButtonText(nothing, { repositories: [], jiraProjects: [] }), 'Nothing tracked');
    assert.equal(selectionButtonText(nothing, tracked), 'Nothing selected');
});

test('trackedNamesChanged: the tracked repositories or Jira projects differ; a mapping alone does not count (#160)', () => {
    const grown = { ...tracked, repositories: tracked.repositories.map(repository => ({ ...repository, jiraProjects: [...repository.jiraProjects, 'OTHER'] })) };
    assert.equal(trackedNamesChanged(tracked, grown), false);
    assert.equal(trackedNamesChanged(tracked, { ...tracked, jiraProjects: ['PRDOSLC', 'SECOLLAB'] }), true);
    assert.equal(trackedNamesChanged(tracked, { ...tracked, repositories: tracked.repositories.slice(1) }), true);
    assert.equal(trackedNamesChanged(null, tracked), true);
});
```

Create `test/admin-model.test.mjs`:

```js
/**
 * The admin page's pure parts (public/admin-model.js): the catalogue as the
 * linked ticks read it, the groups and rows the page draws, the scan's
 * candidates and texts, the unsaved summary, the ages (#160).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminUniverse, trackedSets, missingNote, mappingHint, ageText, catalogueAgeText, repositoryGroups, jiraRows, recentScan, recentScanText, groupScanText, unsavedSummary, isUnsaved, savedText, dashboardHref, scanBatches, applyScan } from '../public/admin-model.js';
import { tickJiraProject, tickRepository, untickRepository } from '../public/selection.js';

const now = Date.parse('2026-12-05T14:32:00Z');
const ago = (days) => new Date(now - days * 86400000).toISOString();
const core = { key: 'SEC_CORE', name: 'SECollab Core' };
const oslc = { key: 'SEC_EILD_OSLC', name: 'OSLC Connectors' };
const catalogue = {
    readAt: new Date(now - 12 * 60000).toISOString(),
    repositories: [
        { name: 'products.oslc', project: oslc, updatedOn: ago(2), tracked: true, mapping: { jiraProjects: ['PRDOSLC'] } },
        { name: 'products.oslc.samples', project: oslc, updatedOn: ago(60), tracked: false, mapping: null },
        { name: 'products.secollab', project: core, updatedOn: ago(1), tracked: true, mapping: { jiraProjects: ['SECOLLAB', 'WEBCMN'] } },
        { name: 'products.secollab.docs', project: core, updatedOn: ago(20), tracked: false, mapping: null },
        { name: 'products.secollab.server', project: core, updatedOn: ago(200), tracked: false, mapping: { jiraProjects: ['SECOLLAB'], updatedAt: ago(3) } },
        { name: 'tools.loose', project: null, updatedOn: ago(400), tracked: false, mapping: { jiraProjects: ['GONE', 'WEBOSLC'], updatedAt: ago(0.5) } }
    ],
    jiraProjects: [
        { key: 'DOCS', name: 'Documentation', tracked: false },
        { key: 'PRDOSLC', name: 'OSLC Connect', tracked: true },
        { key: 'SECOLLAB', name: 'SECollab', tracked: true },
        { key: 'WEBCMN', name: 'Web Common', tracked: false },
        { key: 'WEBOSLC', name: 'Web OSLC', tracked: false }
    ],
    missing: { repositories: ['products.old'], jiraProjects: [] }
};
const noChange = () => ({ repositories: new Set(), jiraProjects: new Set() });

test('adminUniverse: every repository with the catalogue\'s Jira projects of its mapping, every Jira project; the view\'s linked ticks work over it, "vice versa", one step', () => {
    const universe = adminUniverse(catalogue);
    assert.deepEqual(universe, {
        repositories: [
            { name: 'products.oslc', jiraProjects: ['PRDOSLC'] }, { name: 'products.oslc.samples', jiraProjects: [] },
            { name: 'products.secollab', jiraProjects: ['SECOLLAB', 'WEBCMN'] }, { name: 'products.secollab.docs', jiraProjects: [] },
            { name: 'products.secollab.server', jiraProjects: ['SECOLLAB'] }, { name: 'tools.loose', jiraProjects: ['WEBOSLC'] }
        ],
        jiraProjects: ['DOCS', 'PRDOSLC', 'SECOLLAB', 'WEBCMN', 'WEBOSLC']
    });
    const { draft } = trackedSets(catalogue);
    assert.deepEqual(tickJiraProject(draft, 'SECOLLAB', universe).repositories, ['products.oslc', 'products.secollab', 'products.secollab.server']);
    assert.deepEqual(tickRepository(draft, 'tools.loose', universe).jiraProjects, ['PRDOSLC', 'SECOLLAB', 'WEBOSLC']);
    assert.deepEqual(untickRepository(draft, 'products.secollab', universe).jiraProjects, ['PRDOSLC']);
});

test('trackedSets: the saved set is the server\'s, the draft leaves out what the catalogue lacks, named in a note', () => {
    assert.deepEqual(trackedSets(catalogue), {
        saved: { repositories: ['products.old', 'products.oslc', 'products.secollab'], jiraProjects: ['PRDOSLC', 'SECOLLAB'] },
        draft: { repositories: ['products.oslc', 'products.secollab'], jiraProjects: ['PRDOSLC', 'SECOLLAB'] }
    });
    assert.equal(missingNote(catalogue), 'Not found in Bitbucket or Jira, so unticked: products.old. Save to stop tracking them.');
    assert.equal(missingNote({ ...catalogue, missing: { repositories: ['a.b'], jiraProjects: ['GONE'] } }), 'Not found in Bitbucket or Jira, so unticked: a.b, GONE. Save to stop tracking them.');
    assert.equal(missingNote({ ...catalogue, missing: { repositories: [], jiraProjects: [] } }), null);
});

test('mappingHint and the ages: the mapping\'s keys and where it comes from', () => {
    assert.deepEqual(mappingHint(null, now), { keys: '', origin: 'not scanned' });
    assert.deepEqual(mappingHint({ jiraProjects: ['PRDOSLC', 'WEBCMN'] }, now), { keys: 'PRDOSLC, WEBCMN', origin: 'from the dashboard\'s loads' });
    assert.deepEqual(mappingHint({ jiraProjects: [] }, now), { keys: 'no Jira key', origin: 'from the dashboard\'s loads' });
    assert.deepEqual(mappingHint({ jiraProjects: [], updatedAt: ago(0) }, now), { keys: 'no Jira key', origin: 'scanned just now' });
    assert.deepEqual(mappingHint({ jiraProjects: ['SECOLLAB'], updatedAt: ago(3) }, now), { keys: 'SECOLLAB', origin: 'scanned 3 days ago' });
    for (const [seconds, text] of [[-30, 'just now'], [30, 'just now'], [60, '1 minute ago'], [12 * 60, '12 minutes ago'], [3600, '1 hour ago'], [5 * 3600, '5 hours ago'], [86400, '1 day ago'], [3 * 86400, '3 days ago']]) {
        assert.equal(ageText(new Date(now - seconds * 1000).toISOString(), now), text, String(seconds));
    }
    assert.equal(catalogueAgeText(catalogue.readAt, now), 'Catalogue read 12 minutes ago');
});

test('repositoryGroups: by Bitbucket project, the counts of the draft, open when holding a ticked or changed repository or opened by the user; a search opens every group with a match unless folded during it, and hides the others', () => {
    const { draft } = trackedSets(catalogue);
    const groups = repositoryGroups({ catalogue, draft, changed: noChange(), search: '', trackedOnly: false, opened: new Map(), now });
    assert.deepEqual(groups.map(({ key, name, total, ticked, changedCount, open, scan }) => ({ key, name, total, ticked, changedCount, open, scan })), [
        { key: 'SEC_CORE', name: 'SECollab Core', total: 3, ticked: 1, changedCount: 0, open: true, scan: ['products.secollab', 'products.secollab.docs'] },
        { key: 'SEC_EILD_OSLC', name: 'OSLC Connectors', total: 2, ticked: 1, changedCount: 0, open: true, scan: ['products.oslc', 'products.oslc.samples'] },
        { key: '', name: 'No Bitbucket project', total: 1, ticked: 0, changedCount: 0, open: false, scan: [] }
    ]);
    assert.deepEqual(groups[0].repositories, [
        { name: 'products.secollab', checked: true, changed: false, keys: 'SECOLLAB, WEBCMN', origin: 'from the dashboard\'s loads', neverScanned: true, unknown: false },
        { name: 'products.secollab.docs', checked: false, changed: false, keys: '', origin: 'not scanned', neverScanned: true, unknown: true },
        { name: 'products.secollab.server', checked: false, changed: false, keys: 'SECOLLAB', origin: 'scanned 3 days ago', neverScanned: false, unknown: false }
    ]);
    const changed = { repositories: new Set(['tools.loose']), jiraProjects: new Set() };
    const opened = new Map([['SEC_CORE', false]]);
    assert.deepEqual(repositoryGroups({ catalogue, draft, changed, search: '', trackedOnly: false, opened, now }).map(group => [group.key, group.open, group.changedCount]),
        [['SEC_CORE', false, 0], ['SEC_EILD_OSLC', true, 0], ['', true, 1]]);
    const searched = repositoryGroups({ catalogue, draft, changed: noChange(), search: '  DOCS ', trackedOnly: false, opened: new Map(), now });
    assert.deepEqual(searched.map(group => [group.key, group.open, group.repositories.map(row => row.name)]), [['SEC_CORE', true, ['products.secollab.docs']]]);
    // A group folded during the search (admin.js keeps the toggles of a search in a map of their own)
    const foldedInSearch = repositoryGroups({ catalogue, draft, changed: noChange(), search: 'docs', trackedOnly: false, opened, now });
    assert.deepEqual(foldedInSearch.map(group => [group.key, group.open, group.repositories.length]), [['SEC_CORE', false, 1]]);
    assert.deepEqual(repositoryGroups({ catalogue, draft, changed: noChange(), search: 'zzz', trackedOnly: false, opened, now }), []);
    const trackedOnly = repositoryGroups({ catalogue, draft, changed, search: '', trackedOnly: true, opened: new Map(), now });
    assert.deepEqual(trackedOnly.map(group => [group.key, group.total, group.repositories.map(row => row.name)]),
        [['SEC_CORE', 3, ['products.secollab']], ['SEC_EILD_OSLC', 2, ['products.oslc']], ['', 1, ['tools.loose']]]);
});

test('jiraRows: by key, how many repositories of the catalogue mention each; the search reads the key and the name', () => {
    const universe = adminUniverse(catalogue);
    const { draft } = trackedSets(catalogue);
    const rows = jiraRows({ catalogue, universe, draft, changed: noChange(), search: '', trackedOnly: false });
    assert.deepEqual(rows.map(({ key, name, checked, hint }) => [key, name, checked, hint]), [
        ['DOCS', 'Documentation', false, 'none known'], ['PRDOSLC', 'OSLC Connect', true, '1 repository'],
        ['SECOLLAB', 'SECollab', true, '2 repositories'], ['WEBCMN', 'Web Common', false, '1 repository'], ['WEBOSLC', 'Web OSLC', false, '1 repository']
    ]);
    assert.deepEqual(jiraRows({ catalogue, universe, draft, changed: noChange(), search: 'web', trackedOnly: false }).map(row => row.key), ['WEBCMN', 'WEBOSLC']);
    assert.deepEqual(jiraRows({ catalogue, universe, draft, changed: noChange(), search: 'connect', trackedOnly: false }).map(row => row.key), ['PRDOSLC']);
    const changed = { repositories: new Set(), jiraProjects: new Set(['DOCS']) };
    assert.deepEqual(jiraRows({ catalogue, universe, draft, changed, search: '', trackedOnly: true }).map(row => [row.key, row.changed]), [['DOCS', true], ['PRDOSLC', false], ['SECOLLAB', false]]);
});

test('the scan\'s candidates and texts: never scanned, updated in the last 90 days, the most recent first, 100 at most', () => {
    assert.deepEqual(recentScan(catalogue, now), { names: ['products.secollab', 'products.oslc', 'products.secollab.docs', 'products.oslc.samples'], total: 4 });
    const many = { ...catalogue, repositories: Array.from({ length: 150 }, (_, index) => ({ name: `repo-${String(index).padStart(3, '0')}`, project: core, updatedOn: ago(index / 2), tracked: false, mapping: null })) };
    const recent = recentScan(many, now);
    assert.deepEqual([recent.names.length, recent.total, recent.names[0], recent.names[99]], [100, 150, 'repo-000', 'repo-099']);
    assert.equal(recentScanText({ names: [], total: 0 }), '');
    assert.equal(recentScanText({ names: ['a'], total: 1 }), 'Scan the repository updated in the last 90 days and never scanned · 1 request');
    assert.equal(recentScanText(recentScan(catalogue, now)), 'Scan the 4 repositories updated in the last 90 days and never scanned · 4 requests');
    assert.equal(recentScanText(recent), 'Scan 100 of the 150 repositories updated in the last 90 days and never scanned · 100 requests');
    assert.equal(groupScanText(1), 'Scan 1 · 1 request');
    assert.equal(groupScanText(4), 'Scan 4 · 4 requests');
});

test('the unsaved summary, and what Save says', () => {
    const saved = { repositories: ['a', 'b'], jiraProjects: ['X'] };
    assert.equal(unsavedSummary(saved, saved), 'No unsaved change');
    assert.equal(isUnsaved(saved, { repositories: ['b', 'a'], jiraProjects: ['X'] }), false);
    assert.equal(unsavedSummary(saved, { repositories: ['a', 'b', 'c'], jiraProjects: ['X', 'Y'] }), 'Unsaved: 1 repository and 1 Jira project added');
    assert.equal(unsavedSummary(saved, { repositories: ['c', 'd', 'e'], jiraProjects: [] }), 'Unsaved: 3 repositories added, 2 repositories and 1 Jira project removed');
    assert.equal(unsavedSummary(saved, { repositories: ['a'], jiraProjects: ['X'] }), 'Unsaved: 1 repository removed');
    assert.equal(unsavedSummary(saved, { repositories: ['a', 'b'], jiraProjects: ['X', 'Y', 'Z'] }), 'Unsaved: 2 Jira projects added');
    assert.equal(isUnsaved(saved, { repositories: ['a'], jiraProjects: ['X'] }), true);
    const body = { repositories: [{ name: 'a', jiraProjects: [] }, { name: 'b', jiraProjects: [] }], jiraProjects: ['X'] };
    assert.equal(savedText(body, new Date(2026, 11, 5, 9, 5)), 'Saved at 09:05: 2 repositories and 1 Jira project tracked. Open dashboard tabs follow at their next check.');
    assert.equal(savedText({ repositories: [{ name: 'a', jiraProjects: [] }], jiraProjects: [] }, new Date(2026, 11, 5, 14, 32)), 'Saved at 14:32: 1 repository and 0 Jira projects tracked. Open dashboard tabs follow at their next check.');
});

test('dashboardHref: the dashboard URL the gear stored, with its view; anything else is the bare dashboard', () => {
    const origin = 'http://localhost:3000';
    assert.equal(dashboardHref('http://localhost:3000/?repository=products.oslc&q=fix', origin), 'http://localhost:3000/?repository=products.oslc&q=fix');
    assert.equal(dashboardHref('http://localhost:3000/index.html?jira=X', origin), 'http://localhost:3000/index.html?jira=X');
    for (const stored of [null, '', 'http://localhost:3000/admin.html', 'https://evil.example/?x', 'http://localhost:3001/', 'not a url']) {
        assert.equal(dashboardHref(stored, origin), './', String(stored));
    }
});

test('scanBatches and applyScan: five names a request; a scan replaces the mappings it read, a new catalogue, the old one untouched', () => {
    assert.deepEqual(scanBatches(['a', 'b', 'c', 'd', 'e', 'f', 'g']), [['a', 'b', 'c', 'd', 'e'], ['f', 'g']]);
    assert.deepEqual(scanBatches([]), []);
    const scanned = { 'products.secollab.docs': { jiraProjects: ['DOCS'], updatedAt: ago(0) } };
    const after = applyScan(catalogue, scanned);
    assert.notEqual(after, catalogue);
    assert.deepEqual(after.repositories.find(repository => repository.name === 'products.secollab.docs').mapping, scanned['products.secollab.docs']);
    assert.equal(catalogue.repositories.find(repository => repository.name === 'products.secollab.docs').mapping, null);
    assert.equal(after.repositories[0], catalogue.repositories[0]);
    assert.equal(adminUniverse(after).repositories.find(repository => repository.name === 'products.secollab.docs').jiraProjects[0], 'DOCS');
});
```

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/admin-model.test.mjs test/selection.test.mjs`
Expected: FAIL: `test/admin-model.test.mjs` fails to load (`Cannot find module '../public/admin-model.js'`), `test/selection.test.mjs` fails to load (`does not provide an export named 'trackedNamesChanged'`).

- [x] **Step 3: Implement**

- `public/selection.js`: `selectionButtonText` returns `'Nothing tracked'` first when `tracked.repositories.length === 0 && tracked.jiraProjects.length === 0`; `trackedNamesChanged(before, after)` compares the repository names (in order: both bodies are sorted) and the Jira projects; `before` null or undefined gives true. The header gains a line: an empty tracked set reads "Nothing tracked".
- `public/admin-model.js`, header comment: the admin page's pure parts (#160, the owner's mockup 1A, 2A, 3A, 6A): the catalogue's answer as selection.js's linked ticks read it (`adminUniverse`), the tracked set saved and its draft, the groups and rows the page draws, the scan's candidates and texts, the unsaved summary, the ages. No DOM, no storage, no fetch: `admin.js` draws and sends.
  - `adminUniverse`: the repositories in the catalogue's order, each `jiraProjects` its mapping's keys that are catalogue keys, sorted (`[]` for `null`); the Jira keys in the catalogue's order.
  - `trackedSets`: `saved` = the tracked names (`tracked: true`) plus `missing`, sorted; `draft` = the tracked names alone, sorted.
  - `missingNote`: `null` with nothing missing; else `` `Not found in Bitbucket or Jira, so unticked: ${[...repositories, ...jiraProjects].join(', ')}. Save to stop tracking them.` ``.
  - `ageText(iso, now)`: `seconds = Math.floor((now - Date.parse(iso)) / 1000)`; under 60 (a future time included) `just now`; under 3600 the minutes; under 86400 the hours; else the days; `1 minute ago`, `N minutes ago` (and hours, days alike). `catalogueAgeText` = `` `Catalogue read ${ageText(readAt, now)}` ``.
  - `mappingHint`: `null` → `{ keys: '', origin: 'not scanned' }`; else `keys` = the keys joined by `, `, or `no Jira key` when none; `origin` = `` `scanned ${ageText(updatedAt, now)}` `` with an `updatedAt`, else `from the dashboard's loads`.
  - `repositoryGroups`: the needle is `search.trim().toLowerCase()`; a row is shown when its name contains the needle and, with `trackedOnly`, it is checked or changed. Groups by `project?.key ?? ''` (name `project.name`, or `No Bitbucket project`), sorted by key with `''` last, rows by name. Per group: `total` (all its repositories), `ticked` (in the draft), `changedCount` (in `changed.repositories`), `scan` (its repositories whose mapping has no `updatedAt`, by name: whatever the search), `open` (`opened.get(key)` when it has one: the user's choice, admin.js passing the toggles of the search typed or those made without a search, Decision 18; else, with a needle, true; else `ticked + changedCount > 0`), `repositories` (the rows shown: `checked`, `changed`, `keys` and `origin` from `mappingHint`, `neverScanned` = no `updatedAt`, `unknown` = mapping `null`). A group with no row shown is left out.
  - `jiraRows`: the catalogue's Jira projects, shown when the key or the name contains the needle and, with `trackedOnly`, checked or changed; `hint` from the count of `universe.repositories` naming the key: `none known`, `1 repository`, `N repositories`.
  - `recentScan`: the repositories with no `updatedAt` (mapping `null` included) and `now - Date.parse(updatedOn) <= 90 days`, sorted by `updatedOn` newest first (then name), `names` the first 100, `total` all of them. `recentScanText`: `''` for none; one: `Scan the repository updated in the last 90 days and never scanned · 1 request`; up to 100: `` `Scan the ${n} repositories updated in the last 90 days and never scanned · ${n} requests` ``; more: `` `Scan 100 of the ${total} repositories updated in the last 90 days and never scanned · 100 requests` ``. `groupScanText(n)`: `` `Scan ${n} · ${n} request${n === 1 ? '' : 's'}` ``.
  - `unsavedSummary`: added and removed per kind (set differences); each side a phrase `N repository|repositories` and `N Jira project(s)` joined by ` and ` (a kind with 0 left out), suffixed ` added` / ` removed`, the two sides joined by `, `, prefixed `Unsaved: `; nothing: `No unsaved change`. `isUnsaved`: any difference.
  - `savedText(body, date)`: `` `Saved at ${HH}:${MM}: ${repositories} and ${jiraProjects} tracked. Open dashboard tabs follow at their next check.` `` with the local hours and minutes on two digits and the counts phrased as above (`0 Jira projects`).
  - `dashboardHref(stored, origin)`: `new URL(stored)` in a `try`; its `origin` equal to `origin` and its `pathname` `/` or `/index.html`: `stored`; anything else (null, empty, malformed, another origin or page): `'./'`.
  - `scanBatches(names, size = 5)`; `applyScan(catalogue, scanned)`: a new object whose `repositories` replaces the `mapping` of each scanned name with `scanned[name]` (a new entry object), the other entries the same objects; `scanned` read with `Object.hasOwn` (a name `constructor` is a name).

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/admin-model.test.mjs test/selection.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS, 567 tests (556 + 11: 9 admin-model, 2 selection), 2 skipped.

```bash
git add public/admin-model.js public/selection.js test/admin-model.test.mjs test/selection.test.mjs
git commit -m "feat: the admin page's pure parts: the catalogue's linked ticks, groups, scan candidates, unsaved summary; Nothing tracked (#160)"
```

---

### Task 6: The dashboard: the gear link, nothing tracked, the tracked set of each answer (`public/index.html`, `public/app.js`, `public/selection-panel.js`)

**Files:**
- Modify: `public/index.html`, `public/app.js`, `public/app-shell.js`, `public/selection-panel.js`, `public/local-storage.js`, `public/styles.css`, `test/server.test.mjs`, `test/local-storage.test.mjs`

**Interfaces:**
- Consumes: `trackedNamesChanged`, `selectionButtonText` (Task 5); the `tracked` field of the answers (Task 4).
- Produces: the banner's `#adminLink`; `adoptTracked(next): boolean` in app.js (not exported: app.js is not loaded by a test); `readSessionStorage(key): string | null`, `writeSessionStorage(key, value)` (local-storage.js); `DASHBOARD_VIEW_STORAGE_KEY` (app-shell.js, `'prTree.dashboardView'`).

- [x] **Step 1: Write the failing tests**

In `test/local-storage.test.mjs`, the import gains `readSessionStorage, writeSessionStorage`; at the end:

```js
test('readSessionStorage and writeSessionStorage go to the tab\'s sessionStorage, and never throw (#160)', t => {
    const previous = globalThis.sessionStorage;
    t.after(() => { globalThis.sessionStorage = previous; });
    const map = new Map();
    globalThis.sessionStorage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)) };
    assert.equal(readSessionStorage('prTree.dashboardView'), null);
    writeSessionStorage('prTree.dashboardView', 'http://localhost:3000/?repository=products.oslc');
    assert.equal(readSessionStorage('prTree.dashboardView'), 'http://localhost:3000/?repository=products.oslc');
    const blocked = () => { throw new Error('SecurityError'); };
    globalThis.sessionStorage = { getItem: blocked, setItem: blocked };
    assert.equal(readSessionStorage('prTree.dashboardView'), null);
    assert.doesNotThrow(() => writeSessionStorage('prTree.dashboardView', 'x'));
    delete globalThis.sessionStorage;
    assert.equal(readSessionStorage('prTree.dashboardView'), null);
});
```

In `test/server.test.mjs`, after the test of the selection panel (#159):

```js
test('the banner links to the admin page with a gear named for screen readers, before the theme toggle (#160)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    assert.match(html, /<a href="admin\.html" id="adminLink" class="icon-button" aria-label="Tracked repositories and Jira projects" title="Tracked repositories and Jira projects">\s*<i class="fas fa-cog" aria-hidden="true"><\/i>\s*<\/a>\s*<button type="button" id="themeToggle"/);
});
```

- [x] **Step 2: Run them to see them fail**

Run: `node --test test/server.test.mjs test/local-storage.test.mjs`
Expected: FAIL: the gear test only in server.test.mjs (no `adminLink`); `test/local-storage.test.mjs` fails to load (`does not provide an export named 'readSessionStorage'`).

- [x] **Step 3: Implement**

- `public/index.html`, before the theme toggle:
  ```html
  <a href="admin.html" id="adminLink" class="icon-button" aria-label="Tracked repositories and Jira projects" title="Tracked repositories and Jira projects">
    <i class="fas fa-cog" aria-hidden="true"></i>
  </a>
  ```
- `public/local-storage.js`: `readSessionStorage(key)` and `writeSessionStorage(key, value)`, the tab's sessionStorage read and written without throwing as the localStorage ones (null when absent or unavailable); the header names "in the tab's sessionStorage the dashboard view the admin page goes back to".
- `public/app-shell.js`: the import from `./local-storage.js` gains `writeSessionStorage`; `export const DASHBOARD_VIEW_STORAGE_KEY = 'prTree.dashboardView';` with a comment (the dashboard URL the gear stores when clicked: the admin page's "← Dashboard" goes back to it; the server sends no Referer, NFR-SEC8); `initializeAppShell` adds `document.getElementById('adminLink').addEventListener('click', () => writeSessionStorage(DASHBOARD_VIEW_STORAGE_KEY, window.location.href))` (a click, Enter included; a middle click opens a new tab, which has its own sessionStorage, and stores nothing: Decision 19).
- `public/selection-panel.js`: `setTracked` closes an open panel and disables the button when the tracked set is empty (`tracked.repositories.length === 0 && tracked.jiraProjects.length === 0`: a dialog left open over a disabled button would give the focus back to it), and enables it otherwise; the header says so.
- `public/app.js`:
  - `showStateMessage(iconClass, text, modifier = '', action = null)`: with `action` (`{ href, text }`), an `<a class="button button-primary state-message-action">` after the label, its `href` and `textContent` set (no markup).
  - `showEmptyState()`: when `tracked` holds no repository and no Jira project, `showStateMessage('fas fa-cog', 'No repository or Jira project is tracked yet. Choose the ones to follow in the admin page.', '', { href: 'admin.html', text: 'Choose what to track' })`; otherwise as today.
  - `adoptTracked(next)` (Decision 6), with a comment: the tracked set an answer carries; a Save in the admin page or a restart changes it, and the answers bring it to every open tab (PR 2's final review, Minor 2). Not a list pair (`!Array.isArray(next?.repositories) || !Array.isArray(next?.jiraProjects)`): `false`. Otherwise `const changed = trackedNamesChanged(tracked, next); tracked = next; selectionPanel.setTracked(tracked);`; unchanged names: `false`. Changed: `selectionFromUrl(window.location.search, tracked)`; neither a rewrite nor another `selectionKey` than the current one (nothing selected counts as `emptySelection`): `false`; else `replaceUrl(urlWithViewSelection(…))` on a rewrite (pitfall 10's exception, as the 404 path), `loadSelection(selection)`, `true`.
  - `loadSelection`: after the generation check and `selectionLoading = false`, before the `notTracked` branch: `if (result.data && adoptTracked(result.data.tracked)) return;` (another load runs).
  - `checkForUpdates`: after the `notTracked` branch, `if (result.data && adoptTracked(result.data.tracked)) return;` before `takeAnswer`.
  - `takeAnswer`: the `mappings` block goes (adoptTracked took it); its comment loses "and the mappings of the tracked repositories". The comment of the `tracked` declaration says "the tracked set every answer with data carries (adoptTracked)" instead of the mappings.
  - The import from `./selection.js` gains `trackedNamesChanged`.
  - `checkTrackedSet()` (Decision 21), with a comment: no check runs without a selection, so a tab with nothing tracked reads the tracked set when it is shown again. A call while one is in flight does nothing (a `trackedCheckInFlight` flag, cleared in a `finally`); it keeps `loadGeneration`, sends `apiFetch('/api/tracked')`, and drops the answer when it is `null` (a stale page), not ok, or late (`generation !== loadGeneration`, pitfall 9); otherwise `adoptTracked(answer)`: unchanged names do nothing (the message, and the focus on its link, stay), changed ones load the selection the URL now gives. A failure goes to the console.
  - The `visibilitychange` listener: a tab shown again with no selection and nothing tracked (`tracked` holding no repository and no Jira project) calls `checkTrackedSet()`.
- `public/styles.css`: `.state-message-action { margin-top: 8px; text-decoration: none; }` (with `.state-message`'s rules: the message is a column of its icon, its text and the action; without the reset the link button is underlined).

- [x] **Step 4: Run the tests to see them pass**

Run: `npm test`
Expected: PASS, 569 tests (567 + 2), 2 skipped.

- [x] **Step 5: Commit**

```bash
git add public/index.html public/app.js public/app-shell.js public/selection-panel.js public/local-storage.js public/styles.css test/server.test.mjs test/local-storage.test.mjs
git commit -m "feat: the dashboard links to the admin page, says when nothing is tracked, and follows the tracked set of each answer (#160)"
```

---

### Task 7: The admin page (`public/admin.html`, `public/admin.js`, `public/styles.css`, `public/app-shell.js`)

**Files:**
- Create: `public/admin.html`, `public/admin.js`
- Modify: `public/styles.css`, `public/app-shell.js` (two exports), `public/page-updated.js` (the reload button's tooltip), `test/server.test.mjs`, `test/page-updated.test.mjs`, `test/styles.test.mjs` (if a rule it enumerates is added)

**Interfaces:**
- Consumes: Task 5's model, selection.js's tick functions, `apiFetch` with request options (Task 4), `GET /api/catalogue`, `POST /api/scan`, `PUT /api/tracked` (Task 4), app-shell.js's `initializeTheme` and `initializeHelpModal` (exported here) and `DASHBOARD_VIEW_STORAGE_KEY`, local-storage.js's `readSessionStorage` (Task 6), page-updated.js's `initializePageUpdatedButton` (with a `title`, here), atlassian-pause.js's `parsePauseEnd` and `formatPauseEnd`.
- Produces: the page `admin.html`. No DOM at import in `admin.js` (its work starts at `DOMContentLoaded`).

- [x] **Step 1: Write the failing test**

In `test/server.test.mjs`, after the gear test of Task 6:

```js
test('the admin page is served from public/, loads local files only, names every control, has nothing the policy would block, and writes the names it gets as text (#160)', async () => {
    const response = await fetch(`${baseUrl}/admin.html`);
    assert.equal(response.status, 200);
    const html = withoutComments(await response.text());
    assert.match(html, /<script src="theme-bootstrap\.js"><\/script>[\s\S]*<script type="module" src="admin\.js"><\/script>/);
    for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
        assert.match(attributes, /\bsrc=/, 'every script is a file');
        assert.equal(body.trim(), '', 'no inline script');
    }
    assert.doesNotMatch(html, /<[a-z][^<>]*\son[a-z]+\s*=|<style\b|javascript:|\sstyle\s*=/i);
    for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
        for (const [, url] of tag.matchAll(/\b(?:src|href)="([^"]*)"/g)) assert.ok(!otherOrigin(url), `${tag} loads from another origin`);
    }
    const elements = [...html.matchAll(new RegExp(`(<(button|a)\\b${tagAttributes}>)([\\s\\S]*?)</\\2>`, 'g'))];
    assert.ok(elements.length >= 8, 'the banner, the toolbar, the scan, the footer, the help');
    for (const [, tag, , content] of elements) {
        const text = content.replace(/<i\b[^>]*><\/i>/g, '').replace(/<[^>]+>/g, '').trim();
        assert.ok(text || attribute(tag, 'aria-label')?.trim(), `${tag} has a name`);
        for (const icon of openingTags(content, 'i')) assert.equal(attribute(icon, 'aria-hidden'), 'true', `${icon} in ${tag}`);
    }
    assert.match(html, /<input type="search" id="adminSearch"[^>]*aria-label="Search repositories and Jira projects"/);
    assert.match(html, /<label class="admin-tracked-only"><input type="checkbox" id="trackedOnly"> Tracked only<\/label>/);
    assert.match(html, /<progress id="scanProgressBar"[^>]*aria-label="Scan progress"/);
    assert.match(html, /<h2 id="repositoriesHeading">Repositories<\/h2>[\s\S]*<h2 id="jiraProjectsHeading">Jira projects<\/h2>/);
    const source = readFileSync(path.join(root, 'public', 'admin.js'), 'utf8');
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML/, 'names from Atlassian through textContent only (NFR-SEC7)');
    assert.doesNotMatch(source, /(?<![A-Za-z])fetch\(/, 'every request through apiFetch (pitfall 9)');
});
```

In `test/page-updated.test.mjs`, before `the main pane names the selection that waits for the reload`:

```js
test('the reload button\'s tooltip is the one its page gave: the admin page names the changes lost, the dashboard keeps its own (#160)', async t => {
    t.after(resetPageBuild);
    const elements = fakeIndicator();
    // the dashboard's tooltip back, while the fake document is still there (the hooks run in order)
    t.after(() => initializePageUpdatedButton());
    withDocument(t, elements);
    initializePageUpdatedButton({ title: 'Reload: the changes not saved are lost.' });
    const server = fakeFetch('aaaa', 'bbbb');
    await apiFetch('/api/catalogue', server);
    await apiFetch('/api/catalogue', server);
    assert.equal(elements.button.title, 'Reload: the changes not saved are lost.');
});
```

Also, in `test/server.test.mjs`, the two page-wide scans read the admin page too:
- `the page loads nothing from another origin…`: the tags of `/admin.html` are checked as those of `/` (a loop over both pages, the assertion that the page links `vendor/fontawesome/css/all.min.css` included: admin.html links it too).
- `the page has nothing the policy would block…`: `sources` gains `'admin.html': withoutComments(await (await fetch(`${baseUrl}/admin.html`)).text())`.

- [x] **Step 2: Run it to see it fail**

Run: `node --test test/server.test.mjs test/page-updated.test.mjs`
Expected: FAIL: the new server test (`/admin.html` answers 404) and the other-origin scan (the 404 page links no Font Awesome); the policy scan passes on the 404 text; the tooltip test (the `title` given is ignored: the dashboard's tooltip shows).

- [x] **Step 3: Implement**

- `public/app-shell.js`: `export` `initializeTheme` and `initializeHelpModal` (JSDoc: the admin page uses them too); nothing else changes.
- `public/page-updated.js`: `initializePageUpdatedButton({ reload = …, title = pageUpdatedTitle } = {})` keeps `title` in a module variable, which `showPageUpdatedIndicator` writes on the button instead of `pageUpdatedTitle` (Decision 20); the JSDoc says the admin page gives its own.
- `public/admin.html` (the comments of index.html's `<head>` apply):

  ```html
  <!DOCTYPE html>
  <html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Tracked repositories and Jira projects · Bitbucket Pull-Requests Tree</title>
    <link rel="icon" href="favicon.svg" type="image/svg+xml">
    <script src="theme-bootstrap.js"></script>
    <link rel="stylesheet" href="styles.css">
    <link rel="stylesheet" href="vendor/fontawesome/css/all.min.css">
  </head>
  <body class="admin-page">
  <header class="app-header">
    <a href="./" id="dashboardLink" class="admin-back"><i class="fas fa-arrow-left" aria-hidden="true"></i> Dashboard</a>
    <h1 class="app-brand"><span class="app-name">Tracked repositories and Jira projects</span></h1>
    <div class="header-spacer"></div>
    <span id="pageUpdated" class="page-updated" role="status" hidden>
      <button type="button" class="page-updated-button">
        <i class="fas fa-redo" aria-hidden="true"></i>
        <span class="page-updated-text">Reload: dashboard updated</span>
      </button>
    </span>
    <button type="button" id="themeToggle" class="icon-button" aria-label="Switch to dark theme" title="Switch to dark theme">
      <i class="fas fa-moon" aria-hidden="true"></i>
    </button>
    <button type="button" id="helpButton" class="icon-button" aria-label="Help" title="Help">
      <i class="fas fa-question-circle" aria-hidden="true"></i>
    </button>
  </header>
  <main class="admin">
    <div class="admin-toolbar">
      <input type="search" id="adminSearch" class="admin-search" placeholder="Search repositories and Jira projects..." aria-label="Search repositories and Jira projects" autocomplete="off" spellcheck="false">
      <label class="admin-tracked-only"><input type="checkbox" id="trackedOnly"> Tracked only</label>
      <span class="admin-catalogue"><span id="catalogueAge" class="admin-age">Reading the catalogue…</span> · <button type="button" id="catalogueRefresh" class="link-button"><i class="fas fa-sync-alt" aria-hidden="true"></i> Refresh</button></span>
    </div>
    <div class="admin-scan-bar">
      <button type="button" id="recentScan" class="button admin-scan-button" hidden>Scan</button>
      <div id="scanProgress" class="admin-scan-progress" hidden>
        <span id="scanProgressText" role="status"></span>
        <progress id="scanProgressBar" aria-label="Scan progress" max="1" value="0"></progress>
        <button type="button" id="scanStop" class="link-button">Stop</button>
      </div>
    </div>
    <div id="adminMessage" class="admin-message" role="status" hidden></div>
    <div id="missingNote" class="admin-note" hidden></div>
    <div class="admin-columns">
      <section class="admin-column" aria-labelledby="repositoriesHeading">
        <div class="admin-column-head"><h2 id="repositoriesHeading">Repositories</h2><span id="repositoriesCount" class="admin-count"></span></div>
        <div id="repositoryGroups" class="admin-list"></div>
      </section>
      <section class="admin-column" aria-labelledby="jiraProjectsHeading">
        <div class="admin-column-head"><h2 id="jiraProjectsHeading">Jira projects</h2><span id="jiraProjectsCount" class="admin-count"></span></div>
        <div id="jiraProjectOptions" class="admin-list"></div>
      </section>
    </div>
    <div class="admin-footer">
      <span id="unsavedSummary" class="admin-unsaved" aria-live="polite">No unsaved change</span>
      <span class="admin-footer-spacer"></span>
      <button type="button" id="discardButton" class="button" disabled>Discard</button>
      <button type="button" id="saveButton" class="button button-primary" disabled>Save</button>
    </div>
  </main>
  ```
  then index.html's `<dialog id="helpModal" …>…</dialog>` block, copied as it is, then `<script type="module" src="admin.js"></script>`, `</body>`, `</html>`.
- `public/admin.js`, header comment: the admin page (the owner's mockup, 2026-12-05: 1A, 2A, 3A, 6A): the catalogue, the tracked set's draft edited with the view's linked ticks, the scans, Save. It draws the names as text (DOM nodes and `textContent`: 546 names come from Atlassian, NFR-SEC7), sends through `apiFetch`, and never imports app.js. Its state:
  - `catalogue` (the answer of `/api/catalogue`, then each scan applied: `applyScan`), `universe` (`adminUniverse(catalogue)`, rebuilt with it), `saved` and `draft` (`trackedSets`), `changed` (the names the last tick changed besides the one clicked), `search`, `trackedOnly`, `opened` (a `Map` of the groups the user folded or opened without a search) and `searchOpened` (those of the search typed, a new `Map` at each change of the search text: Decision 18), `scan` (`null`, or `{ total, done, stopping }`), `inFlight` (the names being scanned), `failed` (the names whose last scan failed), `saving`, `reading` (a catalogue read in flight).
  - **Start** (`DOMContentLoaded`): `initializeTheme()`, `initializeHelpModal()`, `initializePageUpdatedButton({ title: 'The dashboard was updated on the server since this page was loaded: reload the page. The changes not saved are lost.' })`; `#dashboardLink`'s `href` = `dashboardHref(readSessionStorage(DASHBOARD_VIEW_STORAGE_KEY), location.origin)` (Decision 19); the listeners below; `loadCatalogue()`; `setInterval(render, 60000)` (the ages, Decision 22); `beforeunload`: when `catalogue && isUnsaved(saved, draft)`, `event.preventDefault()` and `event.returnValue = ''` (3A: the browser's own question).
  - **`loadCatalogue({ refresh = false } = {})`**: `reading = true`; `#catalogueAge` reads `Reading the catalogue…` (and `render` leaves it so while `reading`), Refresh disabled; `apiFetch(refresh ? '/api/catalogue?refresh=1' : '/api/catalogue')`. `null` (a stale page): the message `The dashboard was updated on the server: reload the page (changes not saved are lost).` (error). A 503: `` `Atlassian paused the dashboard's requests until ${formatPauseEnd(parsePauseEnd(body.rateLimitedUntil))}: the catalogue can be read after that.` `` (error). Another failure: `Could not read the catalogue. Refresh to try again.` (error), logged to the console. On any failure the lists already shown stay (a refresh during a pause answers 503, Decision 7). On success: `catalogue` = the answer; on the first load `({ saved, draft } = trackedSets(catalogue))`; on a later load (Refresh, after a Save) `saved` from `trackedSets`, and the draft keeps its names the new catalogue has (a name gone from it drops out). `changed` cleared; an error message hidden (a Save's message stays). `reading = false`, `render()`. On a failure `reading = false` and `render()` when a catalogue is shown, else `#catalogueAge` reads `Catalogue not read`. Refresh enabled again in every case.
  - **`render()`** (nothing before the first catalogue: it returns at once), keeping the focus on the control that had it (a checkbox by its list and value, a group toggle by its key, a row's Scan by its name, as `selection-panel.js` keeps the clicked checkbox; `restoreFocus` checks that `focus()` took, a disabled or hidden control refusing it):
    - `#catalogueAge`: `catalogueAgeText(catalogue.readAt, Date.now())`; `#missingNote`: `missingNote(catalogue)`, hidden when `null`;
    - `#repositoriesCount`: `` `${draft.repositories.length} of ${catalogue.repositories.length} tracked` ``, `#jiraProjectsCount` alike;
    - `#repositoryGroups`: for each group of `repositoryGroups({ catalogue, draft, changed, search, trackedOnly, opened: search.trim() ? searchOpened : opened, now: Date.now() })` a `div.admin-group` holding: a header `div.admin-group-head` with a `button.admin-group-toggle` (`aria-expanded`, `data-group` = the key, an `<i class="fas fa-caret-down|fa-caret-right" aria-hidden="true">`, `span.admin-group-key` and `span.admin-group-name` by `textContent`), a `span.admin-group-count` (`` `${ticked} of ${total} tracked` `` plus `` ` · ${changedCount} changed` `` in a `span.admin-group-changed` when any), and, when `scan` is not empty, a `button.button.admin-scan-button` (`data-scan-group` = the key) reading `groupScanText(scan.length)`, disabled while a scan runs; then, when `open`, a `div.admin-group-options` of the rows: `div.admin-option` (`changed` and `unscanned` classes when `changed`, `neverScanned`), holding a `label` (an `input type="checkbox"` with `data-kind="repositories"`, `value`, `checked`; a `span.admin-option-name`), a `span.admin-option-hint` (a `span.admin-option-keys`, the text ` · `, a `span.admin-option-origin`: `scanning…` for a name in `inFlight`, `scan failed` for one in `failed`, else the row's `origin`; with no `keys` the origin alone, no separator: "PRDOSLC, WEBCMN · from the dashboard's loads", "not scanned"), and a `button.link-button.admin-row-scan` (`data-scan` = the name, `aria-label` `` `Scan ${name}` `` set with `setAttribute`, an `<i class="fas fa-sync-alt" aria-hidden="true">` and the text `Scan`; disabled while a scan runs or the name is in flight). No group shown: a `div.admin-no-results` `No results`;
    - `#jiraProjectOptions`: for each of `jiraRows(…)` a `label.admin-option` (`changed` class): an `input type="checkbox"` (`data-kind="jiraProjects"`), `span.admin-option-key`, `span.admin-option-jira-name`, `span.admin-option-hint`; none: `No results`;
    - `#recentScan`: `recentScanText(recentScan(catalogue, now))`, hidden when `''`, disabled while a scan runs; `#scanProgress`: shown while a scan runs, `#scanProgressText` `` `Scanning ${done} of ${total}…` `` (or `Stopping after the scan in flight…`), the bar's `max` and `value`;
    - the footer: `#unsavedSummary` `unsavedSummary(saved, draft)`; Discard and Save disabled unless `isUnsaved` (and Save while `saving`).
  - **Ticks** (one `change` listener on each list): a repository: `tickRepository` or `untickRepository` (selection.js) over `universe`; a Jira project: `tickJiraProject` or `untickJiraProject`. `changed` = the names whose state differs between the draft before and after, minus the one clicked (selection-panel.js's `changedNames`, written again here). A repository ticked whose mapping is `null` is scanned at once (`scanOne`).
  - **Search** (`input`): `searchOpened = new Map()`, `render()`. **Tracked only** (`change`): `render()`. A group toggle (`click` on the list, `closest('.admin-group-toggle')`): `.set(key, !open)` on the map in use (`searchOpened` while a search is typed, else `opened`), `render()`.
  - **Scans** (`click`): `#recentScan` → `runScan(recentScan(catalogue, now).names, button)`; a group's button → `runScan(group.scan, button)`; a row's Scan → `runScan([name], button)`. `runScan(names, origin)` (Decision 15): `scan = { total: names.length, done: 0, stopping: false }`, `render()`, and the focus to `#scanStop` when it was on a scan button (disabled now); for each of `scanBatches(names)`, unless `stopping`: `postScan(batch)`, then `done += batch.length`. `postScan(names)` (both callers) puts the names into `inFlight` and renders, then sends `apiFetch('/api/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repositories: names }) })`: `null` → the stale message, stop; a 503 → its `scanned` applied, the pause message (`` `Atlassian paused the dashboard's requests until ${…}: the scan stopped, ${n} scanned.` ``, `n` = `scan.done` plus this answer's scanned count, phrased `1 repository` or `N repositories`), stop; a rejection of `apiFetch` (the network) → `` `Could not scan: ${error.message}` ``, stop; another failure → `` `Could not scan: ${body.error ?? `HTTP ${status}`}` ``, stop; success → `catalogue = applyScan(catalogue, scanned)`, `universe` rebuilt, the `failed` names into `failed` (the others out of it). The names leave `inFlight` in every case. At the end `scan = null`, `render()`, and a focus lost (on `body`) goes back to `origin`, or, when that button is gone, to the row's checkbox (a row's Scan) or the group's toggle (a group's), else to the search box. `#scanStop`: `scan.stopping = true`, `render()` (Stop disabled, `Stopping after the scan in flight…`).
  - **`scanOne(name)`** (a tick, Decision 14): sent at once, outside `runScan`, the same `postScan` (the row reads `scanning…`); on success, when the draft still ticks `name`, `draft = tickRepository(draft, name, universe)` and `changed` = what that changed besides `name`; `render()`.
  - **Save** (`click`): `saving = true`, `render()`; `apiFetch('/api/tracked', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })`. Success: `saved` = the answer's names at once (`{ repositories: body.repositories.map(r => r.name), jiraProjects: body.jiraProjects }`: the footer, Save and `beforeunload` follow without waiting for a read), the message `savedText(body, new Date())` with a `← Dashboard` link (an `a` whose `href` is `#dashboardLink`'s) built as nodes, the success style, the focus on that link (Save is disabled now); then `loadCatalogue()` (cached: no Atlassian request) for the tracked flags and `missing`. `null`: the stale message. 400 with a `name`: `` `${name} is not in the catalogue any more: refresh the catalogue, then save again.` ``. 503: the pause message (`… : save again after that.`). Another failure: `` `Could not save: ${body.error ?? `HTTP ${status}`}` ``; a rejection of `apiFetch`: `` `Could not save: ${error.message}` ``. The draft is kept on every failure, and the focus goes back to Save (`focus()` after the render: Save was disabled while saving, and a focused button that becomes disabled drops the focus to `<body>`). `saving = false`, `render()`.
  - **Discard**: `draft = trackedSets(catalogue).draft`, `changed` cleared, the message hidden, `render()`, the focus to the search box (Discard is disabled now).
  - The message (`#adminMessage`): one helper `showMessage(text, kind, link = null)` writing nodes (`kind` `success` or `error` as a class; first an `<i aria-hidden="true">`, `fas fa-check-circle` or `fas fa-exclamation-triangle`, which the CSS colours; the link an `a.admin-message-link` with an `fa-arrow-left` icon), hidden by Discard and at the next tick.
- `public/styles.css`: the table of contents at the top gains "11. Admin page" (Responsive becomes 12); this section goes before the responsive one, as the rehearsal wrote and checked it (tokens only, both themes through them; the ratios in its comments were measured on the light tokens, pitfall 15):

  ```css
  /* 11. Admin page (admin.html, #160) --------------------------------------- */
  /* The banner, then the page: no sidebar column; the page scrolls under the banner */
  body.admin-page {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas:
          "header"
          "main";
  }

  .admin {
      grid-area: main;
      display: flex;
      flex-direction: column;
      gap: 10px;
      min-width: 0;
      padding: 12px 16px 0;
      overflow-y: auto;
  }

  .admin-back {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
      padding: 4px 10px;
      border: 1px solid var(--header-control-border);
      border-radius: 4px;
      background-color: var(--header-control-bg);
      color: var(--header-text);
      text-decoration: none;
      white-space: nowrap;
  }

  .admin-back:hover {
      border-color: var(--header-text);
  }

  .admin-toolbar,
  .admin-scan-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
  }

  .admin-search {
      flex: 1;
      min-width: 220px;
      padding: 6px 10px;
      border: 1px solid var(--border-color);
      border-radius: 4px;
      background-color: var(--surface-color);
      color: var(--text-color);
      font-size: 14px;
      line-height: inherit;
  }

  .admin-search::placeholder {
      color: var(--text-muted);
  }

  .admin-search:focus {
      border-color: var(--primary-color);
  }

  .admin-tracked-only {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      white-space: nowrap;
      cursor: pointer;
  }

  .admin-tracked-only input,
  .admin-option input {
      flex-shrink: 0;
      margin: 0;
      accent-color: var(--primary-color);
      cursor: pointer;
  }

  .admin-catalogue {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
  }

  /* On the page's background: --text-muted is 4.15:1 there in the light theme, --neutral-strong 4.65:1 */
  .admin-age {
      color: var(--neutral-strong);
      font-size: 12px;
  }

  /* The scan buttons: the size of the mockup's, smaller than a footer button;
     the 90-day one wraps on a narrow window */
  .admin-scan-button {
      padding: 3px 10px;
      font-size: 12px;
      white-space: normal;
      text-align: left;
  }

  /* .button does not shrink: the 90-day scan's long text would pass the window's edge */
  .admin-scan-bar .admin-scan-button {
      flex-shrink: 1;
      min-width: 0;
  }

  .admin-scan-progress {
      display: flex;
      flex: 1;
      align-items: center;
      gap: 10px;
      font-size: 13px;
  }

  .admin-scan-progress progress {
      flex: 1;
      min-width: 80px;
      accent-color: var(--primary-color);
  }

  .admin-message,
  .admin-note {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
      border: 1px solid var(--border-color);
      border-radius: 4px;
      background-color: var(--surface-color);
      color: var(--text-color);
      font-size: 13px;
  }

  .admin-message.success {
      border-color: var(--success-border);
  }

  .admin-message.success i {
      color: var(--success-strong);
  }

  .admin-message.error {
      border-color: var(--error-strong);
  }

  .admin-message.error i {
      color: var(--error-strong);
  }

  .admin-message-link {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--primary-color);
      font-weight: 500;
      text-decoration: none;
  }

  .admin-message-link:hover {
      text-decoration: underline;
  }

  .admin-note {
      border-color: var(--warning-border);
  }

  .admin-columns {
      display: grid;
      grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr);
      gap: 12px;
      align-items: start;
  }

  .admin-column {
      min-width: 0;
      border: 1px solid var(--border-color);
      border-radius: 4px;
      background-color: var(--surface-color);
      overflow: hidden;
  }

  /* The panel's legend look, the count at the right */
  .admin-column-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 12px 6px;
      border-bottom: 1px solid var(--border-color);
      color: var(--text-muted);
  }

  .admin-column-head h2 {
      margin: 0;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
  }

  .admin-count {
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
  }

  /* On --background-color: the muted texts in --neutral-strong reach 4.65:1
     (--text-muted on --surface-muted is 3.83:1 in the light theme) */
  .admin-group-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 8px;
      padding: 6px 12px;
      border-bottom: 1px solid var(--border-color);
      background-color: var(--background-color);
      font-size: 13px;
  }

  .admin-group-toggle {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0 6px;
      min-width: 0;
      padding: 0;
      border: none;
      background: none;
      color: inherit;
      font-weight: 600;
      text-align: left;
      cursor: pointer;
  }

  .admin-group-toggle i {
      width: 10px;
      color: var(--neutral-strong);
  }

  .admin-group-name,
  .admin-group-count {
      color: var(--neutral-strong);
      font-weight: 400;
  }

  .admin-group-count {
      margin-left: auto;
      font-size: 12px;
      white-space: nowrap;
  }

  .admin-group-changed {
      color: var(--primary-color);
      font-weight: 700;
  }

  /* The hint and the Scan button go to a line of their own when the name leaves them no room */
  .admin-option {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0 6px;
      padding: 4px 12px 4px 30px;
      font-size: 13px;
      white-space: nowrap;
  }

  /* The Jira projects' rows, a label each */
  label.admin-option {
      padding-left: 12px;
      cursor: pointer;
  }

  /* A repository's checkbox and name: the name gives way first on a narrow window */
  .admin-option > label {
      display: flex;
      align-items: baseline;
      gap: 6px;
      min-width: 0;
      cursor: pointer;
  }

  .admin-option-name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
  }

  .admin-option.changed {
      background-color: var(--selection-changed-bg);
  }

  /* --neutral-strong: 4.51:1 on the highlight, where --text-muted is 4.02:1 (PR 2's finding) */
  .admin-option-hint {
      margin-left: auto;
      padding-left: 10px;
      color: var(--neutral-strong);
      font-size: 12px;
      white-space: nowrap;
  }

  .admin-option-key {
      min-width: 76px;
      font-weight: 700;
  }

  .admin-option-jira-name {
      min-width: 0;
      overflow: hidden;
      color: var(--neutral-strong);
      text-overflow: ellipsis;
  }

  /* Out of sight (and of the Tab order) until the row is hovered or holds the focus; always for a row never scanned */
  .admin-row-scan {
      visibility: hidden;
      padding: 0 6px;
      font-size: 12px;
  }

  .admin-option:hover .admin-row-scan,
  .admin-option:focus-within .admin-row-scan,
  .admin-option.unscanned .admin-row-scan {
      visibility: visible;
  }

  .admin-no-results {
      padding: 6px 12px;
      color: var(--text-muted);
      font-style: italic;
  }

  /* At the bottom of the window, over the lists while they scroll */
  .admin-footer {
      position: sticky;
      bottom: 0;
      display: flex;
      align-items: center;
      gap: 12px;
      margin: auto -16px 0;
      padding: 10px 16px;
      border-top: 1px solid var(--border-color);
      background-color: var(--surface-color);
      font-size: 13px;
  }

  .admin-footer-spacer {
      flex: 1;
  }

  .admin-unsaved {
      color: var(--text-color);
  }

  .admin-footer .button {
      padding: 4px 14px;
      font-size: 13px;
  }
  ```

  and, in the `max-width: 899.98px` block, after the rule that hides `.app-name`:

  ```css
      /* The admin page's title is its only heading in the banner: it shrinks instead */
      .admin-page .app-brand {
          min-width: 0;
      }

      .admin-page .app-name {
          display: block;
          overflow: hidden;
          text-overflow: ellipsis;
      }

      /* The two lists of the admin page stack */
      .admin-columns {
          grid-template-columns: minmax(0, 1fr);
      }
  ```

  No new colour token. `test/styles.test.mjs` passes as it is (the rehearsal changed nothing there).

- [x] **Step 4: Run the tests to see them pass**

Run: `npm test`
Expected: PASS, 571 tests (569 + 2), 2 skipped.

- [x] **Step 5: Check both pages in the browser (fixture server, port 3100 or 3101, never 3000), in both themes**

`PORT=3101 node index.mjs --fixtures` (stopped by its PID; restarted between checks that change the tracked set when a check needs the fixture set back). Headless Chrome over CDP (port 9333) or Chrome. Light theme first, dark second; a CDP client that enables `Page` for dialogs is fine here (no measurement):
1. `/?repository=products.oslc&jira=PRDOSLC&q=fix`: the gear sits before the theme toggle, its tooltip "Tracked repositories and Jira projects"; Tab reaches it with the focus ring; Enter opens `admin.html`.
2. The admin page: "Catalogue read just now · Refresh"; Repositories "6 of 9 tracked", groups SEC_CORE ("3 of 5 tracked") and SEC_EILD_OSLC ("3 of 4 tracked") open; `products.web.oslc` reads "PRDOSLC, WEBCMN · from the dashboard's loads"; the untracked rows read "not scanned" with their Scan shown; Jira projects "3 of 5 tracked", DOCS and WEBOSLC "none known". "← Dashboard" leads to `/?repository=products.oslc&jira=PRDOSLC&q=fix` (the view the gear was clicked from, filters included); an admin page opened directly, in a new tab, leads to `/`.
3. The scan bar reads "Scan the 8 repositories updated in the last 90 days and never scanned · 8 requests" (the six tracked ones and two of the untracked: `products.secollab.server` is 200 days old). Run it: "Scanning 5 of 8…" with the bar, the other scan buttons disabled, ticking still possible; at the end the bar goes, `products.oslc.samples` reads "PRDOSLC, WEBOSLC · scanned just now", `products.secollab.docs` "no Jira key · scanned just now", WEBOSLC "1 repository", and the 90-day button is gone.
4. Tick WEBOSLC (it needs the scan of 3: `products.oslc.samples`' mapping): `products.oslc.samples` ticks, highlighted (and its group's "1 changed" when folded); the footer "Unsaved: 1 repository and 1 Jira project added"; Tracked only shows the ticked and the changed rows; Tracked only unticked, a search `samples` leaves one group with one row and the Jira list "No results"; its group's toggle folds it during the search; clearing the search brings everything back, both groups open as before it. Then restart the server, run the 90-day scan again and press Stop at once: it stops after the first batch (one `POST /api/scan`), `products.oslc.samples` still "not scanned".
5. Restart the server (mappings back), then tick `products.secollab.docs` (mapping unknown): it ticks at once, reads "scanning…", then "no Jira key · scanned just now", no Jira project ticked.
6. Leave with unsaved changes (click "← Dashboard"): the browser's "Leave site?" (a `beforeunload` dialog; CDP `Page.javascriptDialogOpening` of type `beforeunload`); Cancel keeps the page. Discard: "No unsaved change", the highlights gone.
7. Run the 90-day scan to its end (the restart of 5 forgot `products.oslc.samples`' mapping), tick WEBOSLC, Save: "Saved at HH:MM: 7 repositories and 4 Jira projects tracked. Open dashboard tabs follow at their next check." with "← Dashboard"; the footer "No unsaved change"; leaving asks nothing. A dashboard tab opened before the Save at `/` (bare) adopts the set at its next check (fire `visibilitychange`, the tab activated first): the button "All 7 repositories · All 4 Jira projects", `products.oslc.samples` has no pull request, no history entry added. A tab at `/?repository=products.web.oslc&jira=WEBCMN` stays as it is (both still tracked).
8. Untick WEBCMN in the admin page, Save; the tab at `?repository=products.web.oslc&jira=WEBCMN` meets its next check: its request names WEBCMN, so the server answers 404 and PR 2's 404 path (`refreshTracked`) replaces the URL with `?repository=products.web.oslc` (no entry added) and loads it. (`adoptTracked`'s own rewrite is met by a URL whose names all answered, such as a bare one.)
9. Untick everything, Save; the dashboard: "No repository or Jira project is tracked yet. Choose the ones to follow in the admin page." with "Choose what to track" (a link to `admin.html`), the banner button "Nothing tracked" disabled, no `/api/pull-requests` request. Keep that tab open, tick PRDOSLC in the admin page and Save, then show the tab again (`visibilitychange`, the tab activated first): it reads the tracked set again and shows "All 2 repositories · PRDOSLC" and its pull requests, no history entry added. Restart the server.
10. A stale admin tab: open the admin page, restart the server with a changed `public/` file (touch a comment in a scratch copy, or start the copy of another commit on the same port), press Save: nothing is saved (`/api/tracked` unchanged), the banner offers the reload with the admin page's tooltip ("…The changes not saved are lost."), the message says to reload.
11. The keyboard: Tab walks ← Dashboard, the theme toggle, help, the search, Tracked only, Refresh, the scan button, each group toggle, its checkboxes and their Scan (visible on focus), the Jira checkboxes, Discard, Save; the 2px focus ring shows on each (white on the banner, the primary colour on the page); Space ticks; Enter or Space on a group toggle folds it.
12. Widths 400, 640 and 920 px: no horizontal scroll; the columns stack below 900 px; the footer stays at the bottom of the window.
13. The dashboard after the change (CLAUDE.md "Tests"): every filter (text, sprint, fix version, epic, story, participants, Work, Hide drafts, SYNC loaded then Conflicts), Clear filters, the selection panel (Apply, Cancel), Back and Forward.
14. No CSP violation and no console error on either page (the console's `Content Security Policy` lines), in both themes, but the browser's own line for the 409 that 10 provokes ("Failed to load resource: … 409").

- [x] **Step 6: Measure the filter pass**

The snippet of PR 1's plan ("Baseline"), at `http://localhost:3101/?repository=products.secollab&repository=products.secollab.client&repository=products.secollab.packaging&repository=products.web.oslc&jira=PRDOSLC&jira=SECOLLAB&jira=WEBCMN` (112 rows), three runs, a fresh tab each, over a DevTools connection that enables no domain. Expected: the medians within ±0.2 ms of the baseline ("Baseline measurement").

- [x] **Step 7: Commit**

```bash
git add public/admin.html public/admin.js public/styles.css public/app-shell.js public/page-updated.js test/server.test.mjs test/page-updated.test.mjs
git commit -m "feat: the admin page chooses the tracked repositories and Jira projects, scans their mappings and saves the set (#160)"
```

(Add `test/styles.test.mjs` if it changed.)

---

### Task 8: The documents

**Files:**
- Modify: `README.md`, `PRD.md`, `CLAUDE.md`, this plan's Status, the spec (only if a Decision changed after the plan review)

- [x] **Step 1: Write the documents**

- README.md, "Features": after the selection bullets (the block starting "The banner's button chooses the repositories and Jira projects shown"), a block:
  * The admin page (the gear icon of the banner) chooses the tracked repositories and Jira projects among everything the Atlassian tokens see: the repositories of the workspace, grouped by Bitbucket project, and the Jira projects of the site, read again every hour or on Refresh. One search box filters both lists; "Tracked only" shows the tracked set. Each repository shows the Jira projects its pull requests mention (its mapping) and where that comes from: the dashboard's loads of a tracked repository, or a scan. The ticks link as in the view's panel, both ways.
  * A scan reads a repository's mapping: one Bitbucket request (the titles and branches of its first 50 open pull requests), the keys matched against every Jira project of the site. Each scan button says how many requests it sends (Bitbucket allows 1,000 an hour, shared with the dashboard's loads); "Scan the repositories updated in the last 90 days and never scanned" sends 100 at most; Stop ends a scan after the five repositories in flight. Ticking a repository whose mapping is unknown scans it.
  * Save writes `tracked.json` while the server runs; the open dashboard tabs follow at their next check, a name no longer tracked dropped from their address. Leaving the page with unsaved changes asks first. A tracked repository or Jira project the catalogue no longer has is unticked, and saved away at the next Save.
  * With nothing tracked, the dashboard says so and links to the admin page.
- README.md, "Installation": the `tracked.json` bullet becomes: "At the first start, the dashboard writes `tracked.json` (git-ignored), with nothing tracked: choose the repositories and Jira projects in the admin page (the gear icon). A `projects.js` kept from an older version is read once, when `tracked.json` is missing. An invalid `tracked.json` stops the start with the reason." The upgrade note becomes: "Upgrading from 3.x: remove `const projects = require('./projects');` and `projects: projects,` from your `config.js`: `projects.js` is gone, and the start stops with a message naming the two lines until they are removed." And, for an upgrade from a version before `tracked.json` (3.x): "A `projects.js` you edited is removed by `git pull` (or stops it): copy it aside first and put it back before the first start, which reads it once to write `tracked.json`."
- README.md, "Running without Atlassian access": the fixtures' catalogue has nine repositories in two Bitbucket projects and five Jira projects; a scan answers from the generated data; a Save holds in memory until the server stops (nothing reads or writes `tracked.json`); a repository the fixtures do not track at start has no pull request.
- README.md: the issue-key bullet of "Features" already reads the tracked Jira projects (PR 2 rewrote it): unchanged. Above "Changelog", `projects.js` is named only in "Installation" (below); the Changelog is not touched.
- README.md, "Network access": a bullet after the one on `PR_TREE_ALLOWED_HOSTS`: the two routes that change the server's state (Save, scan) take JSON only, from a page of the build the server serves (a tab left open across an upgrade gets the reload button and saves nothing), 100 kB at most, and names of the catalogue only; a page of another site cannot send them.
- PRD.md:
  - F1 gains: F1.5 Choose the tracked repositories and Jira projects in an admin page, among the catalogue of the tokens (repositories grouped by Bitbucket project, Jira projects), with the linked ticks both ways; F1.6 Scan a repository's open pull requests for the Jira projects they mention, on demand, the request count shown first, 100 repositories at most a scan; F1.7 Save the tracked set to `tracked.json` while the server runs, the open tabs following at their next check; F1.8 With nothing tracked, point to the admin page.
  - §7.3 "Tracked Configuration" (`grep -n 'written at the first start' PRD.md`): written at the first start (empty, or from a `projects.js` kept), changed by the admin page's Save; `updatedAt` is written by a scan, which replaces the mapping.
  - §7.4: the catalogue is kept an hour (Refresh reads it again); a selection entry's key carries the revision of the tracked Jira projects.
  - §7.5: rows for `GET /api/catalogue` (1 hour; `?refresh=1`), `POST /api/scan` (none), `PUT /api/tracked` (none); `/api/pull-requests`' row says `tracked` (the body of `/api/tracked`) where it said `mappings`; the paragraph after the table: the write routes' refusals (403 another site, 415, 409, 400, 413, 400 not in the catalogue, 503 during a pause).
  - NFR-M4: "the admin page" in place of `tracked.json` alone; after NFR-SEC8, **NFR-SEC9**: the routes that change the server's state (`PUT /api/tracked`, `POST /api/scan`) take `Content-Type: application/json` only, 100 kB at most, refuse a request naming another page build than the server's (409), and match every name of the body against the catalogue; the "CSRF" line of §14 (`grep -n 'CSRF' PRD.md`): such a request also writes `tracked.json` (a Save, a scan's mappings), and a form of another site cannot send one (JSON only needs a preflight, which the guard refuses).
- CLAUDE.md (`grep -n 'projects.js\|tracked.json\|PR 3\|admin' CLAUDE.md` finds each line):
  - "Project": the admin page in the first sentence's list; "`config.js` and `projects.js` are CommonJS" becomes "`config.js` is CommonJS";
  - "Where things are": the `projects.js` line goes; `tracked.mjs`: "tracked.json, or memory in fixture mode: the tracked sets (changed by the admin page's Save), the mappings grown by the builds and dated by the scans, the names a request may carry"; new lines `catalogue.mjs` (the workspace's repositories and the site's Jira projects for the admin page, joined with the tracked set), `public/admin.html` (the admin page), `public/admin.js` (its state, drawing, scans and Save), `public/admin-model.js` (its pure parts); `cache.mjs` adds "the catalogue (an hour)"; `public/local-storage.js` adds "and, in the tab's sessionStorage, the dashboard view the admin page's ← Dashboard goes back to";
  - "Setup": `tracked.json` is written at the first start with nothing tracked: open the admin page (the gear icon); "Without Atlassian access": the fixture catalogue, a Save in memory;
  - "Add a repository or a Jira project": "the admin page (the gear icon of the banner): tick it, scan it if its mapping is unknown, Save";
  - "Add or change an endpoint": "a route that changes state takes `writeGuards` (index.mjs: JSON only, the page's build, 100 kB) and matches every name of its body against the catalogue or the tracked set through a `Set`; a test of each refusal";
  - pitfall 1: "`tracked.json` is written by `PUT /api/tracked` and the mapping writes only, never served"; pitfall 9: "`apiFetch` sends a write's `X-Page-Build`: a server serving another page answers 409"; pitfall 14: "`admin.js` imports the pure modules and app-shell.js's theme and help, never app.js".
- The spec: unchanged unless a Decision changed after the plan review (it carries this plan's changes since stage 3).

- [x] **Step 2: Update the Status and commit**

Tick the plan's steps, write the Status (Done with commits, figures against the baseline, Remains, Open minors, By design).

```bash
git add README.md PRD.md CLAUDE.md docs/superpowers/plans/2026-12-05-repository-admin.md
git commit -m "docs: the admin page, the catalogue, the scan, projects.js gone (#160)"
```

---

## Owner check: the catalogue against the real Bitbucket and Jira

Not a build task: it reads `config.js` (relay.md "Only the owner"). It gates the merge of PR 3, not the build. It needs no code of this PR and runs from the main checkout, which has `config.js`. It sends read-only GETs: the Bitbucket repository pages (3 expected), the Jira project pages (3 or 6), and one scan request of `products.secollab`; nothing is written.

```bash
cd /Users/frej/Sites/pr-tree && node --input-type=module <<'EOF'
const base = new URL(`file://${process.cwd()}/`);
const { default: config } = await import(new URL('config.js', base));
const basic = (user, secret) => `Basic ${Buffer.from(`${user}:${secret}`).toString('base64')}`;
const bitbucket = basic(config.bitbucket.username, config.bitbucket.password);
const jira = basic(config.jira.username, config.jira.apiKey);
let requests = 0;
async function get(url, authorization) {
    requests++;
    const response = await fetch(url, { headers: { Authorization: authorization, Accept: 'application/json' } });
    if (!response.ok) throw new Error(`${response.status} ${url}`);
    return response.json();
}
const repositories = [];
let next = `https://api.bitbucket.org/2.0/repositories/${config.bitbucket.workspace}?pagelen=100&fields=next,values.slug,values.project.key,values.project.name,values.updated_on`;
let bitbucketPages = 0;
while (next) {
    const page = await get(next, bitbucket);
    bitbucketPages++;
    repositories.push(...page.values);
    next = page.next;
}
const projects = [];
let jiraPages = 0;
let maxResultsAnswered;
for (let startAt = 0; ; ) {
    const page = await get(`https://${config.jira.siteName}.atlassian.net/rest/api/3/project/search?maxResults=100&startAt=${startAt}`, jira);
    jiraPages++;
    maxResultsAnswered ??= page.maxResults;
    projects.push(...page.values);
    startAt += page.values.length;
    if (page.isLast !== false || page.values.length === 0) break;
}
const tracked = await (await import('node:fs/promises')).readFile(new URL('tracked.json', base), 'utf8').then(JSON.parse, () => ({ repositories: [], jiraProjects: [] }));
const slugs = new Set(repositories.map(repository => repository.slug));
const keys = new Set(projects.map(project => project.key));
const scan = await get(`https://api.bitbucket.org/2.0/repositories/${config.bitbucket.workspace}/products.secollab/pullrequests?state=OPEN&pagelen=50&fields=values.title,values.source.branch.name`, bitbucket);
console.log({
    bitbucketPages, repositories: repositories.length,
    withoutProject: repositories.filter(repository => !repository.project?.key).length,
    withoutUpdatedOn: repositories.filter(repository => !repository.updated_on).length,
    bitbucketProjects: new Set(repositories.map(repository => repository.project?.key)).size,
    sample: repositories[0],
    jiraPages, jiraProjects: projects.length, maxResultsAnswered, jiraSample: { key: projects[0]?.key, name: projects[0]?.name },
    slugPattern: repositories.filter(repository => !/^(?!\.\.?$)[A-Za-z0-9._-]+$/.test(repository.slug)).map(repository => repository.slug),
    keyPattern: projects.filter(project => !/^[A-Z][A-Z0-9_]*$/.test(project.key)).map(project => project.key),
    trackedMissing: [...tracked.repositories.filter(name => !slugs.has(name)), ...tracked.jiraProjects.filter(key => !keys.has(key))],
    scanValues: scan.values.length, scanSample: scan.values[0], scanHasNext: 'next' in scan,
    requests
});
console.log(`RESULT: ${bitbucketPages >= 1 && repositories.length > 0 && jiraPages >= 1 && projects.length > 0 && scan.values.every(value => 'title' in value && value.source?.branch?.name) ? 'the catalogue reads as planned' : 'DIFFERENT: send this output to the session'}`);
EOF
```

Expected: about 267 repositories over 3 Bitbucket pages, 279 Jira projects over 3 pages (`maxResultsAnswered` 100) or 6 (50), no repository without a project or `updated_on`, no slug or key outside the patterns (or the ones listed are left out, logged), `trackedMissing` empty, the scan's values with a title and a branch name only, `RESULT: the catalogue reads as planned`.

## Baseline measurement

On a0adcd6 (2026-12-05, stage 3 of PR 3): fixture server `PORT=3101`, the SECOLLAB selection's URL (`http://localhost:3101/?repository=products.secollab&repository=products.secollab.client&repository=products.secollab.packaging&repository=products.web.oslc&jira=PRDOSLC&jira=SECOLLAB&jira=WEBCMN`), 112 `.pull-request` rows, headless Chrome over CDP (port 9333), PR 1's snippet (40 clicks per control) sent with `Runtime.evaluate` over a connection that enables no domain, a fresh tab per run. Median / p90, in ms:

| Run | participants | sprint | fix version |
|---|---|---|---|
| 1 | 0.70 / 1.10 | 0.60 / 0.80 | 0.60 / 0.70 |
| 2 | 0.70 / 0.90 | 0.60 / 0.70 | 0.60 / 0.70 |
| 3 | 0.70 / 1.20 | 0.70 / 0.80 | 0.70 / 0.80 |

PR 2's build measured 0.70 / 0.70 / 0.70, then 0.70 / 0.60 / 0.60, on the same URL. Task 7 compares its three runs with these medians (±0.2 ms).

## Status

Updated 2026-12-05 (stage 6: the PR review).

**Done**
- Mockups chosen by the owner (2026-12-05, 19:09 to 19:14), one batch of six questions, every recommendation: 1A the layout, 2A the scan buttons, 3A the browser asks before leaving, 4A the gear, 5A the nothing-tracked message with its button, 6A the catalogue's age beside the search. See "Chosen design"; spec §6.6 "Changed on 2026-12-05 (owner, mockups)".
- Baseline measured on a0adcd6 (see "Baseline measurement"; `npm test` 529 tests, 527 pass, 2 skipped, 0 fail).
- Plan written; the spec carries what it changed (§6.6, §14). A fork drafted Tasks 1 to 4 while the owner chose.
- Rehearsed in throwaway clones of a0adcd6, the tasks carried out from this plan's words, tests first, by two fresh Opus subagents at once: one did Tasks 1 to 4 (four commits; 537, 545, 547, 554 tests then, 2 skipped, 0 fail; the start checks of Task 4 Step 6 as written; the non-fixture glue run against a fake-Atlassian preload: a 429 in the middle of a scan answered 503 with what was scanned, nothing sent after it), the other Tasks 5 to 7 Steps 1 to 4 (three commits; +11, +1, +1 tests; the admin page driven in headless Chrome with the routes faked in the page).
  - The page commits were then picked onto the server ones, with this stage's two fixes below: `npm test` 569 tests, 567 pass, 2 skipped, 0 fail; `index.mjs` and `cache.mjs` CRLF kept (`cache.mjs` without a final newline).
  - On that combination, the fixture server on port 3101 and headless Chrome over CDP: 18 checks on the real routes, all passed: the gear before the theme toggle; the admin page's age, counts, groups, hints and 90-day button ("Scan the 8 repositories…"); the 90-day scan (`products.oslc.samples` "PRDOSLC, WEBOSLC · scanned just now", WEBOSLC "1 repository", the date written); ticking WEBOSLC ticked and highlighted `products.oslc.samples`, "Unsaved: 1 repository and 1 Jira project added"; "← Dashboard" with unsaved changes opened the browser's `beforeunload` dialog, and Cancel kept the page; Save ("Saved at 19:48: 7 repositories and 4 Jira projects tracked…"); a bare dashboard tab opened before the Save adopted it at its next check ("All 7 repositories · All 4 Jira projects", no entry pushed); a tab at `?repository=products.web.oslc&jira=WEBCMN` met the 404 after WEBCMN was untracked and was replaced with `?repository=products.web.oslc` (10 rows); a PUT naming another build got 409 and saved nothing; nothing tracked: the message, the link to `admin.html`, "Nothing tracked" disabled, no `/api/pull-requests` request; no horizontal scroll at 400 px. Screenshots of both themes match the owner's mockup. No console error, warning or CSP violation on either page.
  - The filter pass on that combination at the SECOLLAB selection (112 rows, three runs): medians 0.70 / 0.60 / 0.60, 0.70 / 0.60 / 0.60, 0.70 / 0.70 / 0.60: the baseline's.
  - Corrected after it (the topic's ledger lists each finding with its evidence):
    - Task 1: a write in flight cleared the pending entry a later growth had made after a scan replaced the mapping, losing that growth on disk: the cleanup checks the entry is the one it took, and a ninth test pins it (it fails on the first words, passes with the check);
    - Task 2: `joinCatalogue` keeps `readAt`; the scan's work moved into `scanRepositories` with a test (a pause keeps what was scanned), so Review Focus 5 is tested; the catalogue's request count per read;
    - Task 3: `Object.hasOwn` in `fixtureScan`; no `tracked` shadowing;
    - Task 4: Step 2's expectations; three more refused names (`toString`, `../products.oslc`, `products.oslc?x`); one log line per Save; a refresh during a pause answers 503 (stated, Decision 7);
    - Task 6: the files list, the link button's underline, a stale comment, the panel closed when nothing is tracked;
    - Task 7: the page's layout (it sat in the sidebar's grid column), three colour pairs under 4.5:1, the narrow widths, the " · " between a mapping and its origin, the focus after scans, Save and Discard, the catalogue's reading and failed states, `saved` taken from the Save's answer, the scan's messages, Step 2's expectations and Step 5.8's URL. The CSS is now given whole, as the rehearsal wrote and checked it;
    - Task 8: README's "Network access" and the upgrade note for a `projects.js` edited by hand; PRD's NFR-SEC9 and CSRF line.

    The clones are deleted.
- Plan review (stage 4, a fresh session, unattended), the plan carried out from its own words in a throwaway clone of 1f8c3e0, tests first: every Step 2 failure as written; 538, 547, 549, 556, 567, 568, 569 tests, 2 skipped, 0 fail, the counts the plan then gave; CRLF kept; `npm run test:coverage` runs. Task 4 Step 6's three start checks as written (port 3102). index.mjs's glue run against a fake-Atlassian preload (Decision 23). The 14 browser checks on the real routes (port 3101, headless Chrome over CDP), the dashboard's filters, panel and history included, the page at the real catalogue's volume (a tick renders in about 2 ms), Review Focus 5 and 6 on the page; the filter pass at the baseline (medians 0.70 / 0.60 / 0.60 to 0.70). The topic's ledger has the batch with its evidence.
  - Ruled: Decisions 1 (no split), 16 and 23 kept; the build method subagent-driven.
  - Corrected (1 important, 7 minor), each rehearsed in the clone (571 tests, 569 pass, 2 skipped, 0 fail; the browser checks of each fix): "← Dashboard" read `document.referrer`, always empty under the server's `Referrer-Policy: no-referrer`: the gear stores the view in the tab's sessionStorage (Decision 19, Tasks 5 to 7); Step 5's order (the Stop left `products.oslc.samples` unscanned for the WEBOSLC tick and the Save of 7) and its console exception; a group toggle did nothing during a search, then folded the group after it (Decision 18); a dashboard tab showing "nothing tracked" never followed a Save (Decision 21); the admin page's reload tooltip was the dashboard's (Decision 20); Task 8's README item already done by PR 2 and its PRD section name; `scanned` built with `Object.fromEntries`; the focus back to Save after a refusal, the message's icons. New figures: 538, 547, 549, 556, 567, 569, 571.
  - Scoped re-review of these changes (a fresh Sonnet subagent): 1 important, applied and checked in the browser (a tab with nothing tracked read `/api/tracked` through `loadTracked` at each show, twice for two quick shows, and rebuilt its message, dropping the focus on its link: `checkTrackedSet`, one read at a time, late answers dropped, an unchanged set left alone), 4 minor applied (app-shell.js's import, Decision 19's cost, this Status's wording).
  - The clone is deleted.
- The build (stage 5, a fresh session, unattended, subagent-driven): each task a fresh implementer from this plan's words, tests first, then a task review (spec and quality); Opus for Tasks 4, 6, 7 and the reviews of Tasks 1, 4, 7, Sonnet otherwise. Every figure is this plan's (571 tests, 569 pass, 2 skipped, 0 fail; baseline 529 / 527 / 2 / 0 on a0adcd6), every Step 2 failure the plan's; CRLF kept (index.mjs 483/483, cache.mjs 194/194 without a final newline, as before the build).
  - Task 1, the tracked store: a497d73 (538 tests).
  - Task 2, the catalogue and the scan: aca64fb, 5125fc2 (the review: the two scan tests had been nested in another test) (547).
  - Task 3, the fixtures: 74f12ea (549).
  - Task 4, the routes, `apiFetch` writes, `projects.js` removed: 3b44ea1 (556).
  - Task 5, `admin-model.js`, Nothing tracked: 41c27ac (567).
  - Task 6, the dashboard (gear, nothing tracked, `adoptTracked`): d22148d (569).
  - Task 7, the admin page: 68d32de, and 1c81fd9, the review's fix round (571). A repository ticked while a batch scan had it in flight never ticked its Jira projects (the tick skipped its own scan, and only that scan re-ticked): the page keeps the ticked repositories waiting for a mapping and ticks their Jira projects when any scan lands (Decision 14); Discard returns to the set saved (minus the names the catalogue lacks) instead of the catalogue's flags, which a failed read after a Save left stale; the message's own icon coloured, not the arrow of its link. Checked in headless Chrome with the scan requests held 2 s.
  - Task 8, the documents and this Status: ce50a25 (571).
  - The final whole-branch review (Opus, 8d798be..ce50a25): ready "with fixes", minor only (0 critical, 0 important); it ran `npm test` (571), the CRLF counts, and probes of the write routes on a fixture server (null, string, `__proto__`, empty and list bodies, `constructor`, `[7]`: 400; a same-site PUT and a cross-site OPTIONS: 403; no CORS header on a preflight), and triaged the build's deferred minors (four to fix, the rest left: below). One fix wave, dde560b (573 tests, 571 pass, 2 skipped, 0 fail): a test of a scan replacing a scan in flight of the same repository (the replacement identity check had a surviving mutant; it fails now without the check); a cap of 50 pages on the Jira project search, with its test (an endpoint ignoring `startAt` would page until a 429 paused the dashboard for ten minutes, pitfall 4); refusal rows (`[7]` on the scan, a list body and `constructor` on the Save) and the scan refusals leaving the mappings unchanged; the state message's icon `aria-hidden`; the pause text when the pause has ended (no "until 01:00"); each group's scan button named with its group; the wording of PRD F1.6 (a group scan is not capped at 100), README (the catalogue is read again at the next visit after an hour), CLAUDE.md pitfall 1 (`tracked.json` is also written at the first start) and tracked.mjs's comments (a hand edit's tracked sets are overwritten by a Save before the next start; `strict` rejects; what `revision` counts). A scoped re-review (Sonnet) of the wave: every item addressed.
  - Task 4 Step 6, the start checks (a scratch clone, port 3102, each server stopped by its PID, the clone deleted): 088ed48's `config.js` exits 1 with "config.js requires ./projects, which is gone: remove the lines ..."; neither `tracked.json` nor `projects.js` writes `tracked.json` with nothing tracked ("no projects.js, choose the repositories in the admin page"); a kept `projects.js` (a0adcd6) writes it "from projects.js: 6 repositories, 3 Jira projects".
  - Decision 23's glue, run once on 3b44ea1 against a fake-Atlassian preload (answers from the fixture world, throws for any other URL; a scratch clone with the template `config.js`; port 3101): 5 of 5 pass. The catalogue paged (2 Bitbucket pages of 5, 3 Jira pages of 2: 5 requests) and kept; a scan of 5 with a 429 on the second answered 503 with the 4 scanned, dated in `tracked.json`; during the pause the cached catalogue 200, `?refresh=1` 503, a Save 200 (`tracked.json` written, one "saved" line), a selection 503, nothing sent; `constructor` 400, `text/plain` 415, another build 409, nothing sent; the glue read matches what ran. (The fifth scan request was sent: the four slots had freed before the 429 came back; refusing what is queued after a 429 is `atlassianFetch`'s pause, tested in its own tests.)
  - Task 7 Steps 5 and 6, by a separate checker (Opus, on 68d32de; fixture server on port 3101, headless Chrome over CDP on port 9333, both stopped by their PIDs): light 13 of 14, dark 9 of 10 (check 5 in dark too). The one failing text, check 9 in both themes: the reopened dashboard tab reads "All 3 repositories · PRDOSLC" where Step 5.9 says "All 2". The plan's count is wrong, not the code: check 7's 90-day scan dated `products.oslc.samples` "PRDOSLC, WEBOSLC", so ticking PRDOSLC ticks three repositories (Decision 13, one step); "2" holds before that scan only. The rest of 9 passes (it reads `/api/tracked` when shown again, loads 19 rows, adds no history entry). Check 14: no CSP line, exception or console error, but the expected 409 (check 10) and the browser's own 404 line check 8 provokes. Screenshots of both themes (1280, 920, 640, 400 px; the nothing-tracked dashboard) match the mockup's layout.
  - Step 6, the filter pass (SECOLLAB selection, 112 rows, a DevTools connection enabling no domain, a fresh tab per run), medians participants / sprint / fix version in ms: 0.70 / 0.70 / 0.70, 0.70 / 0.70 / 0.70, 0.70 / 0.60 / 0.70, each within 0.2 ms of the baseline.
  - Departures from the plan, each small and reviewed:
    - Task 6: `adoptTracked` repaints the empty state when the tracked names changed and nothing is selected (`?repository=`), so such a tab does not keep "nothing tracked" after a Save adds names (an unchanged set leaves the message and its focus alone);
    - Task 7: the focus falls back after a re-render (a row's Scan, hidden unless hovered or focused, refuses the focus: its checkbox, a group's toggle, or the search box); Refresh gets the focus back after its read; an older catalogue read is dropped when a newer one has started; the waiting set and Discard's source of the fix round; `.admin-message.success > i` and `.error > i` in place of the plan's `i`;
    - Step 5.9's "All 2 repositories" is "All 3" after Step 5.7's scan;
    - 573 tests, not the plan's 571: the final fix wave's two tests;
    - the cap of 50 Jira pages and the group scan buttons' names, from the final review.
- The owner check of the catalogue (the "Owner check" section), run at the owner's request from the main checkout on 2026-12-05 at 22:0x, the script verbatim (7 read-only GETs, nothing written): passed. 267 repositories over 3 Bitbucket pages, 26 Bitbucket projects, none without a project or `updated_on`; 279 Jira projects over 3 pages (`maxResultsAnswered` 100); no slug or key outside the patterns; the `products.secollab` scan answered 50 values, each a title and a branch name only; "the catalogue reads as planned". (`trackedMissing` was empty because the main checkout has no `tracked.json` yet.)
- The PR review (stage 6, a fresh session, unattended), on ada77dd in a throwaway clone: `npm test` 573 tests, 571 pass, 2 skipped, 0 fail. Review Focus 1 to 6 checked deliberately: index.mjs's glue run again against a fake-Atlassian preload (the catalogue paged, a 429 in the middle of a scan of 5 answering 503 with the 4 scanned and dated, during the pause the cached catalogue 200, a refresh, a selection and a scan 503, a Save 200, nothing sent); the request-body names (`constructor`, `__proto__`, `toString`, `hasOwnProperty`, `../products.oslc`, `products.oslc?x`, a number, 101, empty, a list, `null`, a string) and the other writes (403 cross-site and same-site, 415 for six content types, 409, 400, 413), nothing sent, `tracked.json` unchanged; the start checks (an old `config.js` stops the start with the two lines, a kept `projects.js` is read once); 30 mutations, 28 caught at once (the store's queue, its identity checks, the order of a Save, the revision, the catalogue matches, the guards, the selection key); 19 browser checks in each theme, all passed (the fix wave's pause text without an end, group scan names and state icon; leaving with unsaved changes, Discard, Saves refused 400, 503, 500 and 409); two open dashboard tabs following a Save that untracks WEBCMN (the pinned one through the 404 path, the bare one adopting the new set, no history entry); the filter pass at 0.70 / 0.70 / 0.60, 0.70 / 0.60 / 0.70, 0.70 / 0.70 / 0.70 (medians, within 0.2 ms of the baseline). 0 critical, 0 important, 1 minor, fixed: the two surviving mutants (joinCatalogue's `missing` and the scan's `scanned` kept the #105 rule with no test pinning it) get a test, 7dc2a3a, red on each mutant (574 tests, 572 pass, 2 skipped, 0 fail); a scoped re-review of it (Sonnet): the test right, red on each mutant, nothing else touched. No issue filed.

**Remains**
- The merge of #163 (the owner's). PR 2, #162, merged first as spec §9's landing order says (2026-12-05 21:57, 14263fd; #159 closed), and #163 now targets `master` (MERGEABLE, CLEAN, 16 commits).
- The owner's upgrade of the main checkout, in this order (the final review found it has no `tracked.json` yet and its `config.js` still requires `./projects`): run PR 2's server there once, so `tracked.json` is written from `projects.js`; copy `projects.js` aside if it was edited by hand (pulling PR 3 deletes it); pull PR 3; remove `const projects = require('./projects');` and `projects: projects,` from `config.js` (until then the start stops with a message naming them). Pulling PR 3 first starts with nothing tracked and empty mappings.
- ~~At release (the owner's): the version and the changelog (Decision 24).~~ Released in 4.0.0 (2026-12-26).

**Open minors (not planned)**
- A JSON body that is a string or `null` gets 400 "Body is not JSON" (body-parser's strict mode): it is JSON, not an object (rehearsal).
- The routes' 503 and 500 answers are not reached in fixture mode (no 429 there): the glue check ran them once.
- A Refresh's fresher catalogue is dropped when a Save's cached read overtakes it (the page then shows the older age until the next read).
- A batch scan sends again a name a tick's own scan has in flight (a second request), and the first answer clears its "scanning...".
- The focus on a row's Scan falls back to its checkbox at a re-render the user did not cause (the minute timer, a scan's answer).
- A Save that empties the tracked set while the dashboard's panel is open drops the focus to the page (the panel closes, its button is disabled).
- The scan progress never reads "Scanning N of N", and a second scan's start is not announced when its text equals the first one's.
- After a Save that changes the tracked names but not a dashboard tab's selection, the tab's title can lag until its next render (the panel follows at once).
- A ticked repository waiting for its mapping stays waiting when a catalogue read (not a scan) brings the mapping; a later scan of it ticks its Jira projects.
- `ageText` of an unparsable date reads "NaN days ago" (a hand-edited `updatedAt` only).
- A scan the pause refuses still writes its per-repository performance line ("0 pull requests read"), and one repository reads "Scan of 1 repositories" (PR review: log wording only).
- Kept by the final review's triage, each readable in place or harmless: no test of a strict Save failing while mappings are pending; the catalogue's request counter is per factory (reads never overlap); a failed half of the catalogue's two reads lets the other finish; body-parser's own errors answer 400; `apiFetch` drops headers on a GET (none sends any); `fixtureScan` with `constructor` untested; `isUnsaved` compares the summary's text.

**By design**
- A fixture Save holds in memory until the server stops (Decision 2); a repository the fixtures do not track at start has no pull request (Decision 12).
- A scan reads the first 50 open pull requests of a repository (§6.6): a repository with more may miss a Jira project only its later pull requests mention.
- With a tracked name the catalogue lacks, the admin page opens with an unsaved removal (Decision 16), so leaving it asks "Leave site?" until a Save drops the name (rehearsal).
- A gear opened in a new tab (a middle click) stores no view: that admin page's "← Dashboard" leads to the bare dashboard (Decision 19).
- The 90-day scan button sits on its own row under the toolbar (the plan's markup, rehearsed and compared with the mockup in stages 3 and 4; 2A's excerpt shows it beside the search box).
- A scan's mappings of repositories not tracked stay in `tracked.json` after a Save (Decision 4: a scan maps any repository of the catalogue; the admin page shows them).
