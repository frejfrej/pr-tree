# Admin Save Returns to the Dashboard; Export and Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended, Decision 16) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Topic #164, one PR (`Fixes #164`): a successful Save on the admin page returns to the dashboard view it was opened from, which shows the confirmation until it is closed; nothing changes the draft while a Save is in flight, and Save waits for the scans and the catalogue reads; the admin page exports the server's state (the tracked sets, the mappings, the SYNC results) to one JSON file and imports such a file, merging it with what the server has and dropping what it does not know.

**Architecture:** Two routes in index.mjs: `GET /api/export` (built by a pure `buildExport`) and `POST /api/import` (the write guards with a 2 MB body, a pure envelope check and `readImport` against the catalogue's names, then `tracked.mergeMappings` and `syncCache.mergeEntries`). The tracked sets are never changed by an import: the page adds the known names to its draft and the user's Save applies them. The confirmation crosses from the admin page to the dashboard through the tab's sessionStorage.

**Tech Stack:** Node.js 20.11+ ES modules, Express 5, `node:test`; vanilla ES modules in `public/`, no build step.

**Spec:** `docs/superpowers/specs/2026-12-06-admin-save-export-design.md` (approved by the owner 2026-12-06; the spec review's rulings cf06f44 and f59ff42, its "Changed on 2026-12-06" paragraphs). Read it whole before any task; § numbers below are the spec's. The design record it extends: `docs/superpowers/plans/2026-12-05-repository-admin.md` (Decisions 4, 9, 14, 15, 16, 19, 20).

**Baseline** (master 4e84a63, 2026-12-06): `npm test` 574 tests, 572 pass, 2 skipped (shells not installed), 0 fail. Filter pass at the SECOLLAB selection (fixture server, 112 rows): medians 0.60 to 0.70 ms.

## Global Constraints

- `index.mjs` and `cache.mjs` are CRLF (pitfall 17); `index.mjs` has no newline after its last line. After each edit: `grep -c $'\r$' index.mjs` equals `wc -l < index.mjs` (483 and 483 before this plan: every line ends with CRLF but the last, which has neither), and `git diff --stat index.mjs` counts only the lines meant. No other CRLF file is touched (`cache.mjs` is not).
- A name from the import file reaches `tracked.json`, `sync-cache.json` or an Atlassian URL only after an exact match against the catalogue through a `Set` (#105: `constructor`, `__proto__`, `toString` are names like any other); objects built from such names use `Map`s or `Object.fromEntries`, never assignment.
- The import route's refusals, in this order, each JSON, nothing written: the request guard's 403 (unchanged, first), 415 `{ error: 'JSON only' }`, 409 `{ error: 'Page build' }`, 400 `{ error: 'Body is not JSON' }` or 413 `{ error: 'Body over 2 MB' }` (body-parser reads the size first), 400 `{ error: 'Not a pr-tree export' }`; then the catalogue as the Save reads it (503 during a pause, 500 otherwise). The other write routes keep 100 kB and `Body over 100 kB`.
- The export holds `format`, `version`, `exportedAt`, `tracked` (`repositories`, `jiraProjects`, `mappings`) and `syncResults` (`conflictRuleVersion`, `entries`) only: never `config.js`, a log, the catalogue or a cache entry.
- Dates: a date of the file (a mapping's `updatedAt`, a SYNC result's `computedAt`) is kept when `Date.parse` reads it, written as ISO 8601, and a date after the server's now is taken as now; the 90-day check comes after that clamp. Dates are compared through `Date.parse`, never as strings; a date here that does not parse counts as none (a mapping undated, a SYNC result past the 90 days).
- Fixture mode exports `syncResults.entries` `{}`, counts an import's SYNC results `dropped` and writes no file (§5.5: the fixture server opens the checkout's real `sync-cache.json`).
- Names and file text reach the page as text: DOM nodes and `textContent`, never `innerHTML` (pitfall 2); no inline script, style or handler (pitfall 14); colours as tokens in both themes (pitfall 15); each icon `aria-hidden`, each icon-only control an `aria-label` (pitfall 16); every `/api` request through `apiFetch` (pitfall 9).
- No version, no changelog entry (the owner's call at release).
- Commits `type: description (#164)`, ending with the `Co-Authored-By:` line the session's attribution reminder gives; files added by name; in a worktree one git command per Bash call. `npm test` passes before every commit.

## Review Focus

- An import file naming `constructor`, `__proto__`, `toString` or `../products.oslc` as a tracked name, a mapping's repository, a mapping's Jira key or a SYNC result's repository: dropped as unknown, written nowhere. Tests in Task 2 (`readImport`) and Task 3 (the route).
- An import of a file exported under another conflict rule version, or holding SYNC results older than 90 days, undated, or dated in the future: the old and undated ones dropped and counted, a future one taken as now, the rest imported. Task 2; a result here past 90 days counts as absent, Task 1.
- The same file imported twice, or into the server it came from: nothing changes, every mapping `kept`, the SYNC results all `kept`, and the page says "Imported: nothing new." when no name is new to its draft. Tasks 1, 3 and 4; the browser in Task 6.
- A JSON file that is not an export (a `tracked.json`, a `sync-cache.json`, a list): 400 `Not a pr-tree export`, the page says "This file is not a pr-tree export.", nothing written. A file that is not JSON: the same message, nothing sent. Tasks 2, 3 and 6.
- An import merging mappings while a build's growth or a scan is being written: the store's one write queue ends cleanly, both reach the file. Task 1.
- A Save in flight: no tick, Discard, scan, Refresh or Import can change the draft, so the redirect never asks "Leave site?" and never leaves the confirmation behind. Save waits for every scan (the tick's own included) and for a catalogue read. Back from the dashboard after a Save gives a usable admin page, not the one the Save left (Decision 12). Task 6's browser checks.

## Decisions

Numbered for the plan review; each has its recommendation, taken unless the review objects. None is open: each follows the spec or settles what §8 left to the builder.

1. **One PR, seven tasks** (spec §7): 1 to 3 the server (the merges, the export and import reading, the routes), 4 to 6 the page (the pure parts, the dashboard's bar, the admin page), 7 the documents. A split after Task 3 would ship two routes no page calls. Recommendation: one PR. Cost if wrong: one PR review of about 1,050 changed lines, 680 of them outside the tests (the rehearsal's diff).
2. **`mergeMappings(found)` answers `{ merged, kept, written }`**: the counts from memory before any await (the route answers them at once), `written` the write's promise (whether it wrote; never rejects, it logs). Each mapping whose name fits the pattern counts in exactly one of `merged` (taken, replaced by a later scan, dated, or given a key it lacked) and `kept` (left as it was: equal dates, an earlier date, nothing new). A name outside the pattern counts in neither (the route's names passed the catalogue, whose names fit it). Cost if wrong: none (the counts are memory's).
3. **The merge writes through the store's own paths** (Decision 4 of #157): a dated outcome (taken with a date, replaced by a later scan, an undated mapping dated by the file) goes as a scan's replacement (`memory`, `dates`, `replacements`, `pending` deleted); a key added without a date change (taken undated, a union under the date here, two undated sides) goes as a build's growth (`memory` and `pending`), so a hand edit and a growth in flight are kept as today, and an undated mapping taken with no key is still written (`{ jiraProjects: [] }`). `writeDocument` is unchanged. Cost if wrong: none found by the tests of the queue.
4. **A date here that does not parse counts as none** (tracked.json accepts any string): with a dated file side the file's date replaces it (the union of the keys); with an undated file side only the keys are added and the odd date stays. Cost if wrong: a hand-edited date kept.
5. **The sync cache's one freshness test** (`fresh(entry)`: computed within `maxAgeDays` of `now()`, an unparsable date not) is shared by the prune, `entriesForExport` and `mergeEntries` (§5.4, the scoped re-review). Cost if wrong: none.
6. **`migration.mjs` at the root, pure** (§8): `buildExport`, `isExportEnvelope`, `readImport`, tested on their own. The coverage include pattern `*.mjs` already covers it: no `package.json` change (rehearsal). Cost if wrong: a file name.
7. **The file's dates are normalized in `readImport`** (ISO 8601, clamped to now, then the 90 days), so the store and the cache get dates they can compare. Cost if wrong: none.
8. **The import route does not wait for the mapping write** (as a build's growth): memory is merged first, the answer and the catalogue read after it show the merge; a write failure is logged, the mappings stay pending for the next write. The SYNC save is not awaited either (it logs). Cost if wrong: a 200 for an import whose file write failed, logged in error.log.
9. **The page sends the file's text as read** once `JSON.parse` accepts it, not the parsed object again: the size the page checks (`file.size`, 2 MB) is the size the server's parser counts. Cost if wrong: none.
10. **Import is disabled until the first catalogue** (`disabled` in admin.html, as Save and Discard are): the draft it adds to does not exist before. Export is always enabled (the server's state needs no catalogue). Cost if wrong: none.
11. **Nothing changes the draft while a Save is in flight** (§5.1, finding 3 and the re-review): the ticks, Discard, every scan button, Refresh and Import are disabled while `saving`; Save is disabled while `scan !== null`, `inFlight.size > 0` (the tick's own scan), `reading`, `importing` or `saving`, besides "no unsaved change". `loadCatalogue` renders when its read starts so Save shows disabled at once; `save()` returns early under the same conditions. Only a scan gives the footer a reason ("· Save after the scan", *My call* of §5.1); a catalogue read lasts under a second when cached and gets none. Cost if wrong: a disabled Save without a word for the length of a read.
12. **After a successful Save the page leaves without re-enabling anything**: `saved` from the answer, the confirmation into sessionStorage, `window.location.assign` of `#dashboardLink`'s `href`, and `save()` returns with `saving` still true. The success message, its "← Dashboard" link, `showMessage`'s link parameter, `.admin-message-link` and the follow-up catalogue read go. *Changed on 2026-12-06, plan review (finding 1)*: the browser keeps the page it leaves in its back/forward cache, so Back from the dashboard restored it as the Save left it: `saving` true, every control disabled for good, the footer of before the answer. A `pageshow` listener reloads a page restored while `saving` (`event.persisted && saving`); a page left otherwise (unsaved changes, the leave confirmed) comes back with its draft, as before. Cost if wrong: one reload after Back.
13. **The confirmation bar is shown before `loadTracked()`** and kept outside `#pull-requests`; × hides it and empties its text; when × had the focus it goes to the main pane's first control (Collapse all when the toolbar shows, else the first link or button of the tree pane), else the page keeps it. Cost if wrong: a focus place.
14. **After an import's 200, the catalogue is read again before the draft changes** (`await loadCatalogue()`), then `addImported` unions the answer's names into the draft, highlighted as `changed`, and the message replaces any message the read showed. Cost if wrong: one more catalogue request (cached: no Atlassian request).
15. **The toolbar's catalogue part wraps** (`.admin-catalogue` `flex-wrap: wrap`, `white-space` normal on the part, each button `nowrap`): with Export and Import it is 406 px wide on one line, where a 400 px window leaves it 368 (rehearsal); wrapped, Import goes to a second line. Cost if wrong: one CSS rule.
16. **The build method: subagent-driven** (stage 4 names it): seven tasks sharing interfaces (Task 3 consumes 1 and 2; Task 6 consumes 3, 4 and 5), a fresh implementer per task and a task review, as #157's build. Cost if wrong: more tokens than a native build.

---

### Task 1: The merges of the store and of the sync cache (`tracked.mjs`, `sync-cache.mjs`)

**Files:**
- Modify: `tracked.mjs`, `sync-cache.mjs`, `test/tracked.test.mjs`, `test/sync-cache.test.mjs`

**Interfaces:**
- Produces:
  - the tracked store gains `mergeMappings(found: Map<string, { jiraProjects: string[], updatedAt?: string }>): { merged: number, kept: number, written: Promise<boolean> }` (Decisions 2 to 4);
  - the sync cache gains `entriesForExport(): Object<string, object>` (the current rule version's entries computed within the last 90 days, keys without the version prefix, each with its `computedAt`, sorted by key) and `mergeEntries(entries: Map<string, object>): { added: number, kept: number }` (keys without the prefix; memory only: the caller calls `save()`) (Decision 5).

- [x] **Step 1: Write the failing tests**

`test/tracked.test.mjs`, at the end:

```js
test('an import merges the mappings: absent here, taken; both dated, the later wins whole; one dated, the keys united under its date; both undated, united; each counted merged or kept; memory first; the tracked sets untouched (#164)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {
        'repo-a': { jiraProjects: ['A1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-b': { jiraProjects: ['B1'], updatedAt: '2026-12-03T00:00:00.000Z' },
        'repo-c': { jiraProjects: ['C1'] },
        'repo-d': { jiraProjects: ['D1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-e': { jiraProjects: ['E1'] },
        'repo-h': { jiraProjects: ['H1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-i': { jiraProjects: ['I1'] },
        'repo-j': { jiraProjects: ['J1', 'J2'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-k': { jiraProjects: ['K1'], updatedAt: 'yesterday' }
    } });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    const found = new Map([
        ['repo-a', { jiraProjects: ['A2'], updatedAt: '2026-12-02T00:00:00.000Z' }],
        ['repo-b', { jiraProjects: ['B2'], updatedAt: '2026-12-02T00:00:00.000Z' }],
        ['repo-c', { jiraProjects: ['C2'], updatedAt: '2026-11-01T00:00:00.000Z' }],
        ['repo-d', { jiraProjects: ['D2'] }],
        ['repo-e', { jiraProjects: ['E2'] }],
        ['repo-f', { jiraProjects: ['F1'], updatedAt: '2026-12-04T00:00:00.000Z' }],
        ['repo-g', { jiraProjects: ['lower', 'G1'] }],
        ['repo-h', { jiraProjects: ['H2'], updatedAt: '2026-12-01T00:00:00.000Z' }],
        ['repo-i', { jiraProjects: ['I1'], updatedAt: '2026-12-02T00:00:00.000Z' }],
        ['repo-j', { jiraProjects: ['J1'] }],
        ['repo-k', { jiraProjects: ['K2'], updatedAt: '2026-12-01T00:00:00.000Z' }],
        ['repo-l', { jiraProjects: [] }],
        ['bad name', { jiraProjects: ['X'] }]
    ]);
    const { merged, kept, written } = store.mergeMappings(found);
    const expected = {
        'repo-a': { jiraProjects: ['A2'], updatedAt: '2026-12-02T00:00:00.000Z' },
        'repo-b': { jiraProjects: ['B1'], updatedAt: '2026-12-03T00:00:00.000Z' },
        'repo-c': { jiraProjects: ['C1', 'C2'], updatedAt: '2026-11-01T00:00:00.000Z' },
        'repo-d': { jiraProjects: ['D1', 'D2'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-e': { jiraProjects: ['E1', 'E2'] },
        'repo-f': { jiraProjects: ['F1'], updatedAt: '2026-12-04T00:00:00.000Z' },
        'repo-g': { jiraProjects: ['G1'] },
        'repo-h': { jiraProjects: ['H1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-i': { jiraProjects: ['I1'], updatedAt: '2026-12-02T00:00:00.000Z' },
        'repo-j': { jiraProjects: ['J1', 'J2'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-k': { jiraProjects: ['K1', 'K2'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-l': { jiraProjects: [] }
    };
    assert.deepEqual([merged, kept], [9, 3], 'a, c, d, e, f, g, i, k, l merged; b, h, j kept; the bad name in neither');
    assert.deepEqual(Object.fromEntries(store.allMappings()), expected, 'memory before any await');
    assert.equal(await written, true);
    const file = readJson(filePath);
    assert.deepEqual(file.mappings, expected);
    assert.deepEqual([file.repositories, file.jiraProjects, store.revision], [['repo-a'], ['PROJ'], 0]);
    const again = store.mergeMappings(found);
    assert.deepEqual([again.merged, again.kept, await again.written], [0, 12, false], 'the same mappings again: nothing changed, nothing written');
});

test('an import\'s merge during a mapping write in flight ends cleanly, and both reach the file (#164)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['K', 'L'], mappings: {} });
    const holding = holdingFirstRename();
    const { lines, log } = logs();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log, fileSystem: holding.fileSystem });
    const grown = store.addMappings(new Map([['repo-b', ['K']]]));
    await holding.renameReached;
    const { written } = store.mergeMappings(new Map([
        ['repo-a', { jiraProjects: ['L'], updatedAt: '2026-12-05T14:00:00.000Z' }],
        ['repo-b', { jiraProjects: ['L'] }]
    ]));
    holding.release();
    assert.deepEqual(await Promise.all([grown, written]), [true, true]);
    assert.deepEqual(lines.error, []);
    assert.deepEqual(readJson(filePath).mappings, { 'repo-a': { jiraProjects: ['L'], updatedAt: '2026-12-05T14:00:00.000Z' }, 'repo-b': { jiraProjects: ['K', 'L'] } });
});
```

`test/sync-cache.test.mjs`, at the end:

```js
test('the entries of the current rule version computed within the last 90 days, for an export: keys without the version, each with its date, sorted (#164)', () => {
    const file = tempFile();
    const now = () => Date.parse('2026-12-06T00:00:00.000Z');
    writeFileSync(file, JSON.stringify({ version: syncCacheVersion, entries: {
        '1:repo/0000000..1111111': { conflicts: true, computedAt: '2026-12-01T00:00:00.000Z' },
        '2:repo/bbbbbbb..ccccccc': { conflicts: false, computedAt: '2026-12-02T00:00:00.000Z' },
        '2:repo/aaaaaaa..ccccccc': { error: true, reason: 'too many files to check (300)', computedAt: '2026-12-03T00:00:00.000Z' },
        '2:repo/ddddddd..eeeeeee': { conflicts: false, computedAt: '2026-09-01T00:00:00.000Z' },
        '2:repo/fffffff..0000000': { conflicts: false, computedAt: 'not a date' },
        '2:repo/1111111..2222222': { conflicts: false }
    } }));
    assert.deepEqual(open(file, { now }).entriesForExport(), {
        'repo/aaaaaaa..ccccccc': { error: true, reason: 'too many files to check (300)', computedAt: '2026-12-03T00:00:00.000Z' },
        'repo/bbbbbbb..ccccccc': { conflicts: false, computedAt: '2026-12-02T00:00:00.000Z' }
    });
});

test('merged entries: a fresh entry here is kept, one past 90 days or undated counts as absent, a new one is added with its own date; written only when one was added (#164)', async () => {
    const file = tempFile();
    const now = () => Date.parse('2026-12-06T00:00:00.000Z');
    writeFileSync(file, JSON.stringify({ version: syncCacheVersion, entries: {
        '2:repo/eeeeeee..fffffff': { conflicts: true, computedAt: '2026-08-01T00:00:00.000Z' },
        '2:repo/1111111..2222222': { conflicts: true, computedAt: 'not a date' }
    } }));
    const cache = open(file, { now });
    cache.set('repo/aaaaaaa..bbbbbbb', { conflicts: true, files: ['a.js'] });
    const counts = cache.mergeEntries(new Map([
        ['repo/aaaaaaa..bbbbbbb', { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' }],
        ['repo/ccccccc..ddddddd', { error: true, reason: 'too many files to check (300)', computedAt: '2026-12-02T00:00:00.000Z' }],
        ['repo/eeeeeee..fffffff', { conflicts: false, computedAt: '2026-12-03T00:00:00.000Z' }],
        ['repo/1111111..2222222', { conflicts: false, computedAt: '2026-12-04T00:00:00.000Z' }]
    ]));
    assert.deepEqual(counts, { added: 3, kept: 1 });
    assert.deepEqual(cache.get('repo/aaaaaaa..bbbbbbb'), { conflicts: true, files: ['a.js'] });
    assert.deepEqual(cache.get('repo/ccccccc..ddddddd'), { error: true, reason: 'too many files to check (300)' });
    assert.deepEqual(cache.get('repo/eeeeeee..fffffff'), { conflicts: false });
    assert.deepEqual(cache.get('repo/1111111..2222222'), { conflicts: false });
    assert.equal(await cache.save(), true);
    const entries = JSON.parse(readFileSync(file, 'utf8')).entries;
    assert.deepEqual([entries['2:repo/ccccccc..ddddddd'].computedAt, entries['2:repo/eeeeeee..fffffff'].computedAt], ['2026-12-02T00:00:00.000Z', '2026-12-03T00:00:00.000Z'], 'the file\'s dates, not now');
    const reopened = open(file, { now });
    assert.deepEqual(reopened.mergeEntries(new Map([['repo/ccccccc..ddddddd', { conflicts: false, computedAt: '2026-12-05T00:00:00.000Z' }]])), { added: 0, kept: 1 });
    assert.equal(await reopened.save(), false, 'nothing added, nothing written');
});
```

- [x] **Step 2: Run them to see them fail**

Run: `node --test test/tracked.test.mjs test/sync-cache.test.mjs`
Expected: FAIL: the four new tests (`store.mergeMappings is not a function`, `entriesForExport is not a function`, `mergeEntries is not a function`); every other test passes.

- [x] **Step 3: Implement**

- `tracked.mjs`, in `createStore`, `mergeMappings(found)`, with a JSDoc saying the rule and the counts. A private `parsedDate(value)` (the string when `Date.parse` reads it, else `undefined`). For each `[name, mapping]` whose name passes `isRepositoryName`: `keys` = its `jiraProjects` filtered by `isJiraProjectKey`, once each, sorted; `date = parsedDate(mapping.updatedAt)`; `here = memory.get(name)`; `hereDate = parsedDate(dates.get(name))`; then:
  - no `here` (taken, merged): with `date`, a replacement (below); without, `memory.set(name, new Set(keys))` and `pending.set(name, new Set(keys))`, an empty set included (a mapping with no key is still written);
  - `date` and `hereDate`: `Date.parse(date) > Date.parse(hereDate)`: a replacement with the file's keys and date (merged); else kept;
  - `date` only (`here` undated, or its date does not parse): a replacement with the union of `here` and `keys` and the file's date (merged);
  - otherwise (`hereDate` only, or neither): each key `here` lacks is added to `memory` and `pending` as `addMappings` adds it; merged when one was added, else kept.
  
  A replacement is `replaceMappings`'s for one repository: `memory.set(name, new Set(valid))`, `dates.set(name, date)`, `pending.delete(name)`, `replacements.set(name, { jiraProjects: valid, updatedAt: date })` (`valid` sorted). The rehearsal made both steps private helpers, `replaceOne(name, valid, updatedAt)` (also called by `replaceMappings`) and `growOne(name, key)` (whether the key was new; also called by `addMappings`), which keeps the three writers on one rule. All of it before any await. Answers `{ merged, kept, written }`, `written` being `merged > 0 ? write(null, { strict: false }) : Promise.resolve(false)`. The header's sentence on the mappings becomes "grown by the builds, replaced and dated by the scans, merged by an import"; `openTrackedStore`'s `@returns` names `mergeMappings`.
- `sync-cache.mjs`: `const fresh = entry => Date.parse(entry.computedAt) >= now() - maxAgeDays * dayMs;` (an unparsable date is not fresh), used by `prune()` (`!fresh(entry) || !key.startsWith(prefix)`) and, in the returned object:
  - `entriesForExport()`: the entries whose key starts with `prefix` and that are fresh, keys without the prefix, values as stored (with `computedAt`), sorted by key (`<`), as an object built with `Object.fromEntries`;
  - `mergeEntries(entries)`: for each `[key, entry]`, `prefix + key` present and fresh: counted `kept`; else `entries.set(prefix + key, entry)` (its own `computedAt`, not `set()`'s), counted `added`; `dirty = true` only when `added > 0`; answers `{ added, kept }`. The header gains a sentence: an import merges entries, keeping the fresh ones known; the export reads the fresh ones.

- [x] **Step 4: Run them to see them pass**

Run: `node --test test/tracked.test.mjs test/sync-cache.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test` — Expected: 578 tests (574 + 4), 576 pass, 2 skipped, 0 fail.

```bash
git add tracked.mjs sync-cache.mjs test/tracked.test.mjs test/sync-cache.test.mjs
git commit -m "feat: the tracked store merges imported mappings, the sync cache exports and merges its results (#164)"
```

---

### Task 2: The export document and the import's reading (`migration.mjs`)

**Files:**
- Create: `migration.mjs`, `test/migration.test.mjs`

**Interfaces:**
- Produces (`migration.mjs`, pure: no file, no fetch, no config):
  - `buildExport({ tracked: { repositories: string[], jiraProjects: string[], mappings: Map<string, { jiraProjects: string[], updatedAt?: string }> }, syncResults: Object<string, object>, ruleVersion: number, now: Date }): object` — the document of §5.3;
  - `isExportEnvelope(body: unknown): boolean`;
  - `readImport(body: object, { repositories: Set<string>, jiraProjects: Set<string>, ruleVersion: number, now: number, maxAgeDays?: number = 90 }): { tracked: { repositories: string[], jiraProjects: string[] }, unknown: { repositories: string[], jiraProjects: string[] }, mappings: Map<string, { jiraProjects: string[], updatedAt?: string }>, mappingsDropped: number, syncEntries: Map<string, object>, syncDropped: number }` (`body` already passed `isExportEnvelope`; `now` in epoch ms).

- [x] **Step 1: Write the failing tests**

Create `test/migration.test.mjs`:

```js
/**
 * The export of the server's state for a migration and the reading of an
 * import against the catalogue's names (migration.mjs, #164): nothing unknown
 * kept, the file's dates as the server keeps them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildExport, isExportEnvelope, readImport } from '../migration.mjs';

const now = Date.parse('2026-12-06T12:00:00.000Z');
const known = { repositories: new Set(['products.oslc', 'products.web.oslc']), jiraProjects: new Set(['PRDOSLC', 'WEBCMN']), ruleVersion: 2, now };
const envelope = (fields = {}) => ({ format: 'pr-tree-export', version: 1, exportedAt: '2026-12-06T10:00:00.000Z', tracked: {}, ...fields });

test('buildExport: the tracked sets, the mappings and the SYNC results of the rule version, nothing else', () => {
    assert.deepEqual(buildExport({
        tracked: { repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'], mappings: new Map([['products.oslc', { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-05T20:51:29.256Z' }], ['products.web.oslc', { jiraProjects: [] }]]) },
        syncResults: { 'products.oslc/8e28849851c5..9ada47928d0e': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' } },
        ruleVersion: 2,
        now: new Date('2026-12-06T10:00:00.000Z')
    }), {
        format: 'pr-tree-export', version: 1, exportedAt: '2026-12-06T10:00:00.000Z',
        tracked: { repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'], mappings: { 'products.oslc': { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-05T20:51:29.256Z' }, 'products.web.oslc': { jiraProjects: [] } } },
        syncResults: { conflictRuleVersion: 2, entries: { 'products.oslc/8e28849851c5..9ada47928d0e': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' } } }
    });
});

test('isExportEnvelope: an export, its optional parts absent; not a tracked.json, a sync-cache.json, a list, another format or version', () => {
    assert.equal(isExportEnvelope(envelope()), true);
    assert.equal(isExportEnvelope(envelope({ tracked: { repositories: [], jiraProjects: [], mappings: {} }, syncResults: { conflictRuleVersion: 2, entries: {} } })), true);
    for (const body of [
        null, [], 'x', {},
        { version: 1, repositories: [], jiraProjects: [], mappings: {} },
        { version: 1, entries: {} },
        envelope({ format: 'other' }), envelope({ version: 2 }), envelope({ tracked: [] }), envelope({ tracked: null }),
        envelope({ tracked: { repositories: 'products.oslc' } }), envelope({ tracked: { mappings: [] } }),
        envelope({ syncResults: { entries: {} } }), envelope({ syncResults: { conflictRuleVersion: '2', entries: {} } }), envelope({ syncResults: { conflictRuleVersion: 2, entries: [] } })
    ]) {
        assert.equal(isExportEnvelope(body), false, JSON.stringify(body));
    }
});

test('readImport keeps the names the catalogue lists and drops the rest: tracked names, mappings and their keys, hostile names included (#105)', () => {
    const body = JSON.parse(JSON.stringify(envelope({ tracked: {
        repositories: ['products.web.oslc', 'products.oslc', 'products.gone', 'constructor', '__proto__', '../products.oslc', 7, 'products.oslc'],
        jiraProjects: ['WEBCMN', 'GONE', 'toString', null],
        mappings: {
            'products.oslc': { jiraProjects: ['PRDOSLC', 'NOPE', 'constructor'], updatedAt: '2026-12-01T00:00:00.000Z' },
            'products.web.oslc': { jiraProjects: ['WEBCMN'], updatedAt: 'not a date' },
            'products.gone': { jiraProjects: ['PRDOSLC'] },
            'toString': { jiraProjects: [] },
            'products.oslc.x': 'not an object'
        }
    } })).replace('"toString":{', '"__proto__":{"jiraProjects":[]},"toString":{'));
    const read = readImport(body, known);
    assert.deepEqual(read.tracked, { repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['WEBCMN'] });
    assert.deepEqual(read.unknown, { repositories: ['../products.oslc', '__proto__', 'constructor', 'products.gone'], jiraProjects: ['GONE', 'toString'] });
    assert.deepEqual([...read.mappings], [
        ['products.oslc', { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-01T00:00:00.000Z' }],
        ['products.web.oslc', { jiraProjects: ['WEBCMN'] }]
    ]);
    assert.equal(read.mappingsDropped, 4);
});

test('readImport keeps the SYNC results of the rule version, of a known repository, of either stored shape, within 90 days, and only their known fields', () => {
    const entries = {
        'products.oslc/aaaaaaa..bbbbbbb': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z', extra: 'dropped field' },
        'products.oslc/ccccccc..ddddddd': { conflicts: true, files: ['a.js'], reason: 'too many files to check (300)', computedAt: '2026-12-01T00:00:00.000Z' },
        'products.web.oslc/eeeeeee..fffffff': { error: true, reason: 'too many files to check (300)', computedAt: '2026-12-01T00:00:00.000Z' },
        'products.gone/aaaaaaa..bbbbbbb': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' },
        'constructor/aaaaaaa..bbbbbbb': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' },
        'products.oslc/xyz..bbbbbbb': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' },
        'products.oslc/1111111..2222222': { conflicts: 'no', computedAt: '2026-12-01T00:00:00.000Z' },
        'products.oslc/3333333..4444444': { conflicts: false, files: [7], computedAt: '2026-12-01T00:00:00.000Z' },
        'products.oslc/5555555..6666666': { error: true, computedAt: '2026-12-01T00:00:00.000Z' },
        'products.oslc/7777777..8888888': { conflicts: false, computedAt: '2026-08-01T00:00:00.000Z' },
        'products.oslc/9999999..aaaaaaa': { conflicts: false },
        'products.oslc/bbbbbbb..ccccccc': 'not an object'
    };
    const read = readImport(envelope({ syncResults: { conflictRuleVersion: 2, entries } }), known);
    assert.deepEqual([...read.syncEntries], [
        ['products.oslc/aaaaaaa..bbbbbbb', { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' }],
        ['products.oslc/ccccccc..ddddddd', { conflicts: true, files: ['a.js'], reason: 'too many files to check (300)', computedAt: '2026-12-01T00:00:00.000Z' }],
        ['products.web.oslc/eeeeeee..fffffff', { error: true, reason: 'too many files to check (300)', computedAt: '2026-12-01T00:00:00.000Z' }]
    ]);
    assert.equal(read.syncDropped, 9);
    const older = readImport(envelope({ syncResults: { conflictRuleVersion: 1, entries } }), known);
    assert.deepEqual([older.syncEntries.size, older.syncDropped], [0, 12], 'another rule version: every result dropped');
    const bare = readImport(envelope(), known);
    assert.deepEqual([bare.syncEntries.size, bare.syncDropped, bare.mappings.size, bare.mappingsDropped], [0, 0, 0, 0], 'the optional parts absent');
});

test('readImport writes the file\'s dates as ISO 8601, a date after now as now, then applies the 90 days; a date that does not parse leaves a mapping undated and drops a SYNC result (#164)', () => {
    const read = readImport(envelope({
        tracked: { mappings: {
            'products.oslc': { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-01' },
            'products.web.oslc': { jiraProjects: ['WEBCMN'], updatedAt: '2030-01-01T00:00:00.000Z' }
        } },
        syncResults: { conflictRuleVersion: 2, entries: {
            'products.oslc/aaaaaaa..bbbbbbb': { conflicts: false, computedAt: '2026-12-01T10:00:00+02:00' },
            'products.oslc/ccccccc..ddddddd': { conflicts: false, computedAt: '2031-05-05T00:00:00.000Z' },
            'products.oslc/eeeeeee..fffffff': { conflicts: false, computedAt: 'yesterday' },
            'products.oslc/1111111..2222222': { conflicts: false, computedAt: 1764979200000 }
        } }
    }), known);
    assert.deepEqual([...read.mappings], [
        ['products.oslc', { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-01T00:00:00.000Z' }],
        ['products.web.oslc', { jiraProjects: ['WEBCMN'], updatedAt: '2026-12-06T12:00:00.000Z' }]
    ]);
    assert.deepEqual([...read.syncEntries], [
        ['products.oslc/aaaaaaa..bbbbbbb', { conflicts: false, computedAt: '2026-12-01T08:00:00.000Z' }],
        ['products.oslc/ccccccc..ddddddd', { conflicts: false, computedAt: '2026-12-06T12:00:00.000Z' }]
    ]);
    assert.equal(read.syncDropped, 2);
});
```

- [x] **Step 2: Run them to see them fail**

Run: `node --test test/migration.test.mjs`
Expected: FAIL: the file fails to load (`Cannot find module '…/migration.mjs'`).

- [x] **Step 3: Implement `migration.mjs`**

Header comment: the export of the server's state (what is tracked, the mappings, the SYNC results) for a migration, and the reading of an import against the catalogue's names (§5.3, §5.4); pure, nothing written; `config.js` never in it; names matched through `Set`s, objects built from them with `Map`s or `Object.fromEntries`.
- `buildExport`: `{ format: 'pr-tree-export', version: 1, exportedAt: now.toISOString(), tracked: { repositories, jiraProjects, mappings: Object.fromEntries(mappings) }, syncResults: { conflictRuleVersion: ruleVersion, entries: syncResults } }`.
- `isExportEnvelope`: a non-list object with `format === 'pr-tree-export'`, `version === 1`, `tracked` a non-list object whose `repositories` and `jiraProjects` are lists or absent and whose `mappings` is a non-list object or absent, and `syncResults` absent or a non-list object with an integer `conflictRuleVersion` and a non-list object `entries`.
- A private `fileDate(value, now)`: a string `Date.parse` reads → `new Date(Math.min(Date.parse(value), now)).toISOString()`; anything else `null`.
- `readImport`:
  - tracked names: the strings of each list, once each; in the catalogue's `Set` → `tracked`, else → `unknown`; non-strings left out; each list sorted (`<`, no locale);
  - mappings (`Object.entries` of `tracked.mappings`, absent: none): kept when the name is in the repository `Set` and the value a non-list object whose `jiraProjects` is a list; its keys the strings in the Jira `Set`, sorted, once each; `updatedAt` = `fileDate(updatedAt, now)` when not `null`, else left out; any other entry counted in `mappingsDropped`; the kept mappings in a `Map`, in the file's order;
  - SYNC results (absent: none, nothing dropped): `conflictRuleVersion !== ruleVersion`: every entry dropped; else an entry is kept when its key matches `^([A-Za-z0-9._-]+)\/([0-9a-f]{7,40})\.\.([0-9a-f]{7,40})$` with the first group in the repository `Set`, its value a non-list object of one of the two shapes (`conflicts` a boolean, `files` absent or a list of strings, `reason` absent or a string; or `error === true` and `reason` a string, no `conflicts`), and `fileDate(computedAt, now)` not `null` and `>= now - maxAgeDays * 86400000` once parsed; the kept value holds only `conflicts`, `files`, `reason` (when present) or `error`, `reason`, then `computedAt` (the normalized date); the others counted in `syncDropped`.

- [x] **Step 4: Run them to see them pass**

Run: `node --test test/migration.test.mjs`
Expected: PASS, 5 tests.

- [x] **Step 5: Run the suite and commit**

Run: `npm test` — Expected: 583 tests (578 + 5), 581 pass, 2 skipped, 0 fail.

```bash
git add migration.mjs test/migration.test.mjs
git commit -m "feat: the export of the server's state and the reading of an import against the catalogue (#164)"
```

---

### Task 3: The export and import routes (`index.mjs`)

**Files:**
- Modify: `index.mjs` (CRLF), `test/server.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`tracked.mergeMappings`, `syncCache.entriesForExport`, `syncCache.mergeEntries`), Task 2 (`buildExport`, `isExportEnvelope`, `readImport`), `conflictRuleVersion` (conflicts.mjs, imported already).
- Produces:
  - `GET /api/export` → the document of `buildExport`;
  - `POST /api/import` → `{ tracked: { repositories, jiraProjects }, mappings: { merged, kept, dropped }, syncResults: { added, kept, dropped }, unknown: { repositories, jiraProjects } }`; the refusals of Global Constraints.

- [x] **Step 1: Write the failing tests**

`test/server.test.mjs`: the imports gain `import { conflictRuleVersion } from '../conflicts.mjs';`; `'export'` joins the route list of `every /api answer names the build…`. Three tests just before `fixture mode neither reads nor writes tracked.json` (that test then also pins that the import wrote no tracked.json):

```js
test('the export holds the tracked set, the mappings and no SYNC result in fixture mode, and no credential (#164)', async () => {
    const response = await fetch(`${baseUrl}/api/export`);
    assert.equal(response.status, 200);
    const text = await response.text();
    const body = JSON.parse(text);
    const tracked = await (await fetch(`${baseUrl}/api/tracked`)).json();
    assert.deepEqual(Object.keys(body).sort(), ['exportedAt', 'format', 'syncResults', 'tracked', 'version']);
    assert.deepEqual([body.format, body.version], ['pr-tree-export', 1]);
    assert.ok(Math.abs(Date.parse(body.exportedAt) - Date.now()) < 60000, 'the server\'s clock');
    assert.deepEqual([body.tracked.repositories, body.tracked.jiraProjects], [tracked.repositories.map(repository => repository.name), tracked.jiraProjects]);
    assert.deepEqual(body.tracked.mappings['products.web.oslc'], { jiraProjects: ['PRDOSLC', 'WEBCMN'] });
    assert.deepEqual(body.syncResults, { conflictRuleVersion, entries: {} });
    assert.doesNotMatch(text, /password|apiKey|username|bbAuth|jiraAuth/);
});

test('an import merges what the catalogue knows and drops the rest; it never changes the tracked set, and an export imported back changes nothing (#164)', async () => {
    const before = await (await fetch(`${baseUrl}/api/tracked`)).json();
    const syncCacheFile = path.join(root, 'sync-cache.json');
    const syncCacheBefore = existsSync(syncCacheFile) ? readFileSync(syncCacheFile, 'utf8') : null;
    const response = await writeJson('POST', 'import', {
        format: 'pr-tree-export', version: 1, exportedAt: new Date().toISOString(),
        tracked: {
            repositories: ['products.oslc.samples', 'products.gone', 'constructor', 7],
            jiraProjects: ['WEBOSLC', 'GONE', '__proto__'],
            mappings: { 'products.secollab.server': { jiraProjects: ['DOCS', 'NOPE'], updatedAt: '2026-12-01T00:00:00.000Z' }, 'products.gone': { jiraProjects: ['DOCS'] } }
        },
        syncResults: { conflictRuleVersion, entries: { 'products.oslc/aaaaaaa..bbbbbbb': { conflicts: false, computedAt: new Date().toISOString() } } }
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        tracked: { repositories: ['products.oslc.samples'], jiraProjects: ['WEBOSLC'] },
        mappings: { merged: 1, kept: 0, dropped: 1 },
        syncResults: { added: 0, kept: 0, dropped: 1 },
        unknown: { repositories: ['constructor', 'products.gone'], jiraProjects: ['GONE', '__proto__'] }
    });
    const catalogue = await (await fetch(`${baseUrl}/api/catalogue`)).json();
    assert.deepEqual(catalogue.repositories.find(repository => repository.name === 'products.secollab.server').mapping, { jiraProjects: ['DOCS'], updatedAt: '2026-12-01T00:00:00.000Z' }, 'never scanned by an earlier test: taken');
    assert.deepEqual(await (await fetch(`${baseUrl}/api/tracked`)).json(), before, 'the tracked set unchanged: the page ticks, the user saves');
    assert.equal(existsSync(syncCacheFile) ? readFileSync(syncCacheFile, 'utf8') : null, syncCacheBefore, 'fixture mode writes no sync-cache.json');
    const exported = await (await fetch(`${baseUrl}/api/export`)).json();
    const again = await (await writeJson('POST', 'import', exported)).json();
    assert.deepEqual(again, {
        tracked: { repositories: before.repositories.map(repository => repository.name), jiraProjects: before.jiraProjects },
        mappings: { merged: 0, kept: Object.keys(exported.tracked.mappings).length, dropped: 0 },
        syncResults: { added: 0, kept: 0, dropped: 0 },
        unknown: { repositories: [], jiraProjects: [] }
    }, 'imported back: every mapping kept');
    assert.deepEqual((await (await fetch(`${baseUrl}/api/export`)).json()).tracked, exported.tracked, 'imported back: nothing changed');
});

test('the import takes JSON only, from a page of the build served, 2 MB at most, an export only; each refusal is JSON and writes nothing (#164)', async () => {
    const before = await (await fetch(`${baseUrl}/api/export`)).json();
    const json = { 'Content-Type': 'application/json' };
    const file = JSON.stringify({ format: 'pr-tree-export', version: 1, tracked: { mappings: { 'products.oslc': { jiraProjects: ['DOCS'], updatedAt: '2030-01-01T00:00:00.000Z' } } } });
    for (const type of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
        const response = await rawRequest('POST', '/api/import', type ? { 'Content-Type': type } : {}, file);
        assert.deepEqual([response.status, JSON.parse(response.body)], [415, { error: 'JSON only' }], String(type));
    }
    assert.equal((await rawRequest('POST', '/api/import', { ...json, 'Sec-Fetch-Site': 'cross-site' }, file)).status, 403);
    const stale = await rawRequest('POST', '/api/import', { ...json, [pageBuildHeader]: '0000000000000000' }, file);
    assert.deepEqual([stale.status, JSON.parse(stale.body)], [409, { error: 'Page build' }]);
    const broken = await rawRequest('POST', '/api/import', json, '{ "format": ');
    assert.deepEqual([broken.status, JSON.parse(broken.body)], [400, { error: 'Body is not JSON' }]);
    const large = await rawRequest('POST', '/api/import', json, JSON.stringify({ format: 'pr-tree-export', version: 1, tracked: { repositories: ['x'.repeat(2.1 * 1024 * 1024)] } }));
    assert.deepEqual([large.status, JSON.parse(large.body)], [413, { error: 'Body over 2 MB' }]);
    const middle = await writeJson('POST', 'import', { format: 'pr-tree-export', version: 1, tracked: { repositories: ['x'.repeat(150 * 1024)] } });
    assert.equal(middle.status, 200, 'over the other write routes\' 100 kB, under 2 MB');
    for (const body of [{ version: 1, repositories: [], jiraProjects: [], mappings: {} }, { version: 1, entries: {} }, [], { format: 'pr-tree-export', version: 2, tracked: {} }]) {
        const refused = await writeJson('POST', 'import', body);
        assert.deepEqual([refused.status, await refused.json()], [400, { error: 'Not a pr-tree export' }], JSON.stringify(body));
    }
    assert.deepEqual((await (await fetch(`${baseUrl}/api/export`)).json()).tracked, before.tracked);
});
```

- [x] **Step 2: Run them to see them fail**

Run: `node --test test/server.test.mjs`
Expected: FAIL: the three new tests (404 on both routes); the build list passes (a 404 names the build too); every other test passes.

- [x] **Step 3: Implement (index.mjs, CRLF)**

Edit with a tool that keeps the CRLF line endings (each new line ends with `\r\n`; the last line keeps no newline).
- Imports: `import { buildExport, isExportEnvelope, readImport } from './migration.mjs';` after the `tracked.mjs` import.
- The body parser becomes a factory beside the other guards: `jsonBodyWithin(limit, overText)` returns the middleware `jsonBody` is today (`express.json({ limit })`, 413 → `overText`, 415 → `JSON only`, else `Body is not JSON`); `writeGuards = [requireJson, samePageBuild, jsonBodyWithin('100kb', 'Body over 100 kB')]`; `importGuards = [requireJson, samePageBuild, jsonBodyWithin('2mb', 'Body over 2 MB')]`, with a comment: the import alone takes 2 MB (a full export passes 100 kB). The guards' comment says "the write routes" instead of "the two write routes".
- After `PUT /api/tracked`, `GET /api/export`: `res.json(buildExport({ tracked: { repositories: [...tracked.repositories].sort(), jiraProjects: [...tracked.jiraProjects].sort(), mappings: tracked.allMappings() }, syncResults: fixtureSource ? {} : syncCache.entriesForExport(), ruleVersion: conflictRuleVersion, now: new Date() }))`; a comment: the server's state for a migration, never config.js (§5.3); fixture mode exports no SYNC result (the sync cache it opens is the checkout's real one, §5.5).
- `POST /api/import`, `importGuards`: not `isExportEnvelope(req.body)` → 400 `{ error: 'Not a pr-tree export' }`. In a `try`: `const listed = await readCachedCatalogue();` `const read = readImport(req.body, { repositories: new Set(listed.repositories.map(repository => repository.name)), jiraProjects: new Set(listed.jiraProjects.map(project => project.key)), ruleVersion: conflictRuleVersion, now: Date.now() });` `const mappings = tracked.mergeMappings(read.mappings);` (its `written` not awaited: it logs its own failure, Decision 8); the SYNC results: in fixture mode `{ added: 0, kept: 0 }` with every result dropped, else `syncCache.mergeEntries(read.syncEntries)`, then, when `added > 0`, ``syncCache.save().catch(error => log(`Error writing sync-cache.json: ${error.message}`, errorLogStream))``; one access line `Import: ${read.tracked.repositories.length} repositories and ${read.tracked.jiraProjects.length} Jira projects known, ${mappings.merged} mappings merged, ${sync.added} SYNC results added`; answers `{ tracked: read.tracked, mappings: { merged: mappings.merged, kept: mappings.kept, dropped: read.mappingsDropped }, syncResults: { added: sync.added, kept: sync.kept, dropped: read.syncDropped + (fixtureSource ? read.syncEntries.size : 0) }, unknown: read.unknown }`. The `catch`: ``answerFailure(res, `Error importing: ${error.message}`, error, { error: 'Internal Server Error' })``. A comment: the mappings and the SYNC results merged at once, the tracked sets never (the page ticks the names, the user saves, §5.4).
- Check: `grep -c $'\r$' index.mjs` equals `wc -l < index.mjs`; `tail -c 1 index.mjs` is not a newline.

- [x] **Step 4: Run them to see them pass**

Run: `node --test test/server.test.mjs test/request-guard.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test` — Expected: 586 tests (583 + 3), 584 pass, 2 skipped, 0 fail.

```bash
git add index.mjs test/server.test.mjs
git commit -m "feat: the export and import routes: the server's state for a migration, merged with what the catalogue knows (#164)"
```

---

### Task 4: The admin page's pure parts (`public/admin-model.js`, `public/local-storage.js`, `public/app-shell.js`)

**Files:**
- Modify: `public/admin-model.js`, `public/local-storage.js`, `public/app-shell.js`, `test/admin-model.test.mjs`, `test/local-storage.test.mjs`

**Interfaces:**
- Produces:
  - `admin-model.js`: `footerText(saved, draft, { waitingForScan: boolean }): string`; `addImported(draft, tracked): { draft: { repositories, jiraProjects }, added: { repositories, jiraProjects } }`; `importedText(answer, added): string`; `exportFileName(date: Date): string`; `exportedText(fileName: string, unsaved: boolean): string`;
  - `local-storage.js`: `takeSessionStorage(key): string | null` (reads then removes; never throws);
  - `app-shell.js`: `export const SAVED_NOTICE_STORAGE_KEY = 'prTree.savedNotice';` (comment: the confirmation a Save leaves for the dashboard it returns to, shown once).

- [x] **Step 1: Write the failing tests**

`test/admin-model.test.mjs`: the import gains `footerText, addImported, importedText, exportFileName, exportedText`; its header gains "the Save's waiting reason, the import's ticks and message, the export's file name and message (#164)"; at the end:

```js
test('footerText: the unsaved summary, and why Save waits while a scan runs (#164)', () => {
    const saved = { repositories: ['a'], jiraProjects: ['X'] };
    const draft = { repositories: ['a', 'b'], jiraProjects: ['X'] };
    assert.equal(footerText(saved, draft, { waitingForScan: false }), 'Unsaved: 1 repository added');
    assert.equal(footerText(saved, draft, { waitingForScan: true }), 'Unsaved: 1 repository added · Save after the scan');
    assert.equal(footerText(saved, saved, { waitingForScan: true }), 'No unsaved change');
});

test('addImported: the known names join the draft, the user\'s ticks kept, an unticked name ticked again; added lists the new ones (#164)', () => {
    const draft = { repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'] };
    assert.deepEqual(addImported(draft, { repositories: ['products.web.oslc', 'products.oslc'], jiraProjects: ['WEBCMN'] }), {
        draft: { repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'] },
        added: { repositories: ['products.web.oslc'], jiraProjects: ['WEBCMN'] }
    });
    assert.deepEqual(addImported(draft, draft), { draft, added: { repositories: [], jiraProjects: [] } });
});

test('importedText: what was ticked, what was merged, what was not found, the empty parts left out (#164)', () => {
    const answer = (merged, added, unknown = { repositories: [], jiraProjects: [] }) => ({ mappings: { merged, kept: 3, dropped: 0 }, syncResults: { added, kept: 5, dropped: 0 }, unknown });
    const none = { repositories: [], jiraProjects: [] };
    assert.equal(importedText(answer(6, 110, { repositories: ['products.old'], jiraProjects: [] }), { repositories: ['a', 'b'], jiraProjects: ['X'] }),
        'Imported: 2 repositories and 1 Jira project ticked (Save to track them), 6 mappings and 110 SYNC results merged. Not found here, so not imported: products.old.');
    assert.equal(importedText(answer(1, 0), none), 'Imported: 1 mapping merged.');
    assert.equal(importedText(answer(0, 0), { repositories: ['a'], jiraProjects: [] }), 'Imported: 1 repository ticked (Save to track them).');
    assert.equal(importedText(answer(0, 1, { repositories: ['a.b'], jiraProjects: ['GONE'] }), none), 'Imported: 1 SYNC result merged. Not found here, so not imported: a.b, GONE.');
    assert.equal(importedText(answer(0, 0), none), 'Imported: nothing new.');
    assert.equal(importedText(answer(0, 0, { repositories: ['products.old'], jiraProjects: [] }), none), 'Imported: nothing new. Not found here, so not imported: products.old.');
});

test('exportFileName and exportedText: the local date; the unsaved changes the file does not hold (#164)', () => {
    assert.equal(exportFileName(new Date(2026, 11, 6, 23, 59)), 'pr-tree-export-2026-12-06.json');
    assert.equal(exportFileName(new Date(2027, 0, 2, 0, 1)), 'pr-tree-export-2027-01-02.json');
    assert.equal(exportedText('pr-tree-export-2026-12-06.json', false), 'Exported to pr-tree-export-2026-12-06.json.');
    assert.equal(exportedText('pr-tree-export-2026-12-06.json', true), 'Exported to pr-tree-export-2026-12-06.json. Unsaved changes are not in it: save first to include them.');
});
```

`test/local-storage.test.mjs`: the import gains `takeSessionStorage`; at the end:

```js
test('takeSessionStorage reads an entry once: the value, then null; null and no throw when storage is blocked or absent (#164)', t => {
    const previous = globalThis.sessionStorage;
    t.after(() => { globalThis.sessionStorage = previous; });
    const map = new Map([['prTree.savedNotice', 'Saved at 14:32']]);
    globalThis.sessionStorage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) };
    assert.equal(takeSessionStorage('prTree.savedNotice'), 'Saved at 14:32');
    assert.equal(takeSessionStorage('prTree.savedNotice'), null);
    const blocked = () => { throw new Error('SecurityError'); };
    globalThis.sessionStorage = { getItem: blocked, setItem: blocked, removeItem: blocked };
    assert.equal(takeSessionStorage('prTree.savedNotice'), null);
    delete globalThis.sessionStorage;
    assert.equal(takeSessionStorage('prTree.savedNotice'), null);
});
```

- [x] **Step 2: Run them to see them fail**

Run: `node --test test/admin-model.test.mjs test/local-storage.test.mjs`
Expected: FAIL: both files fail to load (`does not provide an export named 'addImported'` or another of the new names, `'takeSessionStorage'`).

- [x] **Step 3: Implement**

- `admin-model.js` (its header gains: the footer's waiting reason, the import's ticks and message, the export's file name and message):
  - `footerText`: `unsavedSummary(saved, draft)`, plus ` · Save after the scan` when it is not `No unsaved change` and `waitingForScan`;
  - `addImported`: per kind, the draft's names plus the answer's, once each, sorted; `added` the answer's names the draft lacked, sorted;
  - `importedText`: `ticked` = the phrase of the added counts (the module's `phrase`) + ` ticked (Save to track them)`, or nothing; `merged` = `N mapping(s)` and `N SYNC result(s)` (the non-zero ones, joined by ` and `, from `mappings.merged` and `syncResults.added`) + ` merged`, or nothing; `Imported: ${[ticked, merged].filter(Boolean).join(', ')}.`, or `Imported: nothing new.` when both are empty; then, with unknown names, ` Not found here, so not imported: ${[...repositories, ...jiraProjects].join(', ')}.`;
  - `exportFileName`: `pr-tree-export-${YYYY}-${MM}-${DD}.json`, the local date, two digits;
  - `exportedText`: `Exported to ${fileName}.`, plus ` Unsaved changes are not in it: save first to include them.` when `unsaved`.
- `local-storage.js`: `takeSessionStorage(key)`: `getItem`, then `removeItem` when it held a value, in one `try`, `null` on any failure; its header names the confirmation entry.
- `app-shell.js`: `SAVED_NOTICE_STORAGE_KEY` after `DASHBOARD_VIEW_STORAGE_KEY`.

- [x] **Step 4: Run them to see them pass**

Run: `node --test test/admin-model.test.mjs test/local-storage.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test` — Expected: 591 tests (586 + 5), 589 pass, 2 skipped, 0 fail.

```bash
git add public/admin-model.js public/local-storage.js public/app-shell.js test/admin-model.test.mjs test/local-storage.test.mjs
git commit -m "feat: the admin page's footer reason, import ticks and message, export file name and message; a session entry read once (#164)"
```

---

### Task 5: The confirmation on the dashboard (`public/index.html`, `public/app.js`, `public/styles.css`)

**Files:**
- Modify: `public/index.html`, `public/app.js`, `public/styles.css`, `test/server.test.mjs`

**Interfaces:**
- Consumes: `takeSessionStorage` (local-storage.js), `SAVED_NOTICE_STORAGE_KEY` (app-shell.js), Task 4.

- [x] **Step 1: Write the failing test**

`test/server.test.mjs`, after the gear test (`the banner links to the admin page…`):

```js
test('the dashboard has the bar a Save\'s confirmation shows in: a status region above the tree, an icon hidden from screen readers, a named close button (#164)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    assert.match(html, /<main id="main" class="main-pane">\s*<div id="savedNotice" class="saved-notice" role="status" hidden>\s*<i class="fas fa-check-circle" aria-hidden="true"><\/i>\s*<span id="savedNoticeText"><\/span>\s*<button type="button" id="savedNoticeClose" class="icon-button" aria-label="Close the confirmation" title="Close the confirmation">\s*<i class="fas fa-times" aria-hidden="true"><\/i>\s*<\/button>\s*<\/div>\s*<div id="treeToolbar"/);
});
```

- [x] **Step 2: Run it to see it fail**

Run: `node --test test/server.test.mjs`
Expected: FAIL: the new test only.

- [x] **Step 3: Implement**

- `index.html`: the bar of the test, first in `<main>`.
- `app.js`: the import from `./local-storage.js` gains `takeSessionStorage`, the one from `./app-shell.js` `SAVED_NOTICE_STORAGE_KEY`. A comment over two functions: a Save in the admin page leaves its confirmation for the dashboard it returns to (§5.2); shown once, kept across loads, selections and filters until closed (Decision 13).
  - `showSavedNotice(text)`: nothing for `null` or `''`; else `#savedNotice`'s `hidden` removed, then `#savedNoticeText`'s `textContent` set (after the unhide, so the status region announces it).
  - `closeSavedNotice()`: whether the focus was in the bar; the bar hidden, its text emptied; when it was, the focus to `document.querySelector('#treeToolbar:not([hidden]) button, #pull-requests a[href], #pull-requests button')` when there is one, else the page keeps it.
  - `DOMContentLoaded`: `showSavedNotice(takeSessionStorage(SAVED_NOTICE_STORAGE_KEY))` and the close button's `click` → `closeSavedNotice`, both before `loadTracked()`.
- `styles.css`, after the `.tree-toolbar` rules (section 3):

  ```css
  /* A Save's confirmation, above the tree (#164): shown once, until closed */
  .saved-notice {
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 12px 24px 0;
      padding: 6px 6px 6px 12px;
      border: 1px solid var(--success-border);
      border-radius: 4px;
      background-color: var(--surface-color);
      color: var(--text-color);
      font-size: 13px;
  }

  .saved-notice[hidden] {
      display: none;
  }

  .saved-notice > i {
      color: var(--success-strong);
  }

  .saved-notice > span {
      flex: 1;
  }

  .saved-notice .icon-button {
      flex-shrink: 0;
      width: 24px;
      height: 24px;
      font-size: 14px;
  }

  .saved-notice .icon-button:hover {
      background-color: var(--surface-muted);
  }
  ```

- [x] **Step 4: Run it to see it pass**

Run: `node --test test/server.test.mjs test/styles.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test` — Expected: 592 tests (591 + 1), 590 pass, 2 skipped, 0 fail.

```bash
git add public/index.html public/app.js public/styles.css test/server.test.mjs
git commit -m "feat: the dashboard shows a Save's confirmation until it is closed (#164)"
```

---

### Task 6: The admin page: Save returns and waits, nothing changes the draft during a Save, Export and Import (`public/admin.html`, `public/admin.js`, `public/styles.css`)

**Files:**
- Modify: `public/admin.html`, `public/admin.js`, `public/styles.css`, `test/server.test.mjs`

**Interfaces:**
- Consumes: Task 3's routes, Task 4's `footerText`, `addImported`, `importedText`, `exportFileName`, `exportedText`, `SAVED_NOTICE_STORAGE_KEY`; `writeSessionStorage` (local-storage.js).

- [x] **Step 1: Write the failing test**

`test/server.test.mjs`, in `the admin page is served from public/…`, after the `scanProgressBar` assertion:

```js
    assert.match(html, /<button type="button" id="catalogueRefresh" class="link-button">[\s\S]*?<\/button> · <button type="button" id="exportButton" class="link-button"><i class="fas fa-file-export" aria-hidden="true"><\/i> Export<\/button> · <button type="button" id="importButton" class="link-button" disabled><i class="fas fa-file-import" aria-hidden="true"><\/i> Import<\/button><input type="file" id="importFile" accept="\.json,application\/json" aria-label="Import file" hidden>/);
```

- [x] **Step 2: Run it to see it fail**

Run: `node --test test/server.test.mjs`
Expected: FAIL: the admin page test only.

- [x] **Step 3: Implement**

- `admin.html`: in `.admin-catalogue`, after Refresh, the markup of the test (Import starts disabled, Decision 10).
- `admin.js` (its header: a Save returns to the dashboard view, leaving its confirmation; nothing changes the draft while a Save is in flight; Export and Import):
  - imports: `footerText, addImported, importedText, exportFileName, exportedText` from admin-model.js (`unsavedSummary` goes: `footerText` wraps it), `SAVED_NOTICE_STORAGE_KEY` from app-shell.js, `writeSessionStorage` from local-storage.js;
  - state: `let importing = false;` and `const scanning = () => scan !== null || inFlight.size > 0;` (a batch scan, or any scan request in flight: the tick's own included);
  - `showMessage(text, kind)`: the link parameter and its anchor go (Decision 12); `.admin-message-link` and its hover rule go from styles.css;
  - `render()`: the footer's text is `footerText(saved, draft, { waitingForScan: scanning() })`; `#discardButton` disabled when `!unsaved || saving`; `#saveButton` when `!unsaved || saving || importing || reading || scanning()`; `#importButton` when `saving || importing || scanning()`; `#catalogueRefresh` when `reading || saving`; `#exportButton` never. While `saving` (Decision 11): every checkbox of both lists disabled (`repositoryRowNode`, `jiraRowNode`), each row's Scan disabled (`scan !== null || inFlight.has(row.name) || saving`), each group's Scan (`scan !== null || saving`) and the 90-day Scan (`renderScanBar`: `scan !== null || saving`). `postScan`'s `finally` is followed by renders already (`runScan`, `scanOne`): Save and Import come back when the last scan lands;
  - `loadCatalogue`: after `reading = true` and the Refresh button disabled, `render()` (it returns at once before the first catalogue), so Save shows disabled while the read runs;
  - `save()`: returns at once when `saving || importing || reading || scanning()`; on 200: `saved` from the answer (as today), then `writeSessionStorage(SAVED_NOTICE_STORAGE_KEY, savedText(body, new Date()))`, `window.location.assign(byId('dashboardLink').href)` and `return` (inside the `try`: `saving` stays true, the page is leaving; `saved` set first, so `beforeunload` does not ask). The refusals as today; their end as today (`saving = false`, `render()`, the focus back to Save when lost). The success message, its link, the focus on the link and the follow-up `loadCatalogue()` go;
  - `exportState()` (`#exportButton` click): `apiFetch('/api/export')`; `null`: the stale message; not ok: `Could not export: HTTP ${status}`; else a `Blob` of `JSON.stringify(body, null, 2) + '\n'` (`application/json`), an `<a>` (`hidden`) with `download = exportFileName(new Date())` and the object URL as `href`, appended to the body, clicked, removed, the URL revoked; then `showMessage(exportedText(fileName, catalogue !== null && isUnsaved(saved, draft)), 'success')`. A thrown failure: logged with `console.error`, `Could not export: ${error.message}`;
  - `#importButton` click: `byId('importFile').click()`. `#importFile` `change`: the file taken, the input's `value` emptied (the same file can be picked again), then `importFile(file)` when there is one:
    - `file.size > 2 * 1024 * 1024`: `This file is over 2 MB.` (error), nothing sent;
    - `const text = await file.text()`; `JSON.parse(text)` throws: `This file is not a pr-tree export.` (error), nothing sent;
    - `importing = true; render();` then `apiFetch('/api/import', { method: 'POST', headers: jsonHeaders, body: text })` (the text as read, Decision 9); `null`: the stale message; 400: `This file is not a pr-tree export.`; 413: `This file is over 2 MB.`; 503: `pauseText(body.rateLimitedUntil, 'import again after that.', 'import again in a few minutes.')`; another failure: ``Could not import: ${body.error ?? `HTTP ${status}`}``; a thrown failure: logged, `Could not import: ${error.message}`; all as errors, the draft untouched;
    - 200: `await loadCatalogue()` (the merged mappings show; it keeps `inFlight` and `awaiting`, Decision 14), then `const { draft: next, added } = addImported(draft, answer.tracked)`; `changed` = `added` as Sets; `draft = next`; `showMessage(importedText(answer, added), 'success')`;
    - `finally`: `importing = false; render();` and, when the focus was lost (`focusLost()`), the focus to `#importButton`.
  - in `start()`, before the `beforeunload` listener (Decision 12, plan review finding 1), with a comment (a page the browser restores from its back/forward cache is as it was left: after a Save, `saving`, every control disabled, the footer of before the answer; such a page is read again, one left otherwise keeps its draft):

    ```js
    window.addEventListener('pageshow', event => {
        if (event.persisted && saving) window.location.reload();
    });
    ```
  - the comments the Save's follow-up read made true, rewritten (plan review finding 2): over `adoptCatalogue` (the comment is wrapped: its second line), ``// (Refresh, after a Save) the saved set,`` becomes ``// (Refresh, after an import) the saved set,``; in it, ``// A Save's message stays: this read follows it`` becomes ``// A read that succeeds hides an error; a success message (an export's, an import's) stays``; in `loadCatalogue`, ``(a Save's after a Refresh)`` becomes ``(an import's after a Refresh)``; over `discard`, ``// Back to the set saved (after a Save, the answer's, even when the read after`` and ``// it failed), without the names the catalogue lacks (Decision 16)`` become ``// Back to the set saved, without the names the catalogue lacks (Decision 16)``;
  - No `innerHTML`; every request through `apiFetch` (the server test checks both).
- `styles.css` (Decision 15): `.admin-catalogue` gains `flex-wrap: wrap` and loses `white-space: nowrap`; `.admin-catalogue .link-button` gets `white-space: nowrap`; the `.admin-message-link` rules go.

- [x] **Step 4: Run the tests**

Run: `npm test` — Expected: 592 tests (the admin test changed, none added), 590 pass, 2 skipped, 0 fail.

- [x] **Step 5: Check in the browser**

Fixture server (`PORT=3101 node index.mjs --fixtures` from the worktree, a fresh start per theme: the checks change its tracked set), headless Chrome over CDP (port 9333, `--user-data-dir` in the scratchpad), each stopped by its PID; both themes (`localStorage['prTree.theme']`, then a reload); downloads through `Browser.setDownloadBehavior` to a scratch folder; a request held by a `window.fetch` wrapper installed with `Runtime.evaluate` (delays the matching URL 2 s: `apiFetch` reads the global `fetch` at each call); files picked with `DOM.setFileInputFiles` on `#importFile` (it fires `change`); a `Page.javascriptDialogOpening` listener records and cancels any dialog. Clicks and ticks are trusted (`Input.dispatchMouseEvent`): a page without a user activation never asks before leaving, so a click through `Runtime.evaluate` would hide a `beforeunload` that fires; check 1 includes the control. Before each import or export whose message is read, hide `#adminMessage`, so the wait reads the new message.
1. From `/?repository=products.web.oslc&jira=WEBCMN`, the gear (the admin page's "← Dashboard" is that view), tick DOCS; the control: "← Dashboard" asks before leaving (`beforeunload`), Cancel keeps the page; Save: the tab lands on `/?repository=products.web.oslc&jira=WEBCMN` with the bar "Saved at HH:MM: 6 repositories and 4 Jira projects tracked. Open dashboard tabs follow at their next check.", no dialog; a filter change and a selection change keep the bar; × hides it and the focus goes to Collapse all; a reload shows no bar.
2. The admin page opened directly (a new tab, no gear): untick DOCS, Save: lands on `/` with the bar.
3. Ticking `products.secollab.docs` (mapping unknown) with its scan held: Save and Import disabled, the footer "Unsaved: 1 repository added · Save after the scan", Discard and Export enabled; Save and Import back when the scan lands. The 90-day scan ("Scan the 7 repositories updated in the last 90 days and never scanned · 7 requests") with its requests held: the same, Stop and Discard enabled, Discard works (the footer "No unsaved change"); Import back when the scan ends, Save disabled (nothing unsaved).
4. A Save with its PUT held: while it is in flight every list checkbox (14), Discard, every scan button (their count depends on the groups open and the scans done before), Refresh and Import are disabled, Save too, the search box and "Tracked only" not; then the redirect, no dialog.
5. With a tick unsaved (check 4's Save leaves nothing unsaved), a Refresh with its read held: Save disabled while it reads, enabled after.
6. Export: the file downloaded as `pr-tree-export-YYYY-MM-DD.json` is the `/api/export` body, pretty-printed (its `exportedAt` aside); the message "Exported to pr-tree-export-YYYY-MM-DD.json."; with a tick unsaved, the message adds "Unsaved changes are not in it: save first to include them.".
7. Import: after a Save untracking WEBCMN and `products.web.common`, import the file of check 6: WEBCMN and `products.web.common` ticked and highlighted, the message "Imported: 1 repository and 1 Jira project ticked (Save to track them).", the footer "Unsaved: 1 repository and 1 Jira project added"; Discard drops them; import again, Save: both tracked again; import the same file once more: "Imported: nothing new.".
8. A hand-made export with a mapping for `products.secollab.server` (never scanned: the 90-day scan of check 3 leaves it, updated 200 days ago; `["DOCS"]`, dated an hour ago) and a SYNC result: the row reads "DOCS · scanned 1 hour ago", the message "Imported: 1 mapping merged."; the SYNC result is dropped (fixture mode, no message part). (A repository check 3 scanned is dated "just now": an hour-ago date would be kept, not merged.)
9. Refused files: a `tracked.json`-shaped JSON file (sent; the server's 400, the one console line of the checks): "This file is not a pr-tree export."; a text file and a file over 2 MB: "This file is not a pr-tree export." and "This file is over 2 MB.", no request sent (a counting `fetch` wrapper); the draft unchanged each time.
10. Screenshots of the dashboard with the bar and of the admin page's toolbar at 1280, 640 and 400 px in each theme: the bar's border and icon in the success colour, the toolbar's catalogue part wrapping, no horizontal scroll at 400 px.
11. No console error, warning or CSP violation but the ones the checks provoke (the 400 of check 9).
12. The filter pass at the SECOLLAB selection (`?repository=products.secollab&repository=products.secollab.client&repository=products.secollab.packaging&repository=products.web.oslc&jira=PRDOSLC&jira=SECOLLAB&jira=WEBCMN`, 112 rows), three runs over a connection enabling no domain: medians within ±0.2 ms of the baseline's 0.60 to 0.70 (app.js changed).
13. Back after a Save (Decision 12): after check 2's Save, Back (`Page.navigateToHistoryEntry` to the previous entry) to the admin page: it is restored, then reloaded (a `pageshow` recorder added with `Page.addScriptToEvaluateOnNewDocument` appends each `event.persisted` to a sessionStorage entry, which outlives the reload: `[true, false]` after Back, where a page the cache did not keep reads `[false]` and a page left frozen `[true]`), its checkboxes, Refresh and Import enabled, the footer "No unsaved change". The control: an admin page left with a tick unsaved (the leave confirmed in the dialog), then Back: the tick still there, Save enabled, no dialog.

- [x] **Step 6: Commit**

```bash
git add public/admin.html public/admin.js public/styles.css test/server.test.mjs
git commit -m "feat: the admin page's Save returns to the dashboard and waits for the scans and reads; Export and Import (#164)"
```

---

### Task 7: The documents and the Status

**Files:**
- Modify: `README.md`, `PRD.md`, `CLAUDE.md`, this plan (`## Status`)

- [x] **Step 1: Write the documents**

The rehearsal's wording, each an exact replacement (the old text occurs once):
- README.md:
  - the admin page's Save bullet (line 26): ``Save writes `tracked.json` while the server runs; the open dashboard tabs follow at their next check,`` becomes ``Save writes `tracked.json` while the server runs and returns to the dashboard view the admin page was opened from, which shows the confirmation until it is closed; Save waits while a scan or a catalogue read runs. The open dashboard tabs follow at their next check,`` (the rest of the bullet kept);
  - a new bullet after it, before "With nothing tracked": ``Export downloads one JSON file holding the tracked repositories and Jira projects, each repository's Jira projects with its scan date, and the SYNC results of the last 90 days (never `config.js`, the logs or the catalogue). Import, on another server, merges it with what that server has: a mapping keeps the more recently scanned side, a scanned and an unscanned side are combined under the scan's date, a SYNC result the server has is kept; the file's repositories and Jira projects are ticked for a Save; what this server's Bitbucket and Jira do not list, and the SYNC results of another conflict rule or older than 90 days, are left out.``;
  - "Network access", the line on the two routes, reworded whole: "The three routes that change the server's state (Save, scan, import) take JSON only, from a page of the build the server serves (a tab left open across an upgrade gets the reload button and writes nothing), 100 kB at most for Save and the scan and 2 MB for the import, and names of the catalogue only; a page of another site cannot send them";
  - the fixture-mode bullet on the admin page: ``a Save holds in memory until the server stops (nothing reads or writes `tracked.json`);`` becomes ``a Save holds in memory until the server stops; an import merges the mappings in memory and drops the SYNC results (nothing reads or writes `tracked.json` or `sync-cache.json`);``.
- PRD.md:
  - after F1.8: `- F1.9: A Save returns to the dashboard view the admin page was opened from, which shows its confirmation until it is closed; Save waits for the scans and the catalogue reads, and nothing changes the draft while it is in flight.` and `- F1.10: Export the tracked set, the mappings and the SYNC results of the last 90 days to one JSON file, and import such a file on another server: the mappings and the SYNC results merged with the server's at once, the tracked names ticked for a Save, what the server does not know left out.`;
  - §7.5, after the `PUT /api/tracked` row: ``| `/api/export` | GET | None | The server's state for a migration: the tracked sets, the mappings and the SYNC results of the last 90 days (none in fixture mode), never `config.js` |`` and ``| `/api/import` | POST | None | Merges an export's mappings and SYNC results with the server's (`tracked.json`, `sync-cache.json`) and answers the tracked names the catalogue knows, for the admin page to tick; the counts merged, kept and dropped |``;
  - §7.5's paragraph on the write routes, before "A scan during a rate-limit pause": `` `POST /api/import` refuses in the same order, its body 2 MB at most (413), then 400 `Not a pr-tree export` for a body that is not an export's envelope; a name, a mapping or a SYNC result it does not know is dropped and counted, never refused.``;
  - NFR-SEC9: ``(`PUT /api/tracked`, `POST /api/scan`) take `Content-Type: application/json` only, 100 kB at most,`` becomes ``(`PUT /api/tracked`, `POST /api/scan`, `POST /api/import`) take `Content-Type: application/json` only, 100 kB at most (2 MB for the import),``;
  - §14.2's CSRF bullet: ``(`PUT /api/tracked`, `POST /api/scan`) also writes `tracked.json` (a Save, a scan's mappings):`` becomes ``(`PUT /api/tracked`, `POST /api/scan`, `POST /api/import`) also writes `tracked.json` (a Save, a scan's mappings, an import's mappings) or `sync-cache.json` (an import's SYNC results):``.
- CLAUDE.md:
  - "Where things are": after `catalogue.mjs`'s line, `migration.mjs          The export document and the reading of an import against the catalogue (pure)`; `tracked.mjs`'s `the mappings grown by the builds and dated by the scans` becomes `the mappings grown by the builds, dated by the scans and merged by an import`; `sync-cache.mjs`'s `keyed by rule version` becomes `keyed by rule version; the fresh ones exported, an import's merged`; `public/admin.js`'s `The admin page's state, drawing, scans and Save` becomes `The admin page's state, drawing, scans, Save (back to the dashboard), Export and Import`; `public/local-storage.js`'s `the dashboard view the admin page's ← Dashboard goes back to` becomes `the dashboard view the admin page's ← Dashboard goes back to, and the confirmation a Save leaves for it` (plan review finding 2);
  - pitfall 1: `by the mapping writes (builds, scans) only, never served.` becomes ``by the mapping writes (builds, scans, `POST /api/import`) only, never served; `sync-cache.json` by the SYNC loads and `POST /api/import`.``;
  - "Add or change an endpoint": ``takes `writeGuards` (index.mjs: JSON only, the page's build, 100 kB)`` becomes ``takes `writeGuards` (index.mjs: JSON only, the page's build, 100 kB; `importGuards` the same with 2 MB)``.

- [x] **Step 2: Update the Status and commit**

Tick the steps; write `## Status` (Done with commits and the figures against the baseline, Remains, Open minors, By design).

```bash
git add README.md PRD.md CLAUDE.md docs/superpowers/plans/2026-12-06-admin-save-export.md
git commit -m "docs: Save returns to the dashboard; export and import (#164)"
```

---

## Status

Plan written (2026-12-06, stage 3), reviewed (stage 4), built (stage 5, subagent-driven, unattended), simplified (stage 6), reviewed (stage 7, unattended), security-reviewed (stage 8, unattended). Every step ticked.

**Done**
- Built (stage 5, 2026-12-06), a fresh implementer and a task review per task (Sonnet; Opus for Task 6 and its review), each Step 2 failure seen as written:
  - Task 1: f3d9265, 0100f93 (review fix: the tracked.mjs header's "merged by an import"). `npm test` 578 (576 pass, 2 skipped, 0 fail).
  - Task 2: 3769b75. 583 (581, 2, 0).
  - Task 3: 9f5866a. 586 (584, 2, 0); `index.mjs` CRLF kept (531 and 531, no final newline).
  - Task 4: a84847c. 591 (589, 2, 0).
  - Task 5: fac9227. 592 (590, 2, 0).
  - Task 6: 69eea82, f87ddc2 (review fix, see the departures below). 592 (590, 2, 0).
  - Task 7: 8b5ae13 (Step 1), this commit (Step 2). 592 (590, 2, 0).
  - The diff against the plan (133b468, before this commit): 21 files, 993 insertions, 104 deletions.
- Task 6 Step 5 with a CDP driver of the build's own (fixture server on 3101, headless Chrome on 9333, a fresh start of each per theme, every process stopped by its PID): at 69eea82 112 of 112 assertions in each theme (checks 1 to 13); at f87ddc2 105 of 105 in each theme (checks 1 to 11 and 13, plus the disabled Import's look during the 90-day scan and check 9's flags reset). Console: only the 400 check 9 provokes. Dialogs: only check 1's and check 13's controls. Check 13: `[true, false]` after Back. The screenshots match §5.2 and §5.4 (the bar's success border and icon; the toolbar wrapping, no horizontal scroll at 400 px). The filter pass at the SECOLLAB selection (112 rows, three runs per theme, medians participants / sprint / fix version): light 0.80 / 0.60 / 0.60, 0.60 / 0.60 / 0.50, 0.70 / 0.60 / 0.60 ms; dark 0.60 / 0.60 / 0.50, 0.70 / 0.60 / 0.60, 0.70 / 0.50 / 0.50 ms: within 0.2 ms of the baseline's 0.60 to 0.70.
- Simplify pass (stage 6, 2026-12-06, unattended), quality only, no change of behaviour: `catalogueNames` shared by Save and the import (index.mjs), `validKeys` by `replaceMappings` and `mergeMappings` (tracked.mjs), `twoDigits` by `exportFileName` and `savedText` and the "No unsaved change" text a constant (admin-model.js, the build's deferred Minor of Task 4), `.saved-notice[hidden]` dropped (the global `[hidden]` rule), the guards' comment wrapped. `npm test` 592 (590 pass, 2 skipped, 0 fail); `index.mjs` CRLF kept (535 and 535, no final newline).
- PR review (stage 7, 2026-12-06, unattended, a fresh session): in a throwaway clone of 43b01bd, `npm test` 592 (590 pass, 2 skipped, 0 fail), coverage 100% of the lines of migration.mjs, sync-cache.mjs, admin-model.js and local-storage.js; the routes outside fixture mode run once (the Remains of stage 5) in a scratch clone with the template `config.js` and a preload answering Bitbucket and Jira from canned data (ports 3101 and 3102, stopped by their PIDs): the export carried the fresh results of the current rule only; an import kept the known fresh result, replaced the one past 90 days, added a new one with the file's date as ISO 8601 and without its unknown field, pruned the other rule's, left the tracked sets alone, wrote each file once and sent only the catalogue's two requests; the same file again and the export imported back changed and sent nothing; during a pause the import answered 503 and wrote nothing; a failed sync-cache write was logged, the answer 200, the results kept in memory. No Critical or Important finding; three Minors: the README's fixture bullet and NFR-SEC9 fixed (215c392, re-reviewed), an export past 2 MB an Open minor below. The build's deferred Minors triaged in the ledger (each fixed, kept as an Open minor or dropped with its reason). `npm test` 592 (590, 2, 0): no test added (the fixes are two sentences).
- Security review (stage 8, 2026-12-06, unattended, a fresh session, the security-review skill): on the PR's diff against 4e84a63 and what it touches (the two routes, their guards and the 2 MB body, the file's names and contents reaching `tracked.json`, `sync-cache.json` and the page, the export's contents, the sessionStorage confirmation, the redirect after a Save), read and probed in a throwaway clone of ca4c29b (the fixture server on 3101 and node runs of the PR's modules, stopped after). No finding. No fix, so no test added: `npm test` 592 (590 pass, 2 skipped, 0 fail).
- Departures from this plan (stage 5, unattended rulings):
  - Task 6's task review (Minor 1): a disabled `.link-button` showed nothing (Import is disabled from the page's load to the first catalogue and through every scan): `.link-button:disabled` now reads `--text-muted` with `cursor: not-allowed`, as `.button:disabled` does, and the hover background only when enabled. The rule also mutes the dashboard's disabled link-buttons (Clear filters, Collapse all, Expand all, the selection panel's Clear all).
  - Task 6's task review (Minor 2): `importFile` returns at once while a Save, an import or a scan runs, and sets `importing` right after the 2 MB check, before reading the file (Step 3 set it after the parse), so Save is disabled from the pick on whatever path the file came by.
  - Task 6 Step 5 ran after the task's commit (Step 6), by a dedicated checker, so its fault (none found) would have been a fix commit; Task 7 is two commits (Step 1 the documents, Step 2 this Status).
- The draft of 4f4a19d revised from the spec review's rulings (cf06f44, f59ff42): the merge's counts (`merged`, `kept`) and the one-dated union (Task 1); the shared 90-day test of the sync cache (Task 1); the file's dates normalized and clamped (Task 2); the answer's `mappings: { merged, kept, dropped }` (Task 3); `exportedText` and the "nothing new" text with unknown names (Task 4); "Close the confirmation" (Task 5); nothing changes the draft during a Save, Save waits for a read, Import waits for any scan, the export's unsaved note (Task 6); PRD §14.2, README's Network access line reworded whole and its fixture bullet (Task 7). Decisions numbered (1 to 16), none open.
- Rehearsed in a throwaway clone of f59ff42, each task from this plan's words, tests first: every Step 2 failure as written; `npm test` 578, 583, 586, 591, 592, 592, 592 tests (2 skipped, 0 fail), the counts planned; `index.mjs` CRLF kept (533 and 533 after Task 3, no final newline). Task 6 Step 5 on the clone's fixture server (port 3101, a fresh start per theme) and headless Chrome over CDP (port 9333), both stopped by their PIDs: 48 of 48 checks in each theme; the one console line, the 400 check 9 provokes; the screenshots match §5.2 and §5.4's sketches (the bar above the toolbar; Export and Import after Refresh, Import wrapping at 400 px). The filter pass at the SECOLLAB selection (112 rows, three runs, medians participants / sprint / fix version): 0.80 / 0.60 / 0.60, 0.70 / 0.70 / 0.60, 0.70 / 0.60 / 0.60 ms, within 0.2 ms of the baseline. The rehearsal's diff: 21 files, 959 insertions, 92 deletions.
- What the rehearsal changed in this plan: no `package.json` change (`*.mjs` already covers `migration.mjs`); the CRLF check (`grep -c` equals `wc -l`); the `replaceOne` and `growOne` helpers named (Task 1); `unsavedSummary` dropped from admin.js's imports (Task 6); Decision 15's widths; Step 5's method (trusted clicks, the `beforeunload` control, a fresh server per theme, the message hidden before each wait), check 8 on `products.secollab.server` (an hour-ago date for a repository check 3 scanned would be kept, not merged), the counts seen in checks 3 and 4; Task 7's exact wording.
- Plan review (stage 4, 2026-12-06): every task carried out again from this plan's words in a fresh throwaway clone of 66a7709: every Step 2 failure as written, `npm test` 578, 583, 586, 591, 592, 592, 592 (2 skipped, 0 fail), `index.mjs` CRLF kept, Task 7's old texts each found once; the diff 21 files, 936 insertions, 90 deletions. Task 6 Step 5 with a CDP driver of the review's own: 61 of 62 checks in each theme, the failure its finding 1. The filter pass medians 0.60 / 0.50 / 0.50, 0.40 / 0.40 / 0.40, 0.40 / 0.40 / 0.40 ms. Four findings, ruled by the owner "ok with your recommendations": 1 (Important) Back after a Save restored the admin page frozen from the back/forward cache: Decision 12 changed, the `pageshow` reload in Task 6 Step 3, check 13; 2 (Minor) the admin.js comments and CLAUDE.md lines made stale, named in Task 6 Step 3 and Task 7; 3 (Minor) check 5 with a tick unsaved, check 4 without a count; 4 (Minor) the dangling separator at 400 px, an Open minor. Rehearsed after the rulings: 592 tests; 62 of 62 checks in each theme, check 13 and its control included. The scoped re-review's two findings applied (unattended, as recommended): the wrapped comment's old text quoted as it occurs, check 13's recorder kept in sessionStorage (`[true, false]` seen after Back).

**Remains**
- The owner's merge (stage 9). Merged 2026-12-06 (e1303a3); released in 4.0.0 (2026-12-26).
- The routes outside fixture mode stay run by no test (a test would write `config.js` into the project, #157's Decision 23); the PR review ran them once by hand (Done).
- Not checked by anyone: Export and Import in Firefox and Safari (the export revokes its object URL right after the click; Chrome downloads it); a screen reader on the dashboard's confirmation bar.

**Open minors (not planned)**
- At 400 px the admin toolbar's catalogue part wraps after "Export ·": the separator stays at the end of the first line, Import on the second (plan review finding 4, ruled 2026-12-06: recorded, not fixed; a fix wraps each "· button" pair in a `nowrap` span and changes Task 6's test).
- After an import's 200, a catalogue read that fails is hidden by the import's success message (Decision 14): the rows keep their old mappings until the next Refresh (Task 6 review, Minor 3).
- A Save whose navigation the user stops before the dashboard loads leaves the admin page with `saving` true, every control disabled, until a reload (Decision 12; Task 6 review, Minor 4).
- An export past 2 MB (about 13,000 SYNC results, pretty-printed) is refused by the import ("This file is over 2 MB.") and nothing says so when it is exported; the main checkout held 116 results (PR review, finding 3: a warning would be a message the owner has not seen).

**By design**
- The import never changes the tracked sets: its names are ticked in the draft, the user's Save applies them (§2, 6).
- Fixture mode exports no SYNC result and drops an import's (§5.5).
