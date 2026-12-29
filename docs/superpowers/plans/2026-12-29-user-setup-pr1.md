# Your setup, PR 1: setup.json, Two Admin Tabs, the Git Choice

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Topic #170, PR 1 (`Fixes #171`): each person says once, in a "Your setup" tab of the admin page, whether they use Sourcetree or the git command line, and the dashboard's rows and the `c` key follow.

**Architecture:** `setup.mjs` keeps the setup (one table of fields, `git` the only one here) in `setup.json` through the document helpers tracked.mjs uses, moved to `durable-file.mjs`; two routes read and replace it. `admin.html` gets two tab panels; the new tab lives in `admin-setup.js`, beside `admin.js`. The dashboard reads the setup with the tracked set, before anything is drawn, and hands it to the pure render.

**Tech Stack:** Node.js 20.11+ ES modules, Express 5, `node:test`; vanilla ES modules in `public/`, no build step, no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-29-user-setup-design.md`: Delivery item 1, that is §5.1's `git`, §5.2, §5.3 without Claude and the clones, §5.4's Git parts, §5.6; Rulings 3, 4, 5, 7, 11, 13. § numbers below are the spec's.

**Baseline** (cc6e4c1, no code changed since 4.1.0): `npm test` 619 tests, 617 pass, 0 fail, 2 skipped (shells not installed).

## Global Constraints

- `git` is `"cli"` or `"sourcetree"`; the default is `"cli"`. No other field, no Claude text, no clone in this PR.
- Server modules never read config.js nor call `fetch`: a factory taking `{ document, log }`.
- `PUT /api/setup` is behind `writeGuards`; refusals are JSON 400s naming the field, and write nothing.
- Fixture mode neither reads nor writes `setup.json`; nothing serves it.
- Page: `/api` through `apiFetch` only (pitfall 9); texts through `textContent` or static markup, never `innerHTML` in the admin page; no inline script, handler or style (pitfall 14); colours are existing tokens (pitfall 15); every control named by its visible label (pitfall 16).
- `index.mjs` and `.gitignore` are CRLF (pitfall 17): after an edit, `git diff --stat` shows only the lines meant.
- No version bump, no changelog entry (the owner releases): the text waits in the spec (Decision 9).
- Commits `type: description (#171)`, ending with the `Co-Authored-By:` line of the session's attribution reminder; files added by name; in a worktree one git command per Bash call.
- Never port 3000: checks on `PORT=3101 node index.mjs --fixtures`.

## Review Focus

- Alt+← pressed on a tab is the browser's Back, not a change of tab. Test in Task 5.
- A hand-edited `setup.json` that is valid JSON but no setup (`null`, `[]`, `{"git":["cli"]}`): the start goes on with the defaults. Test in Task 2.
- Two Saves at once, the first failing: the second still writes, and the setup in memory is what the file holds. Test in Task 2.
- A body with a `__proto__` or `constructor` key: refused as an unknown field. Test in Task 2.
- A branch no quoting carries (`it's`), or a repository without its full name: what is left on the row in each setup, and `c` doing nothing when its icon is missing. Tests in Task 4.

## Decisions

All ruled as written by the plan review, unattended, 2026-12-29. 5, 6, 8, 10 and 11, open until then, change what someone sees or does: the spec's rulings 15 to 18.

1. **The documents.** `fileDocument` and `memoryDocument` move from tracked.mjs to `durable-file.mjs`; `readError` lets tracked.mjs keep its `TrackedFileError`. Creating a file document also removes the temporary files of stopped processes, which `openTrackedStore` did just before. Alternative: write both again in setup.mjs (about 20 lines twice).
2. **The fields grow by rows.** setup.mjs holds one `Map` of fields, `{ defaultValue, expected, isValid }` each; the refusals (unknown, missing, invalid), the file's reading and the defaults walk it. PR 2 adds four rows, plus an optional `fromFile` for `clonePaths`, whose invalid entries are dropped one by one. On the page, the summary's names are a table too, and app-render.js receives the whole setup, not `git`.
3. **The page's modules.** `setup-model.js` (pure, shared by the dashboard and the admin page), `admin-setup.js` (the tab), `admin-parts.js` (what both tabs share, taken out of admin.js: message region, `readBody`, `focusLost`...). The tab switching stays in admin.js, its rules in admin-model.js. Alternative: everything in admin.js, already 700 lines.
4. **When the dashboard reads the setup.** `/api/setup` and `/api/tracked` are read together, and `tracked` is set only once both answered: Back/Forward does nothing before that, so no path renders without the setup. A failed setup read never rejects: defaults, and a console line.
5. **A Tracked Save that stays** shows today's confirmation in the tab, without saying why the page stayed. The catalogue read that follows replaces it only with an error, if that read fails. The same for a Setup Save that stays. The other tab's footer, seen once that tab is chosen, says what is unsaved (nothing, when a scan or an import kept the page).
6. **A setup that cannot be read** shows "Could not read your setup. Reload the page to try again." and no form, with no retry button: a local route that fails is rare, and a reload asks before losing the other tab's draft.
7. **Focus** after Discard, or a Save that stays: the checked radio (Your setup), the search box (Tracked, as Discard does today).
8. **The radios' hints**, in the mockup's grey: `Git command line` "(copies the command that fetches, switches and pulls)" and `Sourcetree` "(shows the "Check out in Sourcetree" link)", the second as in the mockup.
9. **The changelog text** waits in a `## For the release` section of the spec, which stays in the tree (the plan leaves it at the landing).
10. **No mark on a tab holding unsaved changes.** The mockup has none; leaving the page asks.
11. **A tracked name the catalogue lacks** makes the Tracked tab unsaved from its first load (today's rule: it is unticked, and the note says to save), so a Setup Save then stays on the page. The note and the footer of Tracked say why, and one Save there ends it.
12. **A hash typed in an open page** switches the tab (`hashchange`); choosing a tab replaces the URL, without a history entry.

## File Structure

| File | Change |
|---|---|
| `durable-file.mjs` | `fileDocument`, `memoryDocument` (from tracked.mjs) |
| `setup.mjs` | new: the fields, `setupRefusal`, `createSetup` |
| `index.mjs`, `.gitignore` | the two routes, the wiring; `setup.json*` ignored |
| `public/setup-model.js` | new: default, unsaved summary, confirmation |
| `public/app-render.js`, `public/tree-keyboard.js`, `public/app.js` | the row, `c`, the read |
| `public/admin.html`, `public/admin.js`, `public/admin-model.js`, `public/styles.css`, `public/index.html` | the tabs, "Administration" |
| `public/admin-parts.js`, `public/admin-setup.js` | new: the shared parts, the tab |
| `README.md`, `PRD.md`, `CLAUDE.md`, the spec | what this changes |

---

### Task 1: The documents, shared

**Files:**
- Modify: `durable-file.mjs`, `tracked.mjs` (its `fileDocument`, `memoryDocument`, and `openTrackedStore`'s first lines)
- Test: `test/durable-file.test.mjs`

**Interfaces:**
- Produces, from `durable-file.mjs`:
  - `fileDocument(filePath, { fileSystem = fsPromises, readError = message => new Error(message) } = {}): { name: string, read(): Promise<string | undefined>, write(text: string): Promise<void> }`: `name` the base name; `read` gives `undefined` for a missing file and throws `readError('<name>: cannot be read (<message>)')` otherwise; creating it removes the temporary files of stopped processes.
  - `memoryDocument(name, initial?: string)`: the same shape, in memory.

- [x] **Step 1: Write the failing tests** (add `fileDocument, memoryDocument` to the import)

```js
test('fileDocument reads and writes a file: missing it is undefined, unreadable it throws the caller\'s error, and what a stopped process left is removed', async t => {
    const folder = directory(t);
    const filePath = path.join(folder, 'state.json');
    // 2 ** 30: above every pid the systems give
    writeFileSync(`${filePath}.${2 ** 30}.tmp`, 'left by a stopped process');
    const document = fileDocument(filePath);
    assert.deepEqual(readdirSync(folder), []);
    assert.equal(document.name, 'state.json');
    assert.equal(await document.read(), undefined);
    await document.write('content');
    assert.equal(await document.read(), 'content');
    const fileSystem = { ...fsPromises, readFile: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } };
    await assert.rejects(fileDocument(filePath, { fileSystem }).read(), { name: 'Error', message: 'state.json: cannot be read (denied)' });
    await assert.rejects(fileDocument(filePath, { fileSystem, readError: message => new RangeError(message) }).read(), RangeError);
});

test('memoryDocument holds its text, undefined until a write', async () => {
    const document = memoryDocument('the fixture setup');
    assert.deepEqual([document.name, await document.read()], ['the fixture setup', undefined]);
    await document.write('content');
    assert.equal(await document.read(), 'content');
    assert.equal(await memoryDocument('other', 'initial').read(), 'initial');
});
```

- [x] **Step 2: Run** `node --test test/durable-file.test.mjs`. Expected: FAIL, `durable-file.mjs` does not provide an export named `fileDocument`.
- [x] **Step 3: Implement**: move both functions, with the signatures above; tracked.mjs imports them and passes `{ fileSystem, readError: message => new TrackedFileError(message) }`; its own call to `removeTemporaryFilesOfStoppedProcesses` and its imports no longer used go. durable-file.mjs's header names its users, setup.mjs included.
- [x] **Step 4: Run** `node --test test/durable-file.test.mjs test/tracked.test.mjs test/sync-cache.test.mjs test/fixtures.test.mjs`. Expected: PASS, no test of tracked.test.mjs changed.
- [x] **Step 5: Commit** `refactor: share the file and memory documents of tracked.mjs (#171)`

### Task 2: setup.mjs

**Files:**
- Create: `setup.mjs`
- Test: `test/setup.test.mjs`

**Interfaces:**
- Consumes: a document of Task 1.
- Produces:
  - `setupRefusal(body: unknown): { error: string, field?: string } | null`
  - `createSetup({ document, log: { access, error } }): Promise<{ body(): { git: string }, save(setup): Promise<void> }>`. `body()` is a copy. `save` takes a setup `setupRefusal` accepts, writes the known fields whole (`JSON.stringify(setup, null, 2)` and a newline), one at a time, then changes the memory; it rejects, changing nothing, when the write fails. It never rejects at creation.

- [x] **Step 1: Write the failing tests**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryDocument } from '../durable-file.mjs';
import { createSetup, setupRefusal } from '../setup.mjs';

function logs() {
    const lines = { access: [], error: [] };
    return { lines, log: { access: message => lines.access.push(message), error: message => lines.error.push(message) } };
}

test('without a file the setup is the defaults, nothing logged and nothing written until a Save', async () => {
    const document = memoryDocument('setup.json');
    const { lines, log } = logs();
    const setup = await createSetup({ document, log });
    assert.deepEqual(setup.body(), { git: 'cli' });
    assert.equal(await document.read(), undefined);
    assert.deepEqual(lines, { access: [], error: [] });
    await setup.save({ git: 'sourcetree' });
    assert.deepEqual(setup.body(), { git: 'sourcetree' });
    assert.equal(await document.read(), '{\n  "git": "sourcetree"\n}\n');
    assert.deepEqual(lines, { access: ['setup.json saved'], error: [] });
    assert.deepEqual((await createSetup({ document, log })).body(), { git: 'sourcetree' });
});

test('a setup.json that cannot be read or holds no setup never stops the start: the defaults, logged, the file left as it is (ruling 11)', async () => {
    for (const [content, line] of [
        ['{ "git": ', /^setup\.json: not JSON \(.+\): the defaults are used$/],
        ['null', /^setup\.json: not an object: the defaults are used$/],
        ['[]', /^setup\.json: not an object: the defaults are used$/],
        ['{ "git": "svn" }', /^setup\.json: git must be "cli" or "sourcetree": its default is used$/],
        ['{ "git": ["cli"] }', /^setup\.json: git must be "cli" or "sourcetree": its default is used$/]
    ]) {
        const document = memoryDocument('setup.json', content);
        const { lines, log } = logs();
        assert.deepEqual((await createSetup({ document, log })).body(), { git: 'cli' }, content);
        assert.equal(lines.error.length, 1, content);
        assert.match(lines.error[0], line);
        assert.equal(await document.read(), content);
    }
    const { lines, log } = logs();
    const unreadable = { name: 'setup.json', read: async () => { throw new Error('setup.json: cannot be read (denied)'); }, write: async () => {} };
    assert.deepEqual((await createSetup({ document: unreadable, log })).body(), { git: 'cli' });
    assert.deepEqual(lines.error, ['setup.json: cannot be read (denied): the defaults are used']);
});

test('a field missing from the file gets its default without a word, an unknown one is ignored and logged, and goes at the next Save', async () => {
    const quiet = logs();
    assert.deepEqual((await createSetup({ document: memoryDocument('setup.json', '{}'), log: quiet.log })).body(), { git: 'cli' });
    assert.deepEqual(quiet.lines.error, []);
    const document = memoryDocument('setup.json', '{ "git": "sourcetree", "editor": "vim", "__proto__": 1 }');
    const { lines, log } = logs();
    const setup = await createSetup({ document, log });
    assert.deepEqual(setup.body(), { git: 'sourcetree' });
    assert.deepEqual(lines.error, ['setup.json: unknown field "editor", ignored', 'setup.json: unknown field "__proto__", ignored']);
    await setup.save({ git: 'cli' });
    assert.deepEqual(JSON.parse(await document.read()), { git: 'cli' });
});

test('setupRefusal names what is wrong: not an object, an unknown field, a missing one, a value outside its list', () => {
    assert.equal(setupRefusal({ git: 'cli' }), null);
    assert.equal(setupRefusal({ git: 'sourcetree' }), null);
    for (const body of [undefined, null, [], 'cli', 1]) assert.deepEqual(setupRefusal(body), { error: 'The setup must be an object' });
    assert.deepEqual(setupRefusal({ git: 'cli', editor: 'vim' }), { error: 'Unknown field', field: 'editor' });
    assert.deepEqual(setupRefusal(JSON.parse('{ "git": "cli", "__proto__": {} }')), { error: 'Unknown field', field: '__proto__' });
    assert.deepEqual(setupRefusal({ git: 'cli', constructor: 1 }), { error: 'Unknown field', field: 'constructor' });
    assert.deepEqual(setupRefusal({}), { error: 'Missing field', field: 'git' });
    for (const git of ['svn', '', null, ['cli'], 'CLI']) assert.deepEqual(setupRefusal({ git }), { error: 'git must be "cli" or "sourcetree"', field: 'git' });
});

test('two Saves at once are written one after the other; one that fails rejects, changes nothing and does not hold the next', async () => {
    const written = [];
    let running = 0;
    const document = {
        name: 'setup.json',
        read: async () => undefined,
        write: async text => {
            assert.equal(++running, 1, 'one write at a time');
            await new Promise(resolve => setImmediate(resolve));
            running--;
            written.push(JSON.parse(text).git);
            if (written.length === 1 || written.length === 4) throw new Error('disk full');
        }
    };
    const { lines, log } = logs();
    const setup = await createSetup({ document, log });
    const first = setup.save({ git: 'sourcetree' });
    const second = setup.save({ git: 'cli' });
    await assert.rejects(first, /disk full/);
    await second;
    assert.deepEqual(written, ['sourcetree', 'cli']);
    await setup.save({ git: 'sourcetree' });
    setup.body().git = 'changed by the caller';
    assert.deepEqual(setup.body(), { git: 'sourcetree' });
    await assert.rejects(setup.save({ git: 'cli' }), /disk full/);
    assert.deepEqual(setup.body(), { git: 'sourcetree' }, 'what the file still holds');
    assert.deepEqual(lines.access, ['setup.json saved', 'setup.json saved']);
});
```

- [x] **Step 2: Run** `node --test test/setup.test.mjs`. Expected: FAIL, cannot find `setup.mjs`.
- [x] **Step 3: Implement** both functions over the `Map` of Decision 2, the one row being `['git', { defaultValue: 'cli', expected: '"cli" or "sourcetree"', isValid: … }]`. Unknown fields through `Object.keys(body)` and `Map.has`. An unknown name is logged through `JSON.stringify` (a hand-edited name may hold a line break). Header comment: what it is for, read once at the start, never stops it (ruling 11), a row per field.
- [x] **Step 4: Run** `node --test test/setup.test.mjs`. Expected: 5 pass.
- [x] **Step 5: Commit** `feat: the setup of setup.json, its defaults and its refusals (#171)`

### Task 3: The routes

**Files:**
- Create: `public/setup-model.js` (its default only; Task 6 adds the rest)
- Modify: `index.mjs` (CRLF), `.gitignore` (CRLF), `fixtures/index.mjs` (header comment)
- Test: `test/server.test.mjs`

**Interfaces:**
- Consumes: `fileDocument`, `memoryDocument`; `createSetup`, `setupRefusal`.
- Produces: `GET /api/setup` → the setup; `PUT /api/setup` → the setup saved, 400 with `setupRefusal`'s object, 500 `{ error: <message> }`. `defaultSetup = { git: 'cli' }` from `public/setup-model.js`: the page's fallback, held equal to the server's by the first test below.

- [x] **Step 1: Write the failing tests**: `'setup.json'` joins `privateFiles`; `'setup'` joins the routes of the page-build test; the tracked.json test becomes "fixture mode neither reads nor writes tracked.json nor setup.json" (a `setupBefore` beside `trackedBefore`); and, after the import tests (`defaultSetup` imported from `../public/setup-model.js`):

```js
test('/api/setup answers the setup, the page\'s defaults until a Save; a Save replaces it (#171)', async () => {
    const read = async () => (await fetch(`${baseUrl}/api/setup`)).json();
    assert.deepEqual(await read(), defaultSetup);
    const saved = await writeJson('PUT', 'setup', { git: 'sourcetree' });
    assert.deepEqual([saved.status, await saved.json()], [200, { git: 'sourcetree' }]);
    assert.deepEqual(await read(), { git: 'sourcetree' });
    assert.equal((await writeJson('PUT', 'setup', defaultSetup)).status, 200);
    assert.doesNotMatch(await (await fetch(`${baseUrl}/api/export`)).text(), /sourcetree|"git"/, 'the export leaves the setup out (§5.6)');
});

test('a Save of the setup takes JSON only, from a page of the build served, 100 kB at most, the fields known only; each refusal is JSON and writes nothing (#171)', async () => {
    const send = (headers, body) => fetch(`${baseUrl}/api/setup`, { method: 'PUT', headers, body });
    const json = { 'Content-Type': 'application/json' };
    for (const [headers, body, status, answer] of [
        [{ 'Content-Type': 'text/plain' }, '{"git":"sourcetree"}', 415, { error: 'JSON only' }],
        [{ ...json, [pageBuildHeader]: 'another' }, '{"git":"sourcetree"}', 409, { error: 'Page build' }],
        [json, JSON.stringify({ git: 'x'.repeat(100 * 1024) }), 413, { error: 'Body over 100 kB' }],
        [json, '{"git":', 400, { error: 'Body is not JSON' }],
        [json, '[]', 400, { error: 'The setup must be an object' }],
        [json, '{}', 400, { error: 'Missing field', field: 'git' }],
        [json, '{"git":"sourcetree","claude":"cli"}', 400, { error: 'Unknown field', field: 'claude' }],
        [json, '{"git":"svn"}', 400, { error: 'git must be "cli" or "sourcetree"', field: 'git' }]
    ]) {
        const refused = await send(headers, body);
        assert.deepEqual([refused.status, await refused.json()], [status, answer], body.slice(0, 60));
    }
    assert.deepEqual(await (await fetch(`${baseUrl}/api/setup`)).json(), defaultSetup);
});
```

- [x] **Step 2: Run** `node --test test/server.test.mjs`. Expected: the new tests FAIL (404).
- [x] **Step 3: Implement** in index.mjs, after the tracked store: `const setup = await createSetup({ document: fixtureSource ? memoryDocument('the fixture setup') : fileDocument(path.join(__dirname, 'setup.json')), log: … })`; `GET /api/setup` beside `GET /api/tracked`; `PUT /api/setup` after `PUT /api/tracked`, behind `writeGuards`, a failed write answered through `answerFailure` with `{ error: error.message }`. `.gitignore`: a comment line and `setup.json*` after `tracked.json*`. `fixtures/index.mjs`'s header: setup.json too is neither read nor written.
- [x] **Step 4: Run** `node --test test/server.test.mjs`, then `git diff --stat` (index.mjs about 30 lines, .gitignore 2). Expected: PASS.
- [x] **Step 5: Commit** `feat: /api/setup reads and saves the setup (#171)`

### Task 4: The dashboard's rows and the `c` key

**Files:**
- Modify: `public/app-render.js` (`branchActions` and the functions passing `linkPhrases` down), `public/tree-keyboard.js` (case `c`), `public/app.js` (`loadTracked`, `renderEverything`), comments of `public/copy-branch.js`
- Test: `test/app-render.test.mjs`, `test/tree-keyboard.test.mjs`

**Interfaces:**
- Consumes: `defaultSetup`; `GET /api/setup`.
- Produces: `renderRepositories(…, { setup = defaultSetup, … })`, passed down as `linkPhrases` is, to `branchActions(branch, repositoryFullName, setup)`.

- [x] **Step 1: Write the failing tests.** In app-render.test.mjs, `renderSample(options)` passes its options on. Four tests change with the default:
  - the copy buttons' also asserts no `sourcetree-link`;
  - the Sourcetree link's renders with `{ setup: { git: 'sourcetree' } }`, its order regex starts at `class="copy-button copy-branch"`, and its last assertion becomes `noFullName.includes('copy-branch') && !noFullName.includes('sourcetree-link')`;
  - the hostile name's renders twice, the default for the command and Sourcetree for the `href`;
  - the quoted name's loops over both tools, expecting no command in either and one link with Sourcetree only.

  Their titles follow. New:

```js
test('the row shows the shortcuts of the setup: the command or the Sourcetree link, never both, the branch name always (#171)', () => {
    const actions = (setup, overrides = {}) => {
        const html = renderRepositories([{ ...pullRequest(9, { source: 'feat-a', destination: 'main' }), ...overrides }], {}, [], 'site', { setup });
        return ['copy-branch', 'copy-switch', 'sourcetree-link'].filter(name => html.includes(name));
    };
    assert.deepEqual(actions({ git: 'cli' }), ['copy-branch', 'copy-switch']);
    assert.deepEqual(actions({ git: 'sourcetree' }), ['copy-branch', 'sourcetree-link']);
    assert.deepEqual(actions(undefined), ['copy-branch', 'copy-switch']);
    // A name no quoting carries has no command, but its link; a repository without its full name has no link, but its command
    const links = { html: { href: 'https://bitbucket.org/ws/repo-one' } };
    const quoted = { source: { branch: { name: "it's" }, repository: { name: 'repo-one', full_name: 'ws/repo-one', links } } };
    assert.deepEqual([actions({ git: 'cli' }, quoted), actions({ git: 'sourcetree' }, quoted)], [['copy-branch'], ['copy-branch', 'sourcetree-link']]);
    const noFullName = { source: { branch: { name: 'feat-a' }, repository: { name: 'repo-one', links } } };
    assert.deepEqual([actions({ git: 'cli' }, noFullName), actions({ git: 'sourcetree' }, noFullName)], [['copy-branch', 'copy-switch'], ['copy-branch']]);
});
```

  In tree-keyboard.test.mjs, `pullRequest(id, { …, git = 'cli' })` draws `node({ tag: 'a', classes: ['sourcetree-link'] })` in place of the `copy-switch` button for `'sourcetree'`, neither for `null`. New, over two such rows in a `fakeDocument`: `c` on a `'sourcetree'` row clicks its `.sourcetree-link` and returns true; on a `null` row it clicks nothing and returns false.

- [x] **Step 2: Run** `node --test test/app-render.test.mjs test/tree-keyboard.test.mjs`. Expected: the new tests FAIL.
- [x] **Step 3: Implement.** `branchActions`: the branch button, then `sourcetreeLink` for `setup.git === 'sourcetree'`, else the command button. Case `c`: `clickIn(rowInSight, '.copy-switch, .sourcetree-link')`. app.js: `let setup = defaultSetup`; `async function readSetup()` answers `/api/setup`'s body, or `defaultSetup` after a failure (`console.error('Error loading the setup:', error)`) or a null answer (stale page), and never rejects; `loadTracked` awaits both reads with `Promise.all` before setting `tracked` and `setup` (Decision 4); `renderEverything` passes `setup`. Not read again by the checks (§5.4). The header comments of app-render.js, tree-keyboard.js and copy-branch.js say which icon shows with which setup.
- [x] **Step 4: Run** `node --test test/app-render.test.mjs test/tree-keyboard.test.mjs test/copy-branch.test.mjs test/app-filter.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `feat: the rows and the c key follow the Git tool of the setup (#171)`

### Task 5: Two tabs

**Files:**
- Modify: `public/admin.html`, `public/admin.js`, `public/admin-model.js`, `public/styles.css`, `public/index.html` (the gear)
- Test: `test/admin-model.test.mjs`, `test/server.test.mjs`

**Interfaces:**
- Produces: `tabOfHash(hash: string): 'tracked' | 'setup'` and `tabForKey(event, current): 'tracked' | 'setup' | null` in admin-model.js; the ids `trackedTab`, `setupTab`, `trackedPanel`, `setupPanel`; `.admin-panel`.

- [x] **Step 1: Write the failing tests**

```js
test('the tabs: #setup opens Your setup, anything else Tracked; ← and → go to the other tab, never with a modifier (Alt+← is Back) (#171)', () => {
    assert.deepEqual(['#setup', '', '#', '#tracked', '#Setup', '#setup/x'].map(tabOfHash), ['setup', 'tracked', 'tracked', 'tracked', 'tracked', 'tracked']);
    for (const key of ['ArrowLeft', 'ArrowRight']) {
        assert.equal(tabForKey({ key }, 'tracked'), 'setup');
        assert.equal(tabForKey({ key }, 'setup'), 'tracked');
        for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) assert.equal(tabForKey({ key, [modifier]: true }, 'tracked'), null, modifier);
    }
    for (const key of ['Enter', ' ', 'ArrowDown', 'Tab', 'a']) assert.equal(tabForKey({ key }, 'tracked'), null, key);
});
```

  In server.test.mjs, the gear's test expects `aria-label="Administration" title="Administration"`, and:

```js
test('the admin page has two tabs, each named, tied to its panel, Tracked shown first (#171)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/admin.html`)).text());
    assert.match(html, /<title>Administration · Bitbucket Pull-Requests Tree<\/title>/);
    assert.match(html, /<h1 class="app-brand"><span class="app-name">Administration<\/span><\/h1>/);
    assert.match(html, /<div class="admin-tabs" role="tablist" aria-label="Administration">\s*<button type="button" role="tab" id="trackedTab" class="admin-tab" aria-selected="true" aria-controls="trackedPanel">Tracked<\/button>\s*<button type="button" role="tab" id="setupTab" class="admin-tab" aria-selected="false" aria-controls="setupPanel" tabindex="-1">Your setup<\/button>\s*<\/div>/);
    assert.match(html, /<div id="trackedPanel" class="admin-panel" role="tabpanel" aria-labelledby="trackedTab">[\s\S]*id="adminSearch"[\s\S]*id="saveButton"[\s\S]*<div id="setupPanel" class="admin-panel" role="tabpanel" aria-labelledby="setupTab" hidden>/);
});
```

- [x] **Step 2: Run** `node --test test/admin-model.test.mjs test/server.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement.** admin.html as the tests give it: everything inside `<main>` today goes in `trackedPanel`, unchanged; `setupPanel` is empty until Task 6. admin.js: `showTab(name)` sets `aria-selected`, `tabindex` (none on the selected tab, `-1` on the other) and the panels' `hidden`; `chooseTab(name)` calls it and replaces the URL (`#setup`, or the address without a hash) with `history.replaceState`; a click chooses; a keydown on the tablist chooses `tabForKey`'s tab, focuses it and prevents the default; `hashchange` and the start show `tabOfHash(location.hash)`. styles.css: `.admin-panel` a flex column, `flex: 1 0 auto`, gap 10px (so the footer stays at the bottom); `.admin-tabs` a row with a `--border-color` bottom line; `.admin-tab` no fill, `--neutral-strong` text; the selected one `--text-color`, weight 600, a 3px `--primary-color` bottom border.
- [x] **Step 4: Run** the same files and `test/styles.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `feat: the admin page has two tabs, Tracked and Your setup (#171)`

### Task 6: The Your setup tab

**Files:**
- Create: `public/admin-parts.js`, `public/admin-setup.js`
- Modify: `public/setup-model.js`, `public/admin.html`, `public/admin.js`, `public/styles.css`
- Test: `test/setup-model.test.mjs`, `test/server.test.mjs`

**Interfaces:**
- Consumes: `/api/setup`; Task 5's panel; `defaultSetup`.
- Produces:
  - setup-model.js: `setupUnsavedSummary(saved, draft): string`, `isSetupUnsaved(saved, draft): boolean`, `setupSavedText(date: Date): string`.
  - admin-parts.js, moved out of admin.js as they are: `byId`, `iconNode`, `setText`, `readBody`, `focusLost`, `jsonHeaders`, `staleText`; and `createMessageRegion(id): { show(text, kind), hide(), readonly kind }`, `kind` being `'success'`, `'error'` or null.
  - admin-setup.js: `createSetupTab({ mustStay: () => boolean, leave: (text: string) => void }): { start(): void, isUnsaved(): boolean, isSaving(): boolean }`. `mustStay` is read when the Save's answer arrives.

- [x] **Step 1: Write the failing tests**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSetup, setupUnsavedSummary, isSetupUnsaved, setupSavedText } from '../public/setup-model.js';

