# Your setup, PR 2: the Claude Shortcut

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Topic #170, PR 2 (`Fixes #172`): "Your setup" says whether Claude opens in Claude Desktop or Claude Code, with which prompt, and where the clones are; one icon per pull request (or `a`) opens a session there, the prompt filled in.

**Architecture:** setup.mjs's table gets four rows; the defaults and the path rule move to `public/setup-rules.mjs`, one definition for the server and the page. `public/claude-link.js` (pure) decides whether a pull request has a link and builds it; app-render.js draws it, tree-keyboard.js clicks it. `admin-setup.js` grows from one field to five.

**Tech Stack:** Node.js 20.11+ ES modules, Express 5, `node:test`; vanilla ES modules in `public/`, no build step, no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-29-user-setup-design.md`: Delivery item 2, that is the Claude, prompt and clones parts of §5.1 to §5.4, all of §5.5, §6; Rulings 1, 2, 6, 9 to 14, 20, 21, 23 to 28. § numbers below are the spec's.

**Baseline** (499ca77, only documents changed up to b24a770): `npm test` 640 tests, 638 pass, 0 fail, 2 skipped (shells not installed).

## Global Constraints

- Fields and defaults: `git` `"cli"`; `claude` `"none"` (or `"desktop"`, `"cli"`); `prompt` the text of §5.4; `clonesFolder` `""`; `clonePaths` `{}`. A `prompt` is not blank and holds 4,000 characters at most; filled in, over 5,000 gives no icon.
- Links: `claude://code/new?folder=<clone>&q=<prompt>` and `claude-cli://open?cwd=<clone>&q=<prompt>`, values through `encodeURIComponent`. The server runs no command; no URL scheme is registered.
- No check opens a `claude://` or `claude-cli://` link: the browser script stops the click.
- Server modules never read config.js nor call `fetch`. `clonePaths` is read by own property only and never built by assigning a key (`__proto__` is a repository name like any other).
- Page: `/api` through `apiFetch` only (pitfall 9); texts through `textContent`, static markup or `escapeHtml`, never `innerHTML` in the admin page (pitfall 2); no inline script, handler or style (pitfall 14); a colour is a token of both themes (pitfall 15); every control named by its visible label (pitfall 16).
- No version bump, no changelog entry: the text waits in the spec's "For the release".
- Commits `type: description (#172)`, ending with the `Co-Authored-By:` line of the session's attribution reminder; files added by name; in a worktree one git command per Bash call.
- Never port 3000: checks on `PORT=3101 node index.mjs --fixtures`.

## Review Focus

- `a` held down: one session, not one per repeat of the key. Test in Task 3.
- A prompt holding half a surrogate pair (a `setup.json` edited by hand, or a body): `encodeURIComponent` throws on it, and the tree would not render. The server refuses it. Test in Task 1.
- Windows' "Copy as path" puts quotes around the path: pasted in a box, it works. Test in Task 4.
- A path typed, then put back: "No unsaved change", whatever the order of the entries. Test in Task 4.
- The clone of a repository named `constructor` or `__proto__`: none until set, kept through a Save. Tests in Tasks 1, 2 and 4.

## Decisions

All ruled as written by the plan review (2026-12-29, unattended). The ones that change what someone sees or does carry the number of their ruling in the spec.

