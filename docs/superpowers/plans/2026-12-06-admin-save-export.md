# Admin Save Returns to the Dashboard; Export and Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A successful Save on the admin page returns to the dashboard, which shows the confirmation until it is closed; Save waits for the scans; the admin page exports the server's state (tracked sets, mappings, SYNC results) to one JSON file and imports such a file, merging it with what the server has and dropping what it does not know.

**Architecture:** Two routes in index.mjs: `GET /api/export` (built by a pure `buildExport`) and `POST /api/import` (the write guards with a 2 MB body, a pure envelope check and `readImport` against the catalogue's names, then `tracked.mergeMappings` and `syncCache.mergeEntries`). The tracked sets are never changed by an import: the page adds the known names to its draft and the user's Save applies them. The confirmation crosses from the admin page to the dashboard through the tab's sessionStorage.

**Tech Stack:** Node.js 20.11+ ES modules, Express 5, `node:test`; vanilla ES modules in `public/`, no build step.

**Spec:** `docs/superpowers/specs/2026-12-06-admin-save-export-design.md` (approved by the owner 2026-12-06). Read it whole before any task; § numbers below are the spec's.

**Baseline** (master 4e84a63, 2026-12-06): `npm test` 574 tests, 572 pass, 2 skipped (shells not installed), 0 fail.

## Global Constraints

- `index.mjs` and `cache.mjs` are CRLF (pitfall 17); `index.mjs` has no newline after its last line. After each edit: `grep -c $'\r$' index.mjs` equals `wc -l < index.mjs`, and `git diff --stat index.mjs` counts only the lines meant. No other CRLF file is touched.
- A name from the import file reaches `tracked.json`, `sync-cache.json` or an Atlassian URL only after an exact match against the catalogue through a `Set` (#105: `constructor`, `__proto__`, `toString` are names like any other); objects built from such names use `Map`s or `Object.fromEntries`, never assignment.
- The import route's refusals, in this order, each JSON, nothing written: the request guard's 403 (unchanged, first), 415 `{ error: 'JSON only' }`, 409 `{ error: 'Page build' }`, 400 `{ error: 'Body is not JSON' }`, 413 `{ error: 'Body over 2 MB' }`, 400 `{ error: 'Not a pr-tree export' }`; then the catalogue as the Save reads it (503 during a pause, 500 otherwise). The other write routes keep 100 kB and `Body over 100 kB`.
- The export holds `format`, `version`, `exportedAt`, `tracked` (`repositories`, `jiraProjects`, `mappings`) and `syncResults` (`conflictRuleVersion`, `entries`) only: never `config.js`, a log, the catalogue or a cache entry.
- Fixture mode exports `syncResults.entries` `{}`, counts an import's SYNC results `dropped` and writes no file (§5.5).
- Names and file text reach the page as text: DOM nodes and `textContent`, never `innerHTML` (pitfall 2); no inline script, style or handler (pitfall 14); colours as tokens in both themes (pitfall 15); each icon `aria-hidden`, each icon-only control an `aria-label` (pitfall 16); every `/api` request through `apiFetch` (pitfall 9).
- No version, no changelog entry (the owner's call at release).
- Commits `type: description`, ending with the `Co-Authored-By:` line the session's attribution reminder gives; files added by name; in a worktree one git command per Bash call. `npm test` passes before every commit.

## Review Focus

- An import file naming `constructor`, `__proto__`, `toString` or `../products.oslc` as a tracked name, a mapping's repository, a mapping's Jira key or a SYNC result's repository: dropped as unknown, written nowhere. Tests in Task 2 (`readImport`) and Task 3 (the route).
- An import of a file exported under another conflict rule version, or holding SYNC results older than 90 days: those results dropped and counted, the rest imported. Task 2.
- The same file imported twice, or into the server it came from: nothing changes, the SYNC results all `kept`, the page says "Imported: nothing new." when no name is new to its draft. Tasks 3 and 4.
- A JSON file that is not an export (a `tracked.json`, a `sync-cache.json`, a list): 400 `Not a pr-tree export`, the page says "This file is not a pr-tree export.", nothing written. Tasks 2 and 3.
- An import merging mappings while a build's growth or a scan is being written: the store's one write queue ends cleanly, both reach the file. Task 1.

---

### Task 1: The merges of the store and of the sync cache (`tracked.mjs`, `sync-cache.mjs`)

**Files:**
- Modify: `tracked.mjs`, `sync-cache.mjs`, `test/tracked.test.mjs`, `test/sync-cache.test.mjs`

**Interfaces:**
- Produces:
  - the tracked store gains `mergeMappings(found: Map<string, { jiraProjects: string[], updatedAt?: string }>): Promise<boolean>` (memory before any await, on the one write queue, never rejects, resolves whether it wrote);
  - the sync cache gains `entriesForExport(): Object<string, object>` (the current rule version's entries, keys without the version prefix, each with its `computedAt`, sorted by key) and `mergeEntries(entries: Map<string, object>): { added: number, kept: number }` (keys without the prefix; memory only: the caller calls `save()`).

- [ ] **Step 1: Write the failing tests**

`test/tracked.test.mjs`, at the end:

```js
test('an import merges the mappings: taken when absent, the later scan wins, a scan beats a growth, two growths combine; memory first; the tracked sets untouched', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {
        'repo-a': { jiraProjects: ['A1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-b': { jiraProjects: ['B1'], updatedAt: '2026-12-03T00:00:00.000Z' },
        'repo-c': { jiraProjects: ['C1'] },
        'repo-d': { jiraProjects: ['D1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-e': { jiraProjects: ['E1'] }
    } });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    const written = store.mergeMappings(new Map([
        ['repo-a', { jiraProjects: ['A2'], updatedAt: '2026-12-02T00:00:00.000Z' }],
        ['repo-b', { jiraProjects: ['B2'], updatedAt: '2026-12-02T00:00:00.000Z' }],
        ['repo-c', { jiraProjects: ['C2'], updatedAt: '2026-11-01T00:00:00.000Z' }],
        ['repo-d', { jiraProjects: ['D2'] }],
        ['repo-e', { jiraProjects: ['E2'] }],
        ['repo-f', { jiraProjects: ['F1'], updatedAt: '2026-12-04T00:00:00.000Z' }],
        ['repo-g', { jiraProjects: ['lower', 'G1'] }],
        ['bad name', { jiraProjects: ['X'] }]
    ]));
    const expected = {
        'repo-a': { jiraProjects: ['A2'], updatedAt: '2026-12-02T00:00:00.000Z' },
        'repo-b': { jiraProjects: ['B1'], updatedAt: '2026-12-03T00:00:00.000Z' },
        'repo-c': { jiraProjects: ['C2'], updatedAt: '2026-11-01T00:00:00.000Z' },
        'repo-d': { jiraProjects: ['D1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-e': { jiraProjects: ['E1', 'E2'] },
        'repo-f': { jiraProjects: ['F1'], updatedAt: '2026-12-04T00:00:00.000Z' },
        'repo-g': { jiraProjects: ['G1'] }
    };
    assert.deepEqual(Object.fromEntries(store.allMappings()), expected, 'memory before any await');
    assert.equal(await written, true);
    const file = readJson(filePath);
    assert.deepEqual(file.mappings, expected);
    assert.deepEqual([file.repositories, file.jiraProjects, store.revision], [['repo-a'], ['PROJ'], 0]);
    assert.equal(await store.mergeMappings(new Map([['repo-b', { jiraProjects: ['B2'], updatedAt: '2026-12-02T00:00:00.000Z' }]])), false, 'nothing changed, nothing written');
});

test('an import\'s merge during a mapping write in flight ends cleanly, and both reach the file', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['K', 'L'], mappings: {} });
    const holding = holdingFirstRename();
    const { lines, log } = logs();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log, fileSystem: holding.fileSystem });
    const grown = store.addMappings(new Map([['repo-b', ['K']]]));
    await holding.renameReached;
    const merged = store.mergeMappings(new Map([['repo-a', { jiraProjects: ['L'], updatedAt: '2026-12-05T14:00:00.000Z' }]]));
    holding.release();
    assert.deepEqual(await Promise.all([grown, merged]), [true, true]);
    assert.deepEqual(lines.error, []);
    assert.deepEqual(readJson(filePath).mappings, { 'repo-a': { jiraProjects: ['L'], updatedAt: '2026-12-05T14:00:00.000Z' }, 'repo-b': { jiraProjects: ['K'] } });
});
```

`test/sync-cache.test.mjs`, at the end:

```js
test('the entries of the current rule version for an export: keys without the version, each with its date, sorted (an export)', async () => {
    const file = tempFile();
    writeFileSync(file, JSON.stringify({ version: syncCacheVersion, entries: {
        '1:repo/0000000..1111111': { conflicts: true, computedAt: '2026-12-01T00:00:00.000Z' },
        '2:repo/bbbbbbb..ccccccc': { conflicts: false, computedAt: '2026-12-02T00:00:00.000Z' },
        '2:repo/aaaaaaa..ccccccc': { error: true, reason: 'too many files to check (300)', computedAt: '2026-12-03T00:00:00.000Z' }
    } }));
    assert.deepEqual(open(file).entriesForExport(), {
        'repo/aaaaaaa..ccccccc': { error: true, reason: 'too many files to check (300)', computedAt: '2026-12-03T00:00:00.000Z' },
        'repo/bbbbbbb..ccccccc': { conflicts: false, computedAt: '2026-12-02T00:00:00.000Z' }
    });
});

test('merged entries: a known key keeps its entry, a new one is added with its own date; the file is written only when one was added (an import)', async () => {
    const file = tempFile();
    const now = () => Date.parse('2026-12-06T00:00:00.000Z');
    const cache = open(file, { now });
    cache.set('repo/aaaaaaa..bbbbbbb', { conflicts: true, files: ['a.js'] });
    const counts = cache.mergeEntries(new Map([
        ['repo/aaaaaaa..bbbbbbb', { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' }],
        ['repo/ccccccc..ddddddd', { error: true, reason: 'too many files to check (300)', computedAt: '2026-12-02T00:00:00.000Z' }]
    ]));
    assert.deepEqual(counts, { added: 1, kept: 1 });
    assert.deepEqual(cache.get('repo/aaaaaaa..bbbbbbb'), { conflicts: true, files: ['a.js'] });
    assert.deepEqual(cache.get('repo/ccccccc..ddddddd'), { error: true, reason: 'too many files to check (300)' });
    assert.equal(await cache.save(), true);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries['2:repo/ccccccc..ddddddd'].computedAt, '2026-12-02T00:00:00.000Z');
    const reopened = open(file, { now });
    assert.deepEqual(reopened.mergeEntries(new Map([['repo/ccccccc..ddddddd', { conflicts: false, computedAt: '2026-12-05T00:00:00.000Z' }]])), { added: 0, kept: 1 });
    assert.equal(await reopened.save(), false, 'nothing added, nothing written');
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/tracked.test.mjs test/sync-cache.test.mjs`
Expected: FAIL: the four new tests (`store.mergeMappings is not a function`, `entriesForExport is not a function`, `mergeEntries is not a function`); every other test passes.

- [ ] **Step 3: Implement**

- `tracked.mjs`, in `createStore`, `mergeMappings(found)`, with a JSDoc saying the rule. For each `[name, mapping]` whose name passes `isRepositoryName`: `keys` = its `jiraProjects` filtered by `isJiraProjectKey`, sorted, once each; `date` = its `updatedAt` when it is a string; then, with `here = memory.get(name)` and `hereDate = dates.get(name)`:
  - no `here`: taken: `memory.set(name, new Set(keys))`, `dates.set(name, date)` when dated, and the entry goes to `replacements` as `{ jiraProjects: keys, ...(date ? { updatedAt: date } : {}) }` (writeDocument's replacement step must then not write `updatedAt: undefined`: spread it only when present);
  - both dated: replaced as `replaceMappings` does for one repository when `Date.parse(date) > Date.parse(hereDate)`, else kept;
  - `date` only: replaced (with `pending.delete(name)`);
  - `hereDate` only: kept;
  - neither: the keys `here` lacks are added as `addMappings` adds them (memory and `pending`).
  All before any await. Nothing changed: resolves `false` without writing; otherwise `write(null, { strict: false })`. The header's sentence on the mappings gains "merged by an import".
- `sync-cache.mjs`, in the returned object:
  - `entriesForExport()`: the entries whose key starts with `prefix`, keys without it, values as stored (with `computedAt`), sorted by key, as an object built with `Object.fromEntries`;
  - `mergeEntries(entries)`: for each `[key, entry]`, `prefix + key` present: counted `kept`; else `entries.set(prefix + key, entry)` (its own `computedAt`, not `set()`'s), counted `added`; `dirty = true` only when `added > 0`. The header gains a sentence: an import merges entries, keeping the ones known.

- [ ] **Step 4: Run them to see them pass**

Run: `node --test test/tracked.test.mjs test/sync-cache.test.mjs`
Expected: PASS, every test.

- [ ] **Step 5: Run the suite and commit**

Run: `npm test` — Expected: 578 tests (574 + 4), 2 skipped, 0 fail.

```bash
git add tracked.mjs sync-cache.mjs test/tracked.test.mjs test/sync-cache.test.mjs
git commit -m "feat: the tracked store merges imported mappings, the sync cache exports and merges its results"
```

---

### Task 2: The export document and the import's reading (`migration.mjs`)

**Files:**
- Create: `migration.mjs`, `test/migration.test.mjs`
- Modify: `package.json` (the `test:coverage` include patterns gain `migration.mjs`)

**Interfaces:**
- Produces (`migration.mjs`, pure: no file, no fetch, no config):
  - `buildExport({ tracked: { repositories: string[], jiraProjects: string[], mappings: Map<string, { jiraProjects: string[], updatedAt?: string }> }, syncResults: Object<string, object>, ruleVersion: number, now: Date }): object` — the document of §5.3;
  - `isExportEnvelope(body: unknown): boolean`;
  - `readImport(body: object, { repositories: Set<string>, jiraProjects: Set<string>, ruleVersion: number, now: number, maxAgeDays?: number = 90 }): { tracked: { repositories: string[], jiraProjects: string[] }, unknown: { repositories: string[], jiraProjects: string[] }, mappings: Map<string, { jiraProjects: string[], updatedAt?: string }>, mappingsDropped: number, syncEntries: Map<string, object>, syncDropped: number }` (`body` already passed `isExportEnvelope`).

- [ ] **Step 1: Write the failing tests**

Create `test/migration.test.mjs` (header comment: the export of the server's state and the reading of an import against the catalogue's names; nothing unknown kept):

```js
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
        envelope({ format: 'other' }), envelope({ version: 2 }), envelope({ tracked: [] }),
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
    assert.deepEqual([readImport(envelope(), known).syncEntries.size, readImport(envelope(), known).syncDropped, readImport(envelope(), known).mappings.size], [0, 0, 0], 'the optional parts absent');
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/migration.test.mjs`
Expected: FAIL: the file fails to load (`Cannot find module '../migration.mjs'`).

- [ ] **Step 3: Implement `migration.mjs`**

Header comment: the export of the server's state (what is tracked, the mappings, the SYNC results) for a migration, and the reading of an import against the catalogue's names (§5.3, §5.4); pure, nothing written; `config.js` never in it.
- `buildExport`: `{ format: 'pr-tree-export', version: 1, exportedAt: now.toISOString(), tracked: { repositories, jiraProjects, mappings: Object.fromEntries(mappings) }, syncResults: { conflictRuleVersion: ruleVersion, entries: syncResults } }`.
- `isExportEnvelope`: a non-list object with `format === 'pr-tree-export'`, `version === 1`, `tracked` a non-list object whose `repositories` and `jiraProjects` are lists or absent and whose `mappings` is a non-list object or absent, and `syncResults` absent or a non-list object with an integer `conflictRuleVersion` and a non-list object `entries`.
- `readImport`:
  - tracked names: the strings of each list, once each; in the catalogue's `Set` → `tracked`, else → `unknown`; non-strings left out; each list sorted (`<`, no locale);
  - mappings (`Object.entries`, a `Map` built from them): kept when the name is in the repository `Set`, the value a non-list object whose `jiraProjects` is a list; its keys the strings in the Jira `Set`, sorted, once each; `updatedAt` kept when it is a string `Date.parse` reads, else left out; any other entry counted in `mappingsDropped`; the kept mappings in the file's order;
  - SYNC results: `conflictRuleVersion !== ruleVersion`: every entry dropped; else an entry is kept when its key matches `^([A-Za-z0-9._-]+)\/([0-9a-f]{7,40})\.\.([0-9a-f]{7,40})$` with the first group in the repository `Set`, its value a non-list object of one of the two shapes (`conflicts` a boolean, `files` absent or a list of strings, `reason` absent or a string; or `error === true` and `reason` a string, no `conflicts`), and `computedAt` a string with `Date.parse(computedAt) >= now - maxAgeDays * 86400000`; the kept value holds only `conflicts`, `files`, `reason` (when present) or `error`, `reason`, then `computedAt`; the others counted in `syncDropped`.
- `package.json`: `--test-coverage-include=migration.mjs` beside the other root modules.

- [ ] **Step 4: Run them to see them pass**

Run: `node --test test/migration.test.mjs`
Expected: PASS, 4 tests.

- [ ] **Step 5: Run the suite and commit**

Run: `npm test` — Expected: 582 tests (578 + 4), 2 skipped, 0 fail.

```bash
git add migration.mjs test/migration.test.mjs package.json
git commit -m "feat: the export of the server's state and the reading of an import against the catalogue"
```

---

### Task 3: The export and import routes (`index.mjs`)

**Files:**
- Modify: `index.mjs` (CRLF), `test/server.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`tracked.mergeMappings`, `syncCache.entriesForExport`, `syncCache.mergeEntries`), Task 2 (`buildExport`, `isExportEnvelope`, `readImport`), `conflictRuleVersion` (conflicts.mjs).
- Produces:
  - `GET /api/export` → the document of `buildExport`;
  - `POST /api/import` → `{ tracked: { repositories, jiraProjects }, mappings: { merged, dropped }, syncResults: { added, kept, dropped }, unknown: { repositories, jiraProjects } }`; the refusals of Global Constraints.

- [ ] **Step 1: Write the failing tests**

`test/server.test.mjs`: the imports gain `import { conflictRuleVersion } from '../conflicts.mjs';`; `'export'` joins the route list of `every /api answer names the build…`. Three tests just before `fixture mode neither reads nor writes tracked.json` (that test then also pins that the import wrote no tracked.json):

```js
test('the export holds the tracked set, the mappings and no SYNC result in fixture mode, and no credential', async () => {
    const response = await fetch(`${baseUrl}/api/export`);
    assert.equal(response.status, 200);
    const text = await response.text();
    const body = JSON.parse(text);
    const tracked = await (await fetch(`${baseUrl}/api/tracked`)).json();
    assert.deepEqual(Object.keys(body).sort(), ['exportedAt', 'format', 'syncResults', 'tracked', 'version']);
    assert.deepEqual([body.format, body.version], ['pr-tree-export', 1]);
    assert.deepEqual([body.tracked.repositories, body.tracked.jiraProjects], [tracked.repositories.map(repository => repository.name), tracked.jiraProjects]);
    assert.deepEqual(body.tracked.mappings['products.web.oslc'], { jiraProjects: ['PRDOSLC', 'WEBCMN'] });
    assert.deepEqual(body.syncResults, { conflictRuleVersion, entries: {} });
    assert.doesNotMatch(text, /password|apiKey|username|bbAuth|jiraAuth/);
});

test('an import merges what the catalogue knows and drops the rest; it never changes the tracked set, and an export imported back changes nothing', async () => {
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
        mappings: { merged: 1, dropped: 1 },
        syncResults: { added: 0, kept: 0, dropped: 1 },
        unknown: { repositories: ['constructor', 'products.gone'], jiraProjects: ['GONE', '__proto__'] }
    });
    const catalogue = await (await fetch(`${baseUrl}/api/catalogue`)).json();
    assert.deepEqual(catalogue.repositories.find(repository => repository.name === 'products.secollab.server').mapping, { jiraProjects: ['DOCS'], updatedAt: '2026-12-01T00:00:00.000Z' }, 'never scanned by an earlier test: taken');
    assert.deepEqual(await (await fetch(`${baseUrl}/api/tracked`)).json(), before, 'the tracked set unchanged: the page ticks, the user saves');
    assert.equal(existsSync(syncCacheFile) ? readFileSync(syncCacheFile, 'utf8') : null, syncCacheBefore, 'fixture mode writes no sync-cache.json');
    const exported = await (await fetch(`${baseUrl}/api/export`)).json();
    const again = await (await writeJson('POST', 'import', exported)).json();
    assert.deepEqual(again.unknown, { repositories: [], jiraProjects: [] });
    assert.deepEqual(again.tracked, { repositories: before.repositories.map(repository => repository.name), jiraProjects: before.jiraProjects });
    assert.deepEqual((await (await fetch(`${baseUrl}/api/export`)).json()).tracked, exported.tracked, 'imported back: nothing changed');
});

test('the import takes JSON only, from a page of the build served, 2 MB at most, an export only; each refusal is JSON and writes nothing', async () => {
    const before = await (await fetch(`${baseUrl}/api/export`)).json();
    const json = { 'Content-Type': 'application/json' };
    const file = JSON.stringify({ format: 'pr-tree-export', version: 1, tracked: { mappings: { 'products.oslc': { jiraProjects: ['DOCS'], updatedAt: '2030-01-01T00:00:00.000Z' } } } });
    for (const type of [undefined, 'text/plain', 'multipart/form-data; boundary=x']) {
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

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/server.test.mjs`
Expected: FAIL: the build list (`/api/export` 404 still names the build: passes), the three new tests (404).

- [ ] **Step 3: Implement (index.mjs, CRLF)**

- Imports: `buildExport, isExportEnvelope, readImport` from `./migration.mjs`.
- The body parser becomes a factory beside the other guards: `jsonBodyWithin(limit, overText)` returns the middleware `jsonBody` is today (`express.json({ limit })`, 413 → `overText`, 415 → `JSON only`, else `Body is not JSON`); `writeGuards = [requireJson, samePageBuild, jsonBodyWithin('100kb', 'Body over 100 kB')]`; `importGuards = [requireJson, samePageBuild, jsonBodyWithin('2mb', 'Body over 2 MB')]`, with a comment: the import alone takes 2 MB (a full export passes 100 kB).
- `GET /api/export`: `res.json(buildExport({ tracked: { repositories: [...tracked.repositories].sort(), jiraProjects: [...tracked.jiraProjects].sort(), mappings: tracked.allMappings() }, syncResults: fixtureSource ? {} : syncCache.entriesForExport(), ruleVersion: conflictRuleVersion, now: new Date() }))`; a comment: the server's state for a migration, never config.js (§5.3).
- `POST /api/import`, `importGuards`: not `isExportEnvelope(req.body)` → 400 `{ error: 'Not a pr-tree export' }`. In a `try`: `const listed = await readCachedCatalogue();` `const read = readImport(req.body, { repositories: new Set(listed.repositories.map(r => r.name)), jiraProjects: new Set(listed.jiraProjects.map(p => p.key)), ruleVersion: conflictRuleVersion, now: Date.now() });` `tracked.mergeMappings(read.mappings)` (not awaited: it logs its own failure); the SYNC results: in fixture mode `{ added: 0, kept: 0 }` and every result dropped, else `syncCache.mergeEntries(read.syncEntries)`, then, when `added > 0`, `syncCache.save().catch(error => log(`Error writing sync-cache.json: ${error.message}`, errorLogStream))`; one access line `Import: ${read.tracked.repositories.length} repositories and ${read.tracked.jiraProjects.length} Jira projects known, ${read.mappings.size} mappings merged, ${added} SYNC results added`; answers `{ tracked: read.tracked, mappings: { merged: read.mappings.size, dropped: read.mappingsDropped }, syncResults: { added, kept, dropped: read.syncDropped + (fixtureSource ? read.syncEntries.size : 0) }, unknown: read.unknown }`. The `catch`: `answerFailure(res, `Error importing: ${error.message}`, error, { error: 'Internal Server Error' })`.
- `grep -c $'\r$' index.mjs` equals `wc -l < index.mjs`; no final newline, as before.

- [ ] **Step 4: Run them to see them pass**

Run: `node --test test/server.test.mjs test/request-guard.test.mjs`
Expected: PASS, every test.

- [ ] **Step 5: Run the suite and commit**

Run: `npm test` — Expected: 585 tests (582 + 3), 2 skipped, 0 fail.

```bash
git add index.mjs test/server.test.mjs
git commit -m "feat: the export and import routes: the server's state for a migration, merged with what the catalogue knows"
```

---

### Task 4: The admin page's pure parts (`public/admin-model.js`, `public/local-storage.js`, `public/app-shell.js`)

**Files:**
- Modify: `public/admin-model.js`, `public/local-storage.js`, `public/app-shell.js`, `test/admin-model.test.mjs`, `test/local-storage.test.mjs`

**Interfaces:**
- Produces:
  - `admin-model.js`: `footerText(saved, draft, { waitingForScan: boolean }): string`; `addImported(draft, tracked): { draft: { repositories, jiraProjects }, added: { repositories, jiraProjects } }`; `importedText(answer, added): string`; `exportFileName(date: Date): string`;
  - `local-storage.js`: `takeSessionStorage(key): string | null` (reads then removes; never throws);
  - `app-shell.js`: `export const SAVED_NOTICE_STORAGE_KEY = 'prTree.savedNotice';` (comment: the confirmation a Save leaves for the dashboard it returns to, shown once).

- [ ] **Step 1: Write the failing tests**

`test/admin-model.test.mjs`: the import gains `footerText, addImported, importedText, exportFileName`; at the end:

```js
test('footerText: the unsaved summary, and why Save waits while a scan runs', () => {
    const saved = { repositories: ['a'], jiraProjects: ['X'] };
    const draft = { repositories: ['a', 'b'], jiraProjects: ['X'] };
    assert.equal(footerText(saved, draft, { waitingForScan: false }), 'Unsaved: 1 repository added');
    assert.equal(footerText(saved, draft, { waitingForScan: true }), 'Unsaved: 1 repository added · Save after the scan');
    assert.equal(footerText(saved, saved, { waitingForScan: true }), 'No unsaved change');
});

test('addImported: the known names join the draft, the user\'s ticks kept, an unticked name ticked again; added lists the new ones', () => {
    const draft = { repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'] };
    assert.deepEqual(addImported(draft, { repositories: ['products.web.oslc', 'products.oslc'], jiraProjects: ['WEBCMN'] }), {
        draft: { repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'] },
        added: { repositories: ['products.web.oslc'], jiraProjects: ['WEBCMN'] }
    });
    assert.deepEqual(addImported(draft, draft).added, { repositories: [], jiraProjects: [] });
});

test('importedText: what was ticked, what was merged, what was not found, the empty parts left out', () => {
    const answer = (mappings, sync, unknown = { repositories: [], jiraProjects: [] }) => ({ mappings: { merged: mappings, dropped: 0 }, syncResults: { added: sync, kept: 0, dropped: 0 }, unknown });
    assert.equal(importedText(answer(6, 110, { repositories: ['products.old'], jiraProjects: [] }), { repositories: ['a', 'b'], jiraProjects: ['X'] }),
        'Imported: 2 repositories and 1 Jira project ticked (Save to track them), 6 mappings and 110 SYNC results merged. Not found here, so not imported: products.old.');
    assert.equal(importedText(answer(1, 0), { repositories: [], jiraProjects: [] }), 'Imported: 1 mapping merged.');
    assert.equal(importedText(answer(0, 1, { repositories: ['a.b'], jiraProjects: ['GONE'] }), { repositories: [], jiraProjects: [] }), 'Imported: 1 SYNC result merged. Not found here, so not imported: a.b, GONE.');
    assert.equal(importedText(answer(0, 0), { repositories: [], jiraProjects: [] }), 'Imported: nothing new.');
});

test('exportFileName: the local date', () => {
    assert.equal(exportFileName(new Date(2026, 11, 6, 23, 59)), 'pr-tree-export-2026-12-06.json');
    assert.equal(exportFileName(new Date(2027, 0, 2, 0, 1)), 'pr-tree-export-2027-01-02.json');
});
```

`test/local-storage.test.mjs`: the import gains `takeSessionStorage`; at the end:

```js
test('takeSessionStorage reads an entry once: the value, then null; null and no throw when storage is blocked', t => {
    const previous = globalThis.sessionStorage;
    t.after(() => { globalThis.sessionStorage = previous; });
    const map = new Map([['prTree.savedNotice', 'Saved at 14:32']]);
    globalThis.sessionStorage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) };
    assert.equal(takeSessionStorage('prTree.savedNotice'), 'Saved at 14:32');
    assert.equal(takeSessionStorage('prTree.savedNotice'), null);
    const blocked = () => { throw new Error('SecurityError'); };
    globalThis.sessionStorage = { getItem: blocked, setItem: blocked, removeItem: blocked };
    assert.equal(takeSessionStorage('prTree.savedNotice'), null);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/admin-model.test.mjs test/local-storage.test.mjs`
Expected: FAIL: both files fail to load (`does not provide an export named 'footerText'`, `'takeSessionStorage'`).

- [ ] **Step 3: Implement**

- `admin-model.js` (its header gains: the footer's waiting reason, the import's ticks and message, the export's file name):
  - `footerText`: `unsavedSummary(saved, draft)`, plus ` · Save after the scan` when it is not `No unsaved change` and `waitingForScan`;
  - `addImported`: per kind, the draft's names plus the answer's, once each, sorted; `added` the answer's names the draft lacked, sorted;
  - `importedText`: `ticked` = the phrase of the added counts (the module's `phrase`) + ` ticked (Save to track them)`; `merged` = `N mapping(s)` and `N SYNC result(s)` (the non-zero ones, joined by ` and `) + ` merged`, from `mappings.merged` and `syncResults.added`; `Imported: ${[ticked, merged].filter(Boolean).join(', ')}.` or `Imported: nothing new.`; then, with unknown names, ` Not found here, so not imported: ${[...repositories, ...jiraProjects].join(', ')}.`;
  - `exportFileName`: `pr-tree-export-${YYYY}-${MM}-${DD}.json`, the local date, two digits.
- `local-storage.js`: `takeSessionStorage(key)`: `getItem` then `removeItem` in one `try`, `null` on any failure; its header names the confirmation entry.
- `app-shell.js`: `SAVED_NOTICE_STORAGE_KEY` after `DASHBOARD_VIEW_STORAGE_KEY`.

- [ ] **Step 4: Run them to see them pass**

Run: `node --test test/admin-model.test.mjs test/local-storage.test.mjs`
Expected: PASS, every test.

- [ ] **Step 5: Run the suite and commit**

Run: `npm test` — Expected: 590 tests (585 + 5), 2 skipped, 0 fail.

```bash
git add public/admin-model.js public/local-storage.js public/app-shell.js test/admin-model.test.mjs test/local-storage.test.mjs
git commit -m "feat: the admin page's footer reason, import ticks and message, export file name; a session entry read once"
```

---

### Task 5: The confirmation on the dashboard (`public/index.html`, `public/app.js`, `public/styles.css`)

**Files:**
- Modify: `public/index.html`, `public/app.js`, `public/styles.css`, `test/server.test.mjs`

**Interfaces:**
- Consumes: `takeSessionStorage` (local-storage.js), `SAVED_NOTICE_STORAGE_KEY` (app-shell.js), Task 4.

- [ ] **Step 1: Write the failing test**

`test/server.test.mjs`, after the gear test (`the banner links to the admin page…`):

```js
test('the dashboard has the bar a Save\'s confirmation shows in: a status region above the tree, an icon hidden from screen readers, a named close button', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    assert.match(html, /<main id="main" class="main-pane">\s*<div id="savedNotice" class="saved-notice" role="status" hidden>\s*<i class="fas fa-check-circle" aria-hidden="true"><\/i>\s*<span id="savedNoticeText"><\/span>\s*<button type="button" id="savedNoticeClose" class="icon-button" aria-label="Close" title="Close">\s*<i class="fas fa-times" aria-hidden="true"><\/i>\s*<\/button>\s*<\/div>\s*<div id="treeToolbar"/);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test test/server.test.mjs`
Expected: FAIL: the new test only.

- [ ] **Step 3: Implement**

- `index.html`: the bar of the test, first in `<main>`.
- `app.js`: the import from `./local-storage.js` (`readStorage, writeStorage`) gains `takeSessionStorage`, the one from `./app-shell.js` `SAVED_NOTICE_STORAGE_KEY`. `showSavedNotice(text)`: nothing for `null` or `''`; else the bar's `hidden` removed, then its text set through `textContent` (after the unhide, so the status region announces it). `DOMContentLoaded`: `showSavedNotice(takeSessionStorage(SAVED_NOTICE_STORAGE_KEY))` before `loadTracked()`. The close button: hides the bar and empties its text; when the button had the focus, it goes to the first visible control of the main pane (the tree toolbar's first button when shown, else the first focusable tree row), else `document.body` keeps it. A comment: a Save in the admin page leaves its confirmation for the dashboard it returns to; shown once, kept across loads and filters until closed.
- `styles.css`, beside the state message rules: `.saved-notice` (flex row, gap 8px, padding 8px 12px, margin 8px 12px 0, 1px solid `--success-border`, radius 4px, `--surface-color` background, `--text-color`, 13px), `.saved-notice > i` `--success-strong`, `.saved-notice > span` flex 1, `.saved-notice[hidden] { display: none; }`.

- [ ] **Step 4: Run it to see it pass**

Run: `node --test test/server.test.mjs test/styles.test.mjs`
Expected: PASS, every test.

- [ ] **Step 5: Run the suite and commit**

Run: `npm test` — Expected: 591 tests (590 + 1), 2 skipped, 0 fail.

```bash
git add public/index.html public/app.js public/styles.css test/server.test.mjs
git commit -m "feat: the dashboard shows a Save's confirmation until it is closed"
```

---

### Task 6: The admin page: Save returns, Save waits for the scans, Export and Import (`public/admin.html`, `public/admin.js`, `public/styles.css`)

**Files:**
- Modify: `public/admin.html`, `public/admin.js`, `public/styles.css` (only if the toolbar's wrap needs a rule), `test/server.test.mjs`

**Interfaces:**
- Consumes: Task 3's routes, Task 4's `footerText`, `addImported`, `importedText`, `exportFileName`, `SAVED_NOTICE_STORAGE_KEY`; `writeSessionStorage` (local-storage.js).

- [ ] **Step 1: Write the failing test**

`test/server.test.mjs`, in `the admin page is served from public/…`, after the `scanProgressBar` assertion:

```js
    assert.match(html, /<button type="button" id="catalogueRefresh" class="link-button">[\s\S]*?<\/button> · <button type="button" id="exportButton" class="link-button"><i class="fas fa-file-export" aria-hidden="true"><\/i> Export<\/button> · <button type="button" id="importButton" class="link-button"><i class="fas fa-file-import" aria-hidden="true"><\/i> Import<\/button><input type="file" id="importFile" accept="\.json,application\/json" aria-label="Import file" hidden>/);
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test test/server.test.mjs`
Expected: FAIL: the admin page test only.

- [ ] **Step 3: Implement**

- `admin.html`: in `.admin-catalogue`, after Refresh, the markup of the test.
- `admin.js` (its header: a Save returns to the dashboard; Export and Import):
  - state: `let importing = false;` `const scanning = () => scan !== null || inFlight.size > 0;`
  - `render()`: the footer's text is `footerText(saved, draft, { waitingForScan: scanning() })`; Save disabled when `!unsaved || saving || importing || scanning()`; Discard as today; `#importButton` disabled when `saving || importing || scanning()`; `#exportButton` never disabled. `postScan`'s `finally` and `runScan`'s end already render: Save comes back when the last scan lands.
  - `save()` on 200: `saved` from the answer (as today), `writeSessionStorage(SAVED_NOTICE_STORAGE_KEY, savedText(body, new Date()))`, `window.location.assign(byId('dashboardLink').href)` and return; the success message, its link and the follow-up `loadCatalogue()` go. The refusals as today.
  - `exportState()` (`#exportButton` click): `apiFetch('/api/export')`; `null`: the stale message; not ok: `Could not export: HTTP ${status}`; else a `Blob` of `JSON.stringify(body, null, 2) + '\n'` (`application/json`), an `<a>` with `download = exportFileName(new Date())` and an object URL, appended, clicked, removed, the URL revoked after the click; then a success message `Exported to ${fileName}.` (no link).
  - `#importButton` click: `byId('importFile').click()`. `#importFile` change → `importFile(file)`, the input's `value` emptied first:
    - over 2 MB (`file.size > 2 * 1024 * 1024`): `This file is over 2 MB.`, nothing sent;
    - `JSON.parse(await file.text())` fails: `This file is not a pr-tree export.`, nothing sent;
    - `importing = true; render();` then `apiFetch('/api/import', { method: 'POST', headers: jsonHeaders, body: JSON.stringify(parsed) })` (the parsed object sent again, so the body is what was read); `null`: the stale message; 400: `This file is not a pr-tree export.`; 413: `This file is over 2 MB.`; 503: `pauseText(body.rateLimitedUntil, 'import again after that.', 'import again in a few minutes.')`; other failures `Could not import: ${body.error ?? `HTTP ${status}`}`;
    - 200: `await loadCatalogue()` (the merged mappings; it keeps `inFlight` and `awaiting`), then `const { draft: next, added } = addImported(draft, answer.tracked)`; `changed` = `added` as Sets; `draft = next`; `showMessage(importedText(answer, added), 'success')`;
    - `finally`: `importing = false; render();` and, when the focus was lost (`focusLost()`), the focus to `#importButton`.
  - No `innerHTML`; every request through `apiFetch` (the server test checks both).
- `styles.css`: only if the toolbar's catalogue part does not wrap with the new buttons below 900 px (check at 640 and 400 px).

- [ ] **Step 4: Run the tests**

Run: `npm test` — Expected: 591 tests (the admin test changed, none added), 2 skipped, 0 fail.

- [ ] **Step 5: Check in the browser**

Fixture server (`PORT=3101 node index.mjs --fixtures` from the worktree), headless Chrome over CDP (port 9333), each stopped by its PID, both themes (`localStorage['prTree.theme']`):
1. From `/?repository=products.web.oslc&jira=WEBCMN`, the gear, tick DOCS, Save: the tab lands on `/?repository=products.web.oslc&jira=WEBCMN` with the bar "Saved at HH:MM: 6 repositories and 4 Jira projects tracked. Open dashboard tabs follow at their next check.", no `beforeunload` dialog; × hides it; a reload shows no bar; the bar survives a filter change before ×.
2. Admin page opened directly (no gear): Save lands on `/` with the bar.
3. A 90-day scan running (the scan's POSTs held 2 s by a fetch wrapper): Save disabled, the footer "Unsaved: … · Save after the scan", Discard enabled and working, Import disabled; Save back when the scan ends. A tick of `products.secollab.docs` (unknown mapping, its own scan held): Save disabled until it lands.
4. Export: the downloaded `pr-tree-export-YYYY-MM-DD.json` (CDP `Browser.setDownloadBehavior` to a scratch folder) is the `/api/export` body; the message "Exported to pr-tree-export-YYYY-MM-DD.json."; no CSP line in the console.
5. Import: after a Save untracking WEBCMN and `products.web.common`, import the file of check 4: WEBCMN and `products.web.common` ticked and highlighted, the message "Imported: 1 repository and 1 Jira project ticked (Save to track them), N mappings merged.", the footer "Unsaved: 1 repository and 1 Jira project added"; Discard drops them; importing again then Save tracks them again. A `tracked.json`-shaped file: "This file is not a pr-tree export.", nothing sent. A text file: the same message.
6. No console error, warning or CSP violation but the ones the checks provoke; no horizontal scroll at 400 px.
7. The filter pass at the SECOLLAB selection (`?repository=products.secollab&repository=products.secollab.client&repository=products.secollab.packaging&repository=products.web.oslc&jira=PRDOSLC&jira=SECOLLAB&jira=WEBCMN`, 112 rows), three runs over a connection enabling no domain: medians within ±0.2 ms of 0.70 / 0.70 / 0.70 (app.js changed).

- [ ] **Step 6: Commit**

```bash
git add public/admin.html public/admin.js test/server.test.mjs
git commit -m "feat: the admin page's Save returns to the dashboard and waits for the scans; Export and Import"
```

(add `public/styles.css` if Step 3 changed it)

---

### Task 7: The documents and the Status

**Files:**
- Modify: `README.md`, `PRD.md`, `CLAUDE.md`, this plan (`## Status`)

- [ ] **Step 1: Write the documents**

- README.md, the admin page's bullets: Save returns to the dashboard view the page was opened from, which shows the confirmation until it is closed; Save waits while a scan runs. A new bullet: Export downloads one JSON file holding the tracked repositories and Jira projects, each repository's Jira projects with its scan date, and the SYNC results (never `config.js` or the logs); Import, on another server, merges it with what that server has (a mapping keeps the more recently scanned side, a SYNC result the server has is kept), ticks the file's repositories and Jira projects for a Save, and leaves out what this server's Bitbucket and Jira do not list, SYNC results of another conflict rule or older than 90 days. "Network access": the import route takes 2 MB at most.
- PRD.md: F1 gains F1.9 (a Save returns to the dashboard, which shows its confirmation until closed) and F1.10 (export and import of the tracked set, the mappings and the SYNC results for a migration, merged, unknown data left out); §7.5 rows for `GET /api/export` and `POST /api/import` (no cache) and the import's refusals in the paragraph after the table; NFR-SEC9 names `POST /api/import` (2 MB).
- CLAUDE.md: "Where things are" gains `migration.mjs` ("the export document and the reading of an import against the catalogue, pure"); `index.mjs`'s line unchanged; pitfall 1: `tracked.json` and `sync-cache.json` are also written by an import; "Add or change an endpoint": `importGuards` beside `writeGuards`.

- [ ] **Step 2: Update the Status and commit**

Tick the steps; write `## Status` (Done with commits and the figures against the baseline, Remains, Open minors, By design).

```bash
git add README.md PRD.md CLAUDE.md docs/superpowers/plans/2026-12-06-admin-save-export.md
git commit -m "docs: Save returns to the dashboard; export and import"
```

---

## Status

Not started (plan written 2026-12-06).