test('the unsaved summary names what changed, and what a Save says (#171)', () => {
    const saved = { git: 'cli' };
    assert.deepEqual(defaultSetup, saved);
    assert.deepEqual([setupUnsavedSummary(saved, { git: 'cli' }), isSetupUnsaved(saved, { git: 'cli' })], ['No unsaved change', false]);
    assert.deepEqual([setupUnsavedSummary(saved, { git: 'sourcetree' }), isSetupUnsaved(saved, { git: 'sourcetree' })], ['1 unsaved change: the Git tool', true]);
    assert.equal(setupSavedText(new Date(2026, 11, 29, 9, 5)), 'Saved at 09:05: your setup. Dashboard tabs already open follow once reloaded.');
});
```

  In server.test.mjs, the admin page's test runs its two source checks (`innerHTML…`, bare `fetch(`) on `admin.js`, `admin-setup.js` and `admin-parts.js`; the tabs' test also expects, in `setupPanel`:

```js
    assert.match(html, /<div id="setupMessage" class="admin-message" role="status" hidden><\/div>\s*<div id="setupForm" class="admin-setup" hidden>\s*<fieldset class="admin-fieldset">\s*<legend>Git<\/legend>/);
    assert.match(html, /<label class="admin-choice"><input type="radio" name="git" value="cli"> Git command line <span class="admin-hint">\(copies the command that fetches, switches and pulls\)<\/span><\/label>/);
    assert.match(html, /<label class="admin-choice"><input type="radio" name="git" value="sourcetree"> Sourcetree <span class="admin-hint">\(shows the "Check out in Sourcetree" link\)<\/span><\/label>/);
    assert.match(html, /<span id="setupUnsaved" class="admin-unsaved" aria-live="polite">No unsaved change<\/span>\s*<span class="admin-footer-spacer"><\/span>\s*<button type="button" id="setupDiscard" class="button" disabled>Discard<\/button>\s*<button type="button" id="setupSave" class="button button-primary" disabled>Save<\/button>/);
```

- [x] **Step 2: Run** `node --test test/setup-model.test.mjs test/server.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement the parts and the tab.** The footer (`.admin-footer`) is in the panel, after `setupForm`, not in it: it stays at the bottom, its buttons disabled when the setup cannot be read. The setup-model functions walk a table `[['git', 'the Git tool']]`; several changes read `2 unsaved changes: a, b`. admin.js uses `createMessageRegion('adminMessage')`, its behaviour unchanged. The tab:
  - `start` wires the controls and reads `/api/setup`; until it answers, no form. A failure shows Decision 6's text, a stale page `staleText`, and the form stays hidden.
  - The radios show the draft; a change edits it, hides the message and draws the footer. While a Save is in flight the radios, Discard and Save are disabled.
  - Save PUTs the draft. On success the answer becomes the saved set and the draft; then `mustStay()` true: unlock, `setupSavedText` as a success in `setupMessage`; false: `leave(setupSavedText(…))`, `isSaving()` staying true. A refusal or a failure: `Could not save: <error>`, the draft kept, Save enabled and focused.
  - Discard goes back to the saved setup. Focus as in Decision 7, only when `focusLost()`.
- [x] **Step 4: Join the two tabs in admin.js.**
  - `leave(text)`: the sessionStorage notice and `location.assign`, taken out of `save()`.
  - The setup's `mustStay`: `(catalogue && isUnsaved(saved, draft)) || importing || scanning()` (ruling 13).
  - The Tracked Save, when the setup tab is unsaved: `saving = false`, `savedText(…)` as a success in `adminMessage`, `render()`, the focus (Decision 7), then `loadCatalogue()`; otherwise `leave`, `saving` staying true as today.
  - `beforeunload` asks when either tab is unsaved; `pageshow` reloads when either is saving.
  - The header comments of both modules say who owns what.
- [x] **Step 5: Run** `node --test test/setup-model.test.mjs test/server.test.mjs test/admin-model.test.mjs test/styles.test.mjs`. Expected: PASS. `.admin-fieldset` has the `--border-color` border and `--surface-color` fill; `.admin-hint` is `--neutral-strong`, 12px.
- [x] **Step 6: Commit** `feat: the Your setup tab chooses the Git tool (#171)`

### Task 7: The documents

**Files:** Modify `README.md`, `PRD.md`, `CLAUDE.md`, the spec.

- [x] **Step 1: README.md** (the help). The features: the admin page's two tabs; the row's third icon (line 70) and the command said to be one or the other, as the setup says, the command line by default; `c` "copies the command, or opens the Sourcetree link" (line 15). The install notes: `setup.json` (git-ignored) is written by the first Save of "Your setup", an invalid one gives the defaults and a log line, the Export leaves it out: copy it by hand to another machine before the server starts there. The network-access notes' "three routes that change the server's state" become four, the setup's Save taking known fields and values only. The fixture notes: a setup Save is held in memory. No changelog entry; the old entries stay as they are.
- [x] **Step 2: PRD.md.** F1.11, new: the setup and its tab, each tab its own Save, a Save staying on the page while the other tab has unsaved changes (or, for the setup, during a scan or an import). F1.9: "returns… unless the other tab has unsaved changes". F2.8 and F2.11: the command or the link. §7.3: `setup.json`, `{ git: 'cli' }`. §7.5: the two routes. NFR-SEC9 and the CSRF paragraph: `PUT /api/setup` in both lists; its body holds known fields and listed values, no name to match against the catalogue.
- [x] **Step 3: CLAUDE.md.** "Where things are": `setup.mjs`, `setup-model.js`, `admin-setup.js`, `admin-parts.js`, the changed lines (durable-file, copy-branch, admin.html, admin.js). "Add or change an endpoint": the names rule, except `/api/setup`, which validates by field. Pitfall 1: `setup.json` written by `PUT /api/setup` only, never served. Pitfall 14: `admin.js` also imports `admin-setup.js` and `admin-parts.js`; neither imports app.js nor admin.js. "Project": the admin page also keeps each person's setup. A line on adding a setup field: a row in setup.mjs, its default and name in setup-model.js, its control in admin-setup.js.
- [x] **Step 4: The spec**, before `## Progress`:

```markdown
## For the release

The changelog entry's text for PR 1, until the owner releases:

* The admin page has two tabs, "Tracked" and "Your setup", each with its own Save. "Your setup" says which Git tool you use, Sourcetree or the git command line: each pull request shows the copy-command button or the "Check out in Sourcetree" link, not both, and `c` follows. It is kept in `setup.json` (git-ignored), which the Export leaves out (#171)
* Upgrading from 4.1: the Sourcetree link is gone until you choose Sourcetree in the admin page's "Your setup" tab
```

- [x] **Step 5: Run** `node --test test/server.test.mjs` (README.md is served). Expected: PASS.
- [x] **Step 6: Commit** `docs: the setup, its routes and the Git choice (#171)`

### Task 8: The whole, in the browser

- [x] **Step 1:** `npm test`. Expected: 633 tests, 631 pass, 0 fail, 2 skipped (the rehearsal's figures).
- [x] **Step 2:** `node .superpowers/sdd/2026-12-29-user-setup/browser-check.mjs http://localhost:3101 light <folder>`, then `dark`, each on a server just started with `PORT=3101 node index.mjs --fixtures`. Expected: `46 passed, 0 failed`; look at the screenshots it leaves in the folder. The script (headless Chrome, trusted keys and clicks) checks, with no console error:
  1. Dashboard, no setup saved: every row has the branch and command buttons, no Sourcetree link; `c` clicks the command button. With a setup saved, no row is drawn before `/api/setup` answers.
  2. The gear says "Administration" and opens Tracked. "Your setup" puts `#setup` in the address without a history entry; a reload keeps the tab; ← and → move between the tabs.
  3. Choose Sourcetree: the summary reads "1 unsaved change: the Git tool"; Discard puts it back, the focus on the radio.
  4. Save with Tracked clean: back on the dashboard, the confirmation shown; every row has the link and no command; `c` clicks the link.
  5. Tick a repository, then save the setup: the page stays, the confirmation in "Your setup", the tick kept. Then save Tracked: the dashboard. The same with the tick made while the setup's Save is in flight, its own controls locked meanwhile.
  6. Change the setup, then save Tracked: the page stays, unlocked, "No unsaved change" under Tracked, the setup draft kept.
  7. Save the setup during a group's scan, then during an import: the page stays and the scan, the import end.
  8. Leaving asks with either tab unsaved, and not when both are clean.
  9. `/api/setup` answering 500: no form, the error, and the dashboard's rows on the defaults. `/api/catalogue` answering 503: the setup tab still works.
  10. 400px wide: the tabs, the form and the footer fit.
- [x] **Step 3:** The Status below and the spec's Progress, in the last commit; push; the PR, `Fixes #171`.

## Status

- 2026-12-29: plan written and rehearsed (Tasks 1 to 7 in a throwaway clone, its corrections applied here); nothing built. The rehearsal's record is in `.superpowers/sdd/2026-12-29-user-setup/progress.md`.
- 2026-12-29: plan reviewed: 5 findings (2 important, 3 minor), applied; the Decisions ruled. A stronger test of the failed Save (Task 2), the browser script extended to 46 checks, pitfall 14 (Task 7). Not split: 8 tasks, in sequence.

- 2026-12-29: built natively (executing-plans), Tasks 1 to 8.

**Done** (2026-12-29): the shared documents (cbbcf59); setup.mjs (842fdf0); the two routes (2cb8da6); the row and `c` following the Git tool (309e83f); the two tabs (35f8783); the Your setup tab (90c7372); the documents (3b06546); the whole checked: `npm test` 633 tests, 631 pass, 0 fail, 2 skipped (baseline 619, 617, 2), and the browser script 46/46 in each theme on a fresh fixture server, its screenshots looked at. No departure from the plan's steps. Simplified (the `refactor:` commit after this plan's Status commit): one confirmation start and one JSON text for both users, the setup's route moved out from under the export's comment, small duplicates in the admin page, the row and the styles; `npm test` 633, 631 pass, 0 fail, 2 skipped, browser 46/46 in each theme.

PR reviewed (2026-12-29, stage 7): no critical nor important finding, 3 minor, fixed in 6569294 (a broken setup.json logged on one line, the README's sentence on which Save the open tabs follow once reloaded, a blank line), and the PRD's same sentence, found by the scoped re-review, in this Status's commit; `npm test` 633, 631 pass, 0 fail, 2 skipped, browser 46/46 in each theme.

Security reviewed (2026-12-29, stage 8), on 7546efa: no finding, no code changed; `npm test` 633, 631 pass, 0 fail, 2 skipped.

**Merged** 2026-12-29 (PR #174, 1555c40); released in 4.2.0 (2026-12-29). **Remains:** nothing of this plan. **Open minors (not planned):** a Save that stays does not say why (Decisions 5 and 10). **An issue of its own:** a pull request whose `source.repository` is null (a deleted fork) breaks the whole selection, before this PR as after it: #173, before PR 2. **By design:** the open dashboard tabs read the setup at their next load only (§5.4).