1. **One definition for the server and the page**, `public/setup-rules.mjs` (`.mjs`: the server imports it, like pull-request-key.mjs): `defaultSetup`, the default prompt in it, and `isClonePath`. Only the help quotes the prompt again, which a test holds equal (Task 5). app.js and app-render.js import `defaultSetup` from it; setup-model.js no longer exports it. Alternative: the prompt and the rule written twice, a test comparing them.
2. **setup.mjs's rows** keep `{ expected, isValid }`; the default comes from `defaultSetup`. `clonePaths` adds `fromFile(value, logEntry)`, called on a file's value `isValid` refuses: it leaves each invalid entry out, saying so through `logEntry` (which adds the file's name), and answers `undefined` for a value that is no object, which then gets the default, as any field. `body()` is a deep copy (`structuredClone`, which keeps an own `__proto__`).
3. **`branchActions(pullRequest, setup)`** takes the pull request: the Claude link needs both repositories, the branch and the id. The icon is the last of `.branch-actions`.
4. **The draft is never edited in place**: each edit makes a new setup, and `withClonePath` a new `clonePaths`. The comparison of two `clonePaths` reads their entries, not their order.
5. **The draft follows the typing**: one `input` listener on the form for the five fields (a radio fires it too). The resolved paths, the summary, Save and `beforeunload` follow each key. The boxes are written only at the load, a Discard, a Save's answer; building the lines writes their own boxes only. Never while typing.
6. **The lines are read again** by `readRepositories()`, which admin.js calls after a Tracked Save that stays (§5.3). A read a later one overtook is dropped; one that finds the same names leaves the lines, and the focus in them, alone; one that fails shows the error in place of the lines, the draft kept.
7. **Which app opens** is a `Map` in claude-link.js, by the value of `claude`; `none`, or no value, has no link.
8. **What a box accepts** (ruling 23). Spaces around a path and one pair of `"` around it (Windows' "Copy as path") are dropped. Cost if wrong: one line of `typedPath`.
9. **A path that is not valid** (ruling 24). The box gets the error border (`aria-invalid`) and its line reads "not a valid path"; Save stays enabled and shows the server's refusal ("Could not save: clonesFolder must be…"), the only place that refuses. A repository without a clone reads "no clone". Alternative: Save disabled, with a reason beside it.
10. **The hints** (ruling 25), as ruling 17 did for Git: the prompt's "({branch} and {pullRequest} are filled in)", the folder's "(each clone named after its repository)", both from the mockup, and the lines' "(a path of its own replaces the folder's)".
11. **A held `a`** (ruling 26) opens one session: its repeats are taken and do nothing. `c` and `b` stay as they are.
12. **The colour** (ruling 27), `--claude-color`: `#B5532F` light, `#E08A6A` dark. The mockup's `#C96442` is 3.90:1 on white, under the 4.5 of pitfall 15. The icon keeps its colour at rest, unlike its muted neighbours, and a thin line sets it apart, both as in the mockup.
13. **No button putting the default prompt back** (ruling 28). The help quotes the default. Cost if wrong: one button.
14. **One PR**: five tasks of code and documents, in sequence, none useful alone.

## File Structure

| File | Change |
|---|---|
| `public/setup-rules.mjs` | new: `defaultSetup`, `isClonePath` |
| `setup.mjs`, `index.mjs` (a comment) | the four rows, `fromFile`, a deep copy |
| `public/claude-link.js` | new: the plain branch name, the prompt filled in, the link |
| `public/setup-model.js` | the clone of a repository, the edits, the summary of five fields |
| `public/app-render.js`, `public/tree-keyboard.js`, `public/styles.css`, `public/app.js` (an import, a comment) | the icon, `a`, the colour |
| `public/admin.html`, `public/admin-setup.js`, `public/admin.js` (one call) | the tab |
| `README.md`, `PRD.md`, `CLAUDE.md`, the spec | what this changes |

---

### Task 1: The fields on the server

**Files:**
- Create: `public/setup-rules.mjs`
- Modify: `setup.mjs`, `public/setup-model.js`, `public/app.js`, `public/app-render.js` (the import of `defaultSetup`; in app.js a comment too), `index.mjs` (a comment)
- Test: `test/setup-rules.test.mjs` (new), `test/setup.test.mjs`, `test/setup-model.test.mjs`, `test/server.test.mjs`

**Interfaces:**
- Produces: `defaultSetup: { git, claude, prompt, clonesFolder, clonePaths }` and `isClonePath(value: unknown): boolean` from `public/setup-rules.mjs`; `setupRefusal`, `createSetup` and the routes unchanged in shape, over five fields.

- [x] **Step 1: Write the failing tests.** `test/setup-rules.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSetup, isClonePath } from '../public/setup-rules.mjs';

test('the defaults: the git command line, no Claude, the default prompt, no clone (§5.1, §5.4)', () => {
    assert.deepEqual(defaultSetup, {
        git: 'cli',
        claude: 'none',
        prompt: 'Fetch the branch `{branch}` from origin. If this clone has no uncommitted\n' +
            'changes, switch to it and pull; otherwise create a git worktree on it.\n' +
            'Then, in that checkout, run: simplify then /ai-skills:sowi-review {pullRequest}',
        clonesFolder: '',
        clonePaths: {}
    });
});

test('isClonePath: an absolute path, no network path, no "..", nothing invisible (§5.1, ruling 10)', () => {
    for (const path of ['/', '/Users/me/dev', '/home/é/my clones', '/a/..b/c..', 'C:\\', 'C:\\dev', 'd:/dev/x', 'C:/dev\\']) {
        assert.equal(isClonePath(path), true, path);
    }
    for (const path of ['', 'dev', './dev', '~/dev', 'C:', 'C:dev', '\\dev', '"C:\\dev"',
        '\\\\server\\share', '//server/share', '/\\server', '\\/server', '\\\\wsl$\\Ubuntu',
        '/a/../b', '/..', 'C:\\dev\\..', 'C:/dev/..\\x',
        '/a\nb', '/a\u0000', '/a\u200bb', '/a\u202eb', '/a\u3164b', '/a\ufe0f', '/a\ud800',
        null, undefined, 1, ['/a'], {}]) {
        assert.equal(isClonePath(path), false, JSON.stringify(path));
    }
});
```

  setup.test.mjs: `const setupWith = changes => ({ ...defaultSetup, ...changes })`; the existing tests expect and save `setupWith({ git: … })` in place of `{ git: … }` (the first one reads the file through `JSON.parse`), and the missing-field case becomes `setupRefusal({})` → `git`, `setupRefusal({ git: 'cli' })` → `claude`. A file holding `{ "git": "sourcetree" }`, PR 1's, gives `setupWith({ git: 'sourcetree' })` and logs nothing. New:

```js
const pathRule = 'an absolute path, not a network path, without ".." nor invisible characters';

test('setupRefusal, field by field: Claude, the prompt, the clones (#172)', () => {
    for (const changes of [
        { claude: 'desktop' }, { claude: 'cli' }, { prompt: 'x'.repeat(4000) }, { prompt: '😀' }, { clonesFolder: 'C:\\dev' }, { clonesFolder: '/' },
        { clonePaths: { 'products.web.oslc': '/dev/oslc', constructor: 'D:\\x' } }, { clonePaths: JSON.parse('{ "__proto__": "/x" }') }
    ]) assert.equal(setupRefusal(setupWith(changes)), null, JSON.stringify(changes).slice(0, 80));
    const refused = (field, values, expected) => {
        for (const value of values) {
            assert.deepEqual(setupRefusal(setupWith({ [field]: value })), { error: `${field} must be ${expected}`, field }, JSON.stringify(value)?.slice(0, 80));
        }
    };
    refused('claude', ['code', '', null, ['cli']], '"none", "desktop" or "cli"');
    // half a surrogate pair: encodeURIComponent throws on it
    refused('prompt', ['', ' \n\t', 'x'.repeat(4001), 'a\ud800b', null, 1], 'a text of 4,000 characters at most, not blank');
    refused('clonesFolder', ['dev', '\\\\server\\share', '/a/../b', ' ', null], `"" or ${pathRule}`);
    refused('clonePaths', [null, [], '/dev', { 'a/b': '/x' }, { '..': '/x' }, { repo: '' }, { repo: 'dev' }, { repo: null }, JSON.parse('{ "__proto__": "dev" }')],
        `a path by repository name, each ${pathRule}`);
});

test('a setup.json with invalid clones keeps the valid ones: each entry left out is logged, a clonePaths that is no object gets the default (#172)', async () => {
    const content = '{ "claude": "cli", "clonesFolder": "dev", "clonePaths": { "good": "/dev/good", "bad": "dev", "a/b": "/x", "__proto__": "/dev/proto" } }';
    const { lines, log } = logs();
    const setup = await createSetup({ document: memoryDocument('setup.json', content), log });
    assert.deepEqual(setup.body(), setupWith({ claude: 'cli', clonePaths: JSON.parse('{ "good": "/dev/good", "__proto__": "/dev/proto" }') }));
    assert.deepEqual(Object.keys(setup.body().clonePaths), ['good', '__proto__']);
    assert.deepEqual(lines.error, [
        `setup.json: clonesFolder must be "" or ${pathRule}: its default is used`,
        'setup.json: clonePaths: "bad" left out: its name or its path is not valid',
        'setup.json: clonePaths: "a/b" left out: its name or its path is not valid'
    ]);
    const list = logs();
    assert.deepEqual((await createSetup({ document: memoryDocument('setup.json', '{ "clonePaths": [] }'), log: list.log })).body(), defaultSetup);
    assert.deepEqual(list.lines.error, [`setup.json: clonePaths must be a path by repository name, each ${pathRule}: its default is used`]);
});

test('the setup given out is a copy, its clone paths included; a repository named __proto__ survives a Save (#172)', async () => {
    const document = memoryDocument('setup.json');
    const setup = await createSetup({ document, log: logs().log });
    setup.body().clonePaths.repo = '/changed/by/the/caller';
    assert.deepEqual(setup.body(), defaultSetup);
    assert.deepEqual(defaultSetup.clonePaths, {});
    await setup.save(setupWith({ clonePaths: JSON.parse('{ "__proto__": "/dev/proto" }') }));
    assert.deepEqual(Object.entries(setup.body().clonePaths), [['__proto__', '/dev/proto']]);
    assert.deepEqual(Object.entries(JSON.parse(await document.read()).clonePaths), [['__proto__', '/dev/proto']]);
});
```

  setup-model.test.mjs takes `defaultSetup` from setup-rules.mjs and spreads it in its setups. server.test.mjs: the two `/api/setup` tests send and expect whole setups (`{ ...defaultSetup, git: 'sourcetree' }`); the refusals' table expects `claude` missing for `{"git":"sourcetree"}`, an unknown `editor`, and gains `{ ...defaultSetup, clonesFolder: '//server/share' }` → 400 naming `clonesFolder`; the export's check also refuses `clonesFolder`. Both files, and server.test.mjs, import `defaultSetup` from setup-rules.mjs.

- [x] **Step 2: Run** `node --test test/setup-rules.test.mjs test/setup.test.mjs test/setup-model.test.mjs test/server.test.mjs`. Expected: FAIL, no `setup-rules.mjs`.
- [x] **Step 3: Implement.** `isClonePath`: a string starting with `/` not followed by a separator, or with a drive letter, `:` and a separator; no `..` among its segments split on both separators; no `[\p{C}\p{Default_Ignorable_Code_Point}]`. setup.mjs: Decision 2; `isRepositoryName` from tracked.mjs; the prompt's validity refuses `\p{Cs}` (with the `u` flag it matches a lone surrogate only). `readSetup` starts from `structuredClone(defaultSetup)`. The header comments of both modules, and the JSDoc of `createSetup`, say so. index.mjs (CRLF, keep it): the comment above `app.put('/api/setup'` says "known fields and valid values only", no longer "listed values". app.js: the comment above `let setup` says the setup decides the actions of its rows, no longer the Git tool alone.
- [x] **Step 4: Run** the same files, then `node --test test/app-render.test.mjs test/page-build.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `feat: the setup holds Claude, its prompt and the clones (#172)`

### Task 2: The link of a pull request

**Files:**
- Create: `public/claude-link.js`
- Modify: `public/setup-model.js`
- Test: `test/claude-link.test.mjs` (new), `test/setup-model.test.mjs`

**Interfaces:**
- Produces:
  - setup-model.js: `cloneOf({ clonesFolder, clonePaths }, repositoryName: string): string | null`.
  - claude-link.js: `isPlainBranchName(name: string): boolean`; `claudeLink(pullRequest, setup): { url: string, app: 'Claude Desktop' | 'Claude Code', prompt: string } | null`.

- [x] **Step 1: Write the failing tests.** In setup-model.test.mjs:

```js
test('cloneOf: the path of its own, else the folder joined with the name, once, else none (§5.1)', () => {
    const inFolder = clonesFolder => cloneOf({ clonesFolder, clonePaths: {} }, 'repo');
    for (const [folder, clone] of [
        ['/dev', '/dev/repo'], ['/dev/', '/dev/repo'], ['/', '/repo'], ['/dev\\', '/dev\\/repo'],
        ['C:\\dev', 'C:\\dev\\repo'], ['C:\\dev\\', 'C:\\dev\\repo'], ['C:\\', 'C:\\repo'], ['C:/dev', 'C:/dev/repo'], ['C:/dev\\', 'C:/dev/repo'], ['', null]
    ]) assert.equal(inFolder(folder), clone, folder);
    const clonePaths = { repo: 'D:\\work\\repo-one' };
    assert.equal(cloneOf({ clonesFolder: '/dev', clonePaths }, 'repo'), 'D:\\work\\repo-one');
    assert.equal(cloneOf({ clonesFolder: '', clonePaths }, 'other'), null);
    for (const name of ['constructor', '__proto__', 'toString']) {
        assert.equal(cloneOf({ clonesFolder: '', clonePaths: {} }, name), null, name);
        assert.equal(cloneOf({ clonesFolder: '', clonePaths: Object.fromEntries([[name, '/x']]) }, name), '/x', name);
    }
});
```

  test/claude-link.test.mjs:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeLink, isPlainBranchName } from '../public/claude-link.js';
import { defaultSetup } from '../public/setup-rules.mjs';

const repository = (fullName, name = fullName?.split('/')[1]) => ({ name, full_name: fullName });
const pullRequest = ({ branch = 'feature/A-1', id = 412, source = repository('ws/repo-one'), destination = repository('ws/repo-one') } = {}) =>
    ({ id, source: { branch: { name: branch }, repository: source }, destination: { branch: { name: 'main' }, repository: destination } });
const setup = { ...defaultSetup, claude: 'cli', prompt: 'Review `{branch}`, {pullRequest}', clonesFolder: 'C:\\dev' };

test('the link opens Claude Code or Claude Desktop in the clone, the prompt filled in, every value encoded (§5.4)', () => {
    assert.deepEqual(claudeLink(pullRequest(), setup), {
        url: 'claude-cli://open?cwd=C%3A%5Cdev%5Crepo-one&q=Review%20%60feature%2FA-1%60%2C%20412',
        app: 'Claude Code',
        prompt: 'Review `feature/A-1`, 412'
    });
    assert.deepEqual(claudeLink(pullRequest(), { ...setup, claude: 'desktop' }), {
        url: 'claude://code/new?folder=C%3A%5Cdev%5Crepo-one&q=Review%20%60feature%2FA-1%60%2C%20412',
        app: 'Claude Desktop',
        prompt: 'Review `feature/A-1`, 412'
    });
    // Nothing of a value ends it or adds a parameter; the line breaks of the default prompt pass
    const { url } = claudeLink(pullRequest({ branch: 'a#b+c=d' }), { ...setup, prompt: defaultSetup.prompt, clonePaths: { 'repo-one': '/dev/a&q=b#c' } });
    assert.deepEqual([...new URL(url).searchParams], [['cwd', '/dev/a&q=b#c'], ['q', defaultSetup.prompt.replace('{branch}', 'a#b+c=d').replace('{pullRequest}', '412')]]);
});

test('no link without a Claude, a clone, or a full name; the clone is found by the slug of the destination (rulings 6, 12)', () => {
    for (const claude of ['none', undefined, 'constructor']) assert.equal(claudeLink(pullRequest(), { ...setup, claude }), null, claude);
    assert.equal(claudeLink(pullRequest(), { ...setup, clonesFolder: '' }), null);
    assert.equal(claudeLink(pullRequest({ source: repository(undefined, 'repo-one'), destination: repository(undefined, 'repo-one') }), setup), null);
    const displayName = repository('ws/repo-one', 'Repo One');
    assert.match(claudeLink(pullRequest({ source: displayName, destination: displayName }), setup).url, /cwd=C%3A%5Cdev%5Crepo-one&/);
});

test('a fork has no link, one bearing the name of the repository included, nor has a deleted one (§5.4, ruling 21)', () => {
    for (const source of [repository('someone/repo-one'), repository(undefined, 'repo-one'), null, undefined]) {
        const forked = { ...pullRequest(), source: { branch: { name: 'feature/A-1' }, repository: source } };
        assert.equal(claudeLink(forked, setup), null, JSON.stringify(source));
    }
});

test('the prompt is filled in one pass: a branch named like a placeholder or a replacement pattern stays as it is; other braces stay (§5.5)', () => {
    const { prompt } = claudeLink(pullRequest({ branch: 'a#b' }), { ...setup, prompt: '{branch} {branch} {pullRequest} {other} {} {Branch}' });
    assert.equal(prompt, 'a#b a#b 412 {other} {} {Branch}');
    assert.equal(claudeLink(pullRequest({ id: '$&{branch}' }), { ...setup, prompt: '{pullRequest}' }).prompt, '$&{branch}');
});

test('a filled-in prompt over 5,000 characters has no link (§6)', () => {
    const filled = length => claudeLink(pullRequest(), { ...setup, prompt: `${'x'.repeat(length - 3)}{pullRequest}` });
    assert.equal(filled(5000).prompt.length, 5000);
    assert.equal(filled(5001), null);
});

test('a plain branch name: letters, digits, marks and . _ / - # + @ = , (§5.5, ruling 9)', () => {
    for (const name of ['main', 'feature/SECOLLAB-981_x', 'release/3.1.x', 'été', 'e\u0301te\u0301', '修正', 'a#1+b@c=d,e', '_x', '#1']) {
        assert.equal(isPlainBranchName(name), true, name);
    }
    for (const [name, why] of [
        ['', 'empty'], ['-x', 'starts with -'], ['a`b', 'backtick'], ['a$(b)', 'command'], ['a$b', 'dollar'], ['a;b', 'semicolon'], ['a|b', 'pipe'], ['a&b', 'ampersand'],
        ['a b', 'space'], ['a\u00a0b', 'no-break space'], ['a\nb', 'line break'], ['main\n', 'last line break'], ["it's", 'quote'], ['a"b', 'double quote'], ['a’b', 'typographic quote'],
        ['a<b', 'less than'], ['a!b', 'exclamation'], ['a%b', 'percent'], ['x{pullRequest}', 'braces'], ['a(b)', 'parentheses'], ['😀', 'emoji'],
        ['a\u202eb', 'bidirectional'], ['a\u200bb', 'zero width'], ['a\u200db', 'joiner'], ['a\ufe0fb', 'variation selector'], ['a\u3164b', 'Hangul filler'], ['a\u034fb', 'grapheme joiner'], ['a\ud800b', 'half a pair']
    ]) {
        assert.equal(isPlainBranchName(name), false, why);
        assert.equal(claudeLink(pullRequest({ branch: name }), setup), null, why);
    }
});
```

- [x] **Step 2: Run** `node --test test/claude-link.test.mjs test/setup-model.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement.** The pattern is §5.5's, as written there. `cloneOf`: `Object.hasOwn`; the trailing separators dropped are `/` only for a folder starting with `/`, both kinds after a drive; the separator joined is §5.1's. `claudeLink`: Decision 7; the slug is what follows the `/` of `full_name`; one `replace` with a function over `/\{(branch|pullRequest)\}/g`; the 5,000 are the filled-in prompt's `length`. claude-link.js's header comment says why the name must be plain (§5.5) and that the person reads the prompt before Enter.
- [x] **Step 4: Run** the same files. Expected: PASS.
- [x] **Step 5: Commit** `feat: the link opening a pull request in Claude (#172)`

### Task 3: The icon and the `a` key

**Files:**
- Modify: `public/app-render.js` (`branchActions`, header comment), `public/tree-keyboard.js`, `public/styles.css`
- Test: `test/app-render.test.mjs`, `test/tree-keyboard.test.mjs`, `test/styles.test.mjs`

**Interfaces:**
- Consumes: `claudeLink`.
- Produces: `a.claude-link`, last in `.branch-actions`; `branchActions(pullRequest, setup)`; the token `--claude-color`.

- [x] **Step 1: Write the failing tests.** In app-render.test.mjs, which imports `defaultSetup` from setup-rules.mjs:

```js
const claudeSetup = { ...defaultSetup, claude: 'cli', prompt: 'Review `{branch}`,\nthen {pullRequest}', clonesFolder: '/dev' };

test('with Claude, each pull request has one icon opening it there, after its branch actions, the prompt in the tooltip only (#172, rulings 6, 14)', () => {
    const html = renderSample({ setup: claudeSetup });
    const prompt = 'Review `feat-a`,\nthen 1';
    assert.ok(html.includes(`<a class="claude-link" href="claude-cli://open?cwd=%2Fdev%2Frepo-one&amp;q=${encodeURIComponent(prompt)}" title="Open in Claude Code: ${escapeHtml(prompt)}" aria-label="Open pull request 1 in Claude Code">`));
    assert.equal(count(html, 'class="claude-link"'), pullRequests.length);
    assert.equal(count(html, '<i class="fas fa-asterisk" aria-hidden="true"></i>'), pullRequests.length);
    assert.match(html, /class="copy-button copy-switch"[^>]*>[\s\S]*?<\/button>\s*<a class="claude-link"[^>]*>\s*<i class="fas fa-asterisk" aria-hidden="true"><\/i>\s*<\/a>\s*<\/span>\s*<\/div>/);
    const desktop = renderSample({ setup: { ...claudeSetup, claude: 'desktop', git: 'sourcetree' } });
    assert.ok(desktop.includes('href="claude://code/new?folder=%2Fdev%2Frepo-one&amp;q='));
    assert.ok(desktop.includes('title="Open in Claude Desktop: ') && desktop.includes('aria-label="Open pull request 1 in Claude Desktop"'));
    assert.match(desktop, /class="sourcetree-link"[^>]*>[\s\S]*?<\/a>\s*<a class="claude-link"/);
    assert.ok(!renderSample().includes('claude-link'));
});

test('the row without a Claude icon keeps its other actions: an unusual branch name, a repository without a clone, a fork, a deleted fork (#172)', () => {
    const parts = pr => {
        const html = renderRepositories([pr], {}, [], 'site', { setup: { ...claudeSetup, clonesFolder: '', clonePaths: { 'repo-one': '/dev/one' } } });
        return ['copy-branch', 'copy-switch', 'claude-link'].filter(name => html.includes(name));
    };
    const own = pullRequest(9, { source: 'feat-a', destination: 'main' });
    assert.deepEqual(parts(own), ['copy-branch', 'copy-switch', 'claude-link']);
    assert.deepEqual(parts(pullRequest(9, { source: 'a;b', destination: 'main' })), ['copy-branch', 'copy-switch']);
    assert.deepEqual(parts(pullRequest(9, { repo: 'repo-two', source: 'feat-a', destination: 'main' })), ['copy-branch', 'copy-switch']);
    const fork = { ...own, source: { ...own.source, repository: { ...own.source.repository, full_name: 'someone/repo-one' } } };
    assert.deepEqual(parts(fork), ['copy-branch', 'copy-switch']);
    assert.deepEqual(parts(fromDeletedFork(9, { source: 'feat-a', destination: 'main' })), ['copy-branch']);
});

test('the prompt and the clone of the setup are escaped in the Claude link (#172)', () => {
    const setup = { ...claudeSetup, prompt: '"><img src=x onerror=alert(1)> {branch}', clonesFolder: '/a"><img src=x>' };
    const html = renderSample({ setup });
    assert.ok(!html.includes('<img src=x'));
    assert.ok(html.includes(`title="Open in Claude Code: ${escapeHtml('"><img src=x onerror=alert(1)> feat-a')}"`));
});
```

  (`fromDeletedFork` is declared further down in that file: put the three tests after its own.) In tree-keyboard.test.mjs, `pullRequest(id, { …, claude = false })` adds `node({ tag: 'a', classes: ['claude-link'] })` after the Git shortcut, and:

```js
test('a clicks the Claude icon of a row that has one, once however long it is held, and does nothing on another (#172)', () => {
    const withClaude = pullRequest('repo-one/1', { root: true, claude: true });
    const without = pullRequest('repo-one/2', { root: true });
    const document = fakeDocument(node({ tag: 'body' }, node({ classes: ['pane'] }, withClaude, without)));
    const context = { shownRows: [withClaude, without], selectedRow: null, select: () => {} };
    const clicked = () => document.events.filter(([kind]) => kind === 'click').map(([, element]) => element);
    assert.equal(handleTreeKey(key('a', withClaude), context), true);
    assert.equal(handleTreeKey({ ...key('a', withClaude), repeat: true }, context), true);
    assert.equal(handleTreeKey(key('a', without), context), false);
    assert.equal(handleTreeKey({ ...key('a', withClaude), shiftKey: true }, context), false);
    assert.deepEqual(clicked(), [withClaude.querySelector('.claude-link')]);
});
```

  In styles.test.mjs:

```js
test('the Claude icon is in its own colour, 4.5:1 on the surface, in both themes (#172)', () => {
    const rule = rules.find(rule => rule.selectors.includes('.pull-request .claude-link'));
    assert.match(rule.body, /(^|[\s;])color:\s*var\(--claude-color\)/);
    assert.ok(tokenBlock(':root[data-theme="dark"]')['--claude-color'], 'a colour of its own in the dark theme');
    for (const [theme, tokens] of Object.entries(themes)) {
        const ratio = contrast(resolve(tokens, '--claude-color'), resolve(tokens, '--surface-color'));
        assert.ok(ratio >= 4.5, `${theme}: ${ratio.toFixed(2)}:1`);
    }
});
```

- [x] **Step 2: Run** `node --test test/app-render.test.mjs test/tree-keyboard.test.mjs test/styles.test.mjs`. Expected: the new tests FAIL.
- [x] **Step 3: Implement.** The link has no `target`, like Sourcetree's. Case `a`: a repeat answers whether the row has the link, without a click; otherwise `clickIn(rowInSight, '.claude-link')`. styles.css: the token in both blocks (Decision 12), with a comment on its ratio; `.pull-request .claude-link` in a rule of its own (the test reads the first rule naming it), sized as `.sourcetree-link`, a 4px left margin and a 1px `--border-color` left border; on hover, no underline and `--primary-color`, as its neighbours. The header comments of app-render.js and tree-keyboard.js name the icon and the key.
- [x] **Step 4: Run** the same files, then `node --test test/copy-branch.test.mjs test/tree-toggle.test.mjs test/app-filter.test.mjs test/fixtures.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `feat: one icon, or a, opens a pull request in Claude (#172)`

### Task 4: The Your setup tab

**Files:**
- Modify: `public/setup-model.js`, `public/admin.html`, `public/admin-setup.js`, `public/admin.js` (`save`), `public/styles.css`
- Test: `test/setup-model.test.mjs`, `test/server.test.mjs`

**Interfaces:**
- Consumes: `isClonePath`, `cloneOf`; `GET /api/tracked` (`{ repositories: [{ name }], … }`, sorted by name).
- Produces:
  - setup-model.js: `typedPath(text: string): string`; `withClonePath(clonePaths, name: string, path: string): object` (`''` leaves the name out); `cloneText(setup, name: string): string`; `isInvalidPath(path: string): boolean`; the summary's names of the five fields.
  - `createSetupTab(…)` also returns `readRepositories(): Promise<void>`.

- [x] **Step 1: Write the failing tests.** In setup-model.test.mjs, the first test's summaries use whole setups, and:

```js
test('the summary names each field changed, a clone path put back is no change, in any order (#172)', () => {
    const saved = { ...defaultSetup, clonePaths: { a: '/a', b: '/b' } };
    const changed = { git: 'sourcetree', claude: 'cli', prompt: 'x', clonesFolder: '/dev', clonePaths: {} };
    assert.equal(setupUnsavedSummary(saved, changed), '5 unsaved changes: the Git tool, Claude, the prompt, the clones folder, the clone paths');
    for (const clonePaths of [{ a: '/a' }, { a: '/a', b: '/c' }, { a: '/a', c: '/b' }, { a: '/a', b: '/b', c: '/c' }]) {
        assert.equal(setupUnsavedSummary(saved, { ...saved, clonePaths }), '1 unsaved change: the clone paths', JSON.stringify(clonePaths));
    }
    assert.equal(isSetupUnsaved(saved, { ...saved, clonePaths: { b: '/b', a: '/a' } }), false);
    assert.equal(isSetupUnsaved(saved, { ...saved, clonePaths: withClonePath(withClonePath(saved.clonePaths, 'a', '/z'), 'a', '/a') }), false);
    assert.equal(isSetupUnsaved({ ...saved, clonePaths: {} }, { ...saved, clonePaths: Object.fromEntries([['toString', '/x']]) }), true);
});

test('withClonePath makes new clone paths, the other names kept, an emptied one left out (§5.2, §5.3)', () => {
    const before = { untracked: '/u', repo: '/r' };
    assert.deepEqual(withClonePath(before, 'repo', '/x'), { untracked: '/u', repo: '/x' });
    assert.deepEqual(withClonePath(before, 'repo', ''), { untracked: '/u' });
    assert.deepEqual(withClonePath(before, 'new', ''), before);
    assert.deepEqual(before, { untracked: '/u', repo: '/r' });
    assert.deepEqual(Object.entries(withClonePath({}, '__proto__', '/x')), [['__proto__', '/x']]);
});

test('typedPath drops the spaces and the quotes of Windows\' "Copy as path" around a path', () => {
    for (const [typed, path] of [[' /dev ', '/dev'], ['"C:\\dev\\my clones"', 'C:\\dev\\my clones'], [' "C:\\dev" ', 'C:\\dev'], ['""', ''], ['  ', ''], ['"', '"'], ['/a"b', '/a"b']]) {
        assert.equal(typedPath(typed), path, typed);
    }
});

test('the line of a repository: its clone, none, or a path that is not valid (#172)', () => {
    const line = (clonesFolder, clonePaths = {}) => cloneText({ clonesFolder, clonePaths }, 'repo');
    assert.deepEqual([line('/dev'), line(''), line('', { repo: 'D:\\x' }), line('/dev', { repo: 'D:\\x' })], ['/dev/repo', 'no clone', 'D:\\x', 'D:\\x']);
    // "C:" and "//", while a folder is typed: joined with the name they would read as valid
    for (const text of [line('dev'), line('//server/share'), line('C:'), line('//'), line('/dev', { repo: 'x' })]) assert.equal(text, 'not a valid path');
    assert.deepEqual(['', '/dev', 'dev'].map(isInvalidPath), [false, false, true]);
});
```

  In server.test.mjs, the tabs' test also expects, in `setupPanel`, after the Git fieldset:

```js
    assert.match(html, /<fieldset class="admin-fieldset">\s*<legend>Claude<\/legend>\s*<label class="admin-choice"><input type="radio" name="claude" value="none"> None<\/label>\s*<label class="admin-choice"><input type="radio" name="claude" value="desktop"> Claude Desktop<\/label>\s*<label class="admin-choice"><input type="radio" name="claude" value="cli"> Claude Code <span class="admin-hint">\(opens in Windows Terminal on Windows\)<\/span><\/label>/);
    assert.match(html, /<label class="admin-label" for="setupPrompt">Prompt <span class="admin-hint">\(\{branch\} and \{pullRequest\} are filled in\)<\/span><\/label>\s*<textarea id="setupPrompt" class="admin-text" rows="5" autocomplete="off" spellcheck="false"><\/textarea>\s*<\/fieldset>/);
    assert.match(html, /<legend>Clones<\/legend>\s*<label class="admin-label" for="clonesFolder">Folder of my clones <span class="admin-hint">\(each clone named after its repository\)<\/span><\/label>\s*<input type="text" id="clonesFolder" class="admin-text" autocomplete="off" spellcheck="false">/);
    assert.match(html, /<h2 id="cloneLinesHeading" class="admin-label">Tracked repositories <span class="admin-hint">\(a path of its own replaces the folder's\)<\/span><\/h2>\s*<div id="cloneLinesMessage" class="admin-message" role="status" hidden><\/div>\s*<div id="cloneLines" class="admin-clones" role="group" aria-labelledby="cloneLinesHeading"><\/div>\s*<\/fieldset>/);
```

- [x] **Step 2: Run** `node --test test/setup-model.test.mjs test/server.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement the model and the markup.** `cloneText` looks at what is typed (the path of its own, else the folder), not at the joined path: `no clone` when it is empty, `not a valid path` when `isClonePath` refuses it, else `cloneOf`'s. The names: `the Git tool`, `Claude`, `the prompt`, `the clones folder`, `the clone paths`.
- [x] **Step 4: Implement the tab** (Decisions 4, 5, 6, 9), its header comment included:
  - The form's `input` listener: a radio sets the field of its `name`; `setupPrompt` sets `prompt` as typed; `clonesFolder`, and a line's box (`data-clone="<repository>"`), go through `typedPath`, the line's then through `withClonePath`. Each hides the message and draws.
  - A line, built with DOM nodes: a `<label for>` with the name, the path (`cloneText`, id `clone-<index>-path`), the box (id `clone-<index>`, `aria-describedby` the path). Drawing writes the paths' texts through `setText` and `aria-invalid` on a box holding an invalid path (removed otherwise).
  - `readRepositories()` reads `/api/tracked`: its lines, or `No tracked repository.` as a hint; a failure empties them and shows `Could not read the tracked repositories. Reload the page to try again.`, a stale page `staleText`, as an error of `createMessageRegion('cloneLinesMessage')`. The lines are built once the setup is read too, in either order. `start` calls it.
  - While a Save is in flight every control of the form is disabled. The focus after Discard, or a Save that stays: the checked Git radio, as today.
  - A Save sends the draft whole: the paths of repositories not listed go back as they were.
- [x] **Step 5: admin.js**: the Tracked Save that stays calls `setupTab.readRepositories()` beside `loadCatalogue()`.
- [x] **Step 6: styles.css**: `.admin-label` 13px, weight 600, no margin, its hint at normal weight; `.admin-text` full width, `--font-mono` 12px, `--border-color` border, `--surface-color` fill, `--text-color` text; `[aria-invalid="true"]` an `--error-strong` border; a line 13px, a grid of three columns (name, path, box), a `--border-color` line under each, texts wrapping anywhere, one column under 900px.
- [x] **Step 7: Run** `node --test test/setup-model.test.mjs test/server.test.mjs test/styles.test.mjs test/admin-model.test.mjs`. Expected: PASS.
- [x] **Step 8: Commit** `feat: the Your setup tab chooses Claude, its prompt and the clones (#172)`

### Task 5: The documents

**Files:** Modify `README.md`, `PRD.md`, `CLAUDE.md`, the spec. Test: `test/setup-rules.test.mjs`.

- [x] **Step 1: Write the failing test**, in setup-rules.test.mjs (`readFileSync` from `node:fs`), at the end of the defaults' test: the help quotes the prompt people put back.

```js
    const help = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    for (const line of defaultSetup.prompt.split('\n')) assert.ok(help.includes(line), line);
```

- [x] **Step 2: README.md** (the help). Line 15: `a` opens the pull request in Claude, with a setup that has one; a key whose icon the setup hides does nothing. Line 24: "Your setup" also says where Claude opens, with which prompt, and where the clones are. After line 72, a line on the Claude icon: what it opens (Claude Desktop, or Claude Code in a terminal: Windows Terminal on Windows when installed), in which folder, the prompt filled in and not sent, Claude Desktop asking to confirm the folder; the default prompt quoted, to put it back; the Claude Code link working once a message was sent in an interactive Claude Code session; why a pull request has no icon (no clone known, a fork, an unusual branch name, a prompt over 5,000 characters once filled in). Line 72: a deleted fork has no Claude icon either. Line 101: an invalid clone path is left out alone. Line 114: the setup's Save takes known fields and valid values only. No changelog entry.
- [x] **Step 3: PRD.md.** F1.11 (the fields, the lines of clones), F2.2, F2.8 (`a`, a held key opening one session), F2.11 (the icon, the two links, the plain branch name and why, the clone by the destination's slug, no icon for a fork), §7.3 (the five fields), §7.5 (the two routes, and `PUT`'s names matched against the repository-name pattern only), NFR-SEC9 (`clonePaths` names: the pattern only, not the catalogue; they reach no Atlassian URL), and §7.1's list of the frontend modules (after the copy buttons: the Claude link in claude-link.js).
- [x] **Step 4: CLAUDE.md.** "Where things are": `setup-rules.mjs`, `claude-link.js`, the changed lines (setup.mjs, setup-model.js, admin-setup.js, copy-branch.js's neighbour, tree-keyboard.js's keys). "Add a setup field": its default in setup-rules.mjs. "Add or change an endpoint": the setup's names are matched against the pattern. Pitfall 2: a branch name also goes into a prompt Claude acts on, `isPlainBranchName` first. Pitfall 14: setup-rules.mjs is shared with the server.
- [x] **Step 5: The spec**, at the end of "For the release":

```markdown
For PR 2:

* One click on a pull request, or `a`, opens a Claude session in your clone of its repository, in Claude Desktop or Claude Code, with a prompt that brings the branch in and reviews it: you read it, then press Enter. Choose Claude, the prompt and the folder of your clones in the admin page's "Your setup" tab; without them nothing changes (#172)
```

- [x] **Step 6: Run** `node --test test/setup-rules.test.mjs test/server.test.mjs`. Expected: PASS.
- [x] **Step 7: Commit** `docs: the Claude shortcut, its prompt and the clones (#172)`

### Task 6: The whole, in the browser

- [x] **Step 1:** `npm test`. Expected: 661 tests, 659 pass, 0 fail, 2 skipped (the rehearsal's figures).
- [x] **Step 2:** `node .superpowers/sdd/2026-12-29-user-setup-claude/browser-check.mjs http://localhost:3101 light <folder>` and, at the same time, `… http://localhost:3102 dark <folder>`, each on a server of its own just started with `PORT=<port> node index.mjs --fixtures` and stopped by its pid. Expected: `36 passed, 0 failed` in each; look at the screenshots. The script (headless Chrome, trusted keys and clicks, every Claude link stopped before it opens) checks, with no console error:
  1. No setup saved: no Claude icon; `a` does nothing.
  2. The tab: the defaults shown, one line per tracked repository, "no clone"; the folder typed key by key moves the paths and the summary; a relative folder is marked, and its Save refused in place; Discard puts everything back.
  3. A path of its own, quoted as Windows copies it; emptied, the folder's path is back and the summary too.
  4. Save with Claude Code: every row has its icon but `products.web.common` #612 (a deleted fork); its link, tooltip and name; `a` clicks it once.
  5. Claude Desktop: the other link. The icon with Sourcetree.
  6. A Tracked Save that stays reads the lines again, the setup's draft kept, a path of the untracked repository included in the next Save.
  7. `/api/tracked` answering 500: the error in place of the lines, the rest working, the clone paths sent back as they were.
  8. Leaving asks while a path is being typed, before the box loses the focus.
  9. 400px wide: the tab fits.
- [x] **Step 3:** The Status below and the spec's Progress, in the last commit; push; the PR, `Fixes #172`, its base `claude/null-source-repository` while #175 is not merged.

## Status

**Done:**

- 2026-12-29: security reviewed, against its base: nothing critical nor important. A plain branch name does not start with `@` either (§5.5), and the help says that whoever reaches an opened port can also read and change the setup and change what is tracked (edec552). Scoped re-review: nothing to change. `npm test` 661 tests, 659 pass, 0 fail, 2 skipped; browser script 36/36 light and dark.
- 2026-12-29: PR reviewed, against its base and, as the last of the stack, the whole stack against `master`: 2 findings (0 critical, 0 important, 2 minor), both in the help, fixed (eabac30): the blank lines around the quoted prompt made paragraphs of the 30 entries of its list; the quoted block cut the prompt's last line and shifted its first. Scoped re-review: 1 optional minor, a test's message, applied (this commit). `npm test` 661 tests, 659 pass, 0 fail, 2 skipped; browser script 36/36 light and dark.
- 2026-12-29: simplified (89de615), no change of behaviour: one `ownClonePath` for the own-property reads of `clonePaths`, `sameList` shared from selection.js, the radios walked without listing their names, the Claude icon's hover in the row actions' rule. Left out: moving admin.js's `textNode` into admin-parts.js (code outside the diff, for one hint); comparing setup fields by value type (no second object field). `npm test` 661 tests, 659 pass, 0 fail, 2 skipped; browser script 36/36 light and dark.
- 2026-12-29: built, natively: Task 1 (79a3a49), Task 2 (3eb83e3), Task 3 (5e88c04), Task 4 (97f35a0), Task 5 (9447d0a), Task 6 (this commit). `npm test` 661 tests, 659 pass, 0 fail, 2 skipped (shells not installed; baseline 640, 638, 0, 2); browser script 36/36 light and dark, screenshots looked at. No departure from the plan in the code; no final review by a subagent of the build (the topic's stages 6 to 8 review the PR).
- 2026-12-29: plan reviewed: 5 findings (0 critical, 0 important, 5 minor), 4 applied here, the fifth an open minor; the Decisions ruled as written (rulings 23 to 28). Scoped re-review of the changes: 3 more, minor, applied.
- 2026-12-29: plan written and rehearsed (Tasks 1 to 5 in a throwaway clone, its corrections applied here; the browser script run on it); nothing built. The rehearsal's record is in `.superpowers/sdd/2026-12-29-user-setup-claude/progress.md`.

**Merged** 2026-12-29 (PR #176, 8f5af09); released in 4.2.0 (2026-12-29). **Remains:** nothing of this plan. **The owner's, never a blocker:** on Windows, whether `claude-cli://` opens a PowerShell tab or a window (ruling 1), and whether a long prompt opens there: neither page of the documentation gives a limit for the whole link. The default prompt makes one of under 500 characters. Chromium used to drop, without a word, a link over 2,048 characters on Windows; its current source no longer does (read on 2026-12-29), an older browser may.

**Open minors (not planned):** an invalid path typed for a repository, then the repository untracked by a Tracked Save that stays: its line goes, the draft keeps the path, and the setup's Save is refused ("clonePaths must be…") with no box marked. Discard clears it, with the tab's other unsaved changes. The same after a failed read of the tracked repositories, which takes every line away.

Not of this PR, already in 4.1.0: the help dialog scrolls sideways, because of a long example URL in inline code (`overflow-wrap: anywhere` on `.help-content code` should do, not tried).

**By design:** the open dashboard tabs read the setup at their next load only (§5.4); whether a folder exists is not checked (§5.1).
