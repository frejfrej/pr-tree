# Risk Levels of Claude's Review Comments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Topic #168, one PR (`Fixes #168`): each pull request row of the tree shows how many review comments are left at each risk level, `1 🔴  2 🟡  3 🔵  4 Other`.

**Architecture:** A new server module, `review-comments.mjs`, holds the pure count (`countReviewComments`) and a reader (`createReviewComments`) that remembers each pull request's counts and reads its comments again only when the listing says it moved or the read is an hour old. `project-data.mjs` runs the reader alongside the commit counts and puts `reviewComments` on its copies of the pull requests; the hash covers it with no change. `app-render.js` draws one neutral pill per entry.

**Tech Stack:** Node.js 20.11+ ES modules, `node:test`; vanilla ES modules in `public/`, no build step, no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-29-review-risk-levels-design.md` (reviewed; Rulings 1 to 8). Read it whole first; § numbers below are the spec's.

**Baseline** (cbb6c79, no code changed since): `npm test` 593 tests, 591 pass, 0 fail, 2 skipped (shells not installed).

## Global Constraints

- The comments are asked of the **destination** repository (`pr.destination.repository.name`); `addCommitCounts` uses the source one: don't copy that.
- No request for a pull request whose `comment_count` is 0 or absent (the fakes of the existing tests have none).
- The pull requests of a repository entry are shared by the selections: never write on them, the counts go on copies.
- Every request goes through the `fetch` injected in `createProjectData` (atlassianFetch); a `RateLimitError` is rethrown (pitfall 3); no promise in flight leaves an unhandled rejection.
- No comment text leaves the server or reaches a log line: only counts, the four level words and an emoji of 8 code points at most.
- The circle is escaped with `escapeHtml` in the page (pitfall 2). No new colour token (pitfall 15). No inline style or handler (pitfall 14).
- No call to Bitbucket or Jira while building: fakes and fixtures only.
- No version bump, no changelog entry (Ruling 4).
- None of the files touched is CRLF; don't touch the five that are (pitfall 17).
- Commits `type: description (#168)`, ending with the `Co-Authored-By:` line of the session's attribution reminder; files added by name; in a worktree one git command per Bash call.

## Review Focus

- A finding on the first page of the comments whose thread is resolved by a parent listed on another page: not counted. Test in Task 2.
- An answer that is not JSON (a proxy page, a cut body): V8's message quotes the body, so the log must not repeat it. Test in Task 2.
- Two repositories with a pull request of the same id: each keeps its own counts (#99). Test in Task 2.
- The last comment of a pull request deleted (`comment_count` back to 0): the badges go at once, without a request. Test in Task 2.
- A read Bitbucket refuses (403): asked again only when the pull request moves or after an hour, not at every build. Test in Task 2.
- A comment opening with a very long run of brackets, emojis or spaces: counted as Other, quickly. Test in Task 1.

## Decisions

Ruled by the plan review (2026-12-29, unattended): 1 to 6 as recommended (Ruling 7), 7 changed (Ruling 8). None is open.

1. **Module.** Ruled: a new `review-comments.mjs` with the pure count and the reader's factory (project-data.mjs is 637 lines already, and the fixtures import the count). Alternative: functions in project-assembly.mjs and project-data.mjs.
2. **Limiter.** Ruled: one of its own, 10 at once, one slot per pull request whatever its pages. Sharing the commit counts' would make a first load about half as long again (about 110 reads on top of 220).
3. **Time of a read.** Ruled: taken when the read starts, so a comment resolved during it is never hidden for more than an hour.
4. **Forgetting.** Ruled: at the end of a build, the remembered ids its listing no longer has, with comments, are dropped, instead of replacing the map as the commit counts do. A read that ends late may still store its older fields over newer ones: the next build sees that they differ and reads again. As with the commit counts, a repository whose last pull request is merged keeps its few entries until a restart.
5. **An answer that is not JSON.** Ruled: logged as `unreadable answer` instead of V8's message, which quotes the body (§5.2: no comment text in a log line).
6. **Fixtures.** Ruled: made-up comments passed through `countReviewComments`, so fixture mode runs the real rule, rather than drawn counts.
7. **A read that keeps failing.** Ruled: a refusal (400, 403 or 404) is remembered like a read, so it is sent again when the pull request moves or after an hour, as the boards Jira refuses are kept (`fetchJiraSprints`, #166); any other failure is sent again at the next build. Without it, a token that may not read the comments would send about 110 requests every two minutes, over three times the hourly limit, and the pauses would stop the whole dashboard.

---

### Task 1: Counting the comments

**Files:**
- Create: `review-comments.mjs`
- Test: `test/review-comments.test.mjs`

**Interfaces:**
- Produces: `countReviewComments(comments: object[]): { levels: { level: 'Error' | 'Warning' | 'Info' | 'Suggestion', circle: string, count: number }[], other: number }`, exported by `review-comments.mjs`. `comments` are Bitbucket's, every page, oldest first.

- [x] **Step 1: Write the failing tests** in `test/review-comments.test.mjs`

```js task1
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countReviewComments } from '../review-comments.mjs';

/**
 * The risk levels of the review comments (#168): what counts, and when the
 * comments of a pull request are read again, against a fake getJson.
 */

const comment = (id, raw, extra = {}) => ({ id, content: { raw }, ...extra });
const reply = (id, parent, raw = 'a reply', extra = {}) => comment(id, raw, { parent: { id: parent }, ...extra });
const resolution = { type: 'comment_resolution' };

test('countReviewComments: one entry per level present, in the display order, then the other comments, replies included', () => {
    assert.deepEqual(countReviewComments([
        comment(1, '[🔵 Suggestion] The rule is absolute\nSuggested fix: …'),
        comment(2, '[🟡 Warning] a'),
        comment(3, 'Looks good to me'),
        comment(4, '[🔴 Error] b', { inline: { path: 'a.js', to: 3 } }),
        comment(5, '[🟡 Warning] c'),
        reply(6, 5),
        comment(7, '[⚪ Note] an unknown level')
    ]), {
        levels: [{ level: 'Error', circle: '🔴', count: 1 }, { level: 'Warning', circle: '🟡', count: 2 }, { level: 'Suggestion', circle: '🔵', count: 1 }],
        other: 3
    });
    assert.deepEqual(countReviewComments([]), { levels: [], other: 0 });
});

test('countReviewComments reads the tag after leading whitespace, in any case, in bold, with escaped brackets, with an emoji or a coloured circle\'s shortcode', () => {
    for (const [raw, level, circle] of [
        ['\n  [🔵 Suggestion] x', 'Suggestion', '🔵'],
        ['[🔴 ERROR]', 'Error', '🔴'],
        ['[🟢 info] x', 'Info', '🟢'],
        ['**[🟡 Warning]** x', 'Warning', '🟡'],
        ['\\[🟡 Warning\\] x', 'Warning', '🟡'],
        ['**\\[🟡 Warning\\]** x', 'Warning', '🟡'],
        ['[⚠️ Warning] x', 'Warning', '⚠️'],
        ['[👩🏽‍💻 Info] x', 'Info', '👩🏽‍💻'],
        ['[:red_circle: Error] x', 'Error', '🔴'],
        ['[:orange_circle: Warning] x', 'Warning', '🟠'],
        ['[:yellow_circle: Warning] x', 'Warning', '🟡'],
        ['[:green_circle: Info] x', 'Info', '🟢'],
        ['[:blue_circle: Suggestion] x', 'Suggestion', '🔵'],
        ['[:large_blue_circle: Suggestion] x', 'Suggestion', '🔵']
    ]) {
        assert.deepEqual(countReviewComments([comment(1, raw)]), { levels: [{ level, circle, count: 1 }], other: 0 }, raw);
    }
});

test('countReviewComments counts as other what does not open with one of the four tags', () => {
    for (const raw of [
        'See [🔵 Suggestion]', 'First line\n[🔵 Suggestion] x', '[Suggestion] x', '[🔵] x', '[🔵 Suggestions] x', '🔵 Suggestion',
        '[<img src=x> Error] x', '[AAAA Error] x', '[1 Error] x', '[🔴🔴 Error] x', '[:smile: Error] x',
        '[👨‍👩‍👧‍👦‍👨 Error] x', // 9 code points
        '[🔵 ſuggestion] x', // a long s, which the i and u flags match
        '', undefined, null
    ]) {
        assert.deepEqual(countReviewComments([comment(1, raw)]), { levels: [], other: 1 }, String(raw));
    }
    assert.deepEqual(countReviewComments([{ id: 1 }]), { levels: [], other: 1 }); // no content at all
});

test('countReviewComments leaves out the deleted and pending comments, and every comment of a resolved thread', () => {
    assert.deepEqual(countReviewComments([
        comment(1, '[🔴 Error] deleted', { deleted: true }),
        reply(2, 1), // its parent deleted, not resolved: counted
        comment(3, '[🔴 Error] draft', { pending: true }),
        comment(4, '[🔴 Error] resolved', { resolution }),
        reply(5, 4), reply(6, 5, '[🟡 Warning] a reply to a reply'),
        comment(7, '[🟡 Warning] open', { resolution: null }),
        reply(8, 7, 'resolved below its root', { resolution }), reply(9, 8),
        reply(10, 11), comment(11, 'resolved, listed after its reply', { resolution }),
        reply(12, 99), // its parent is not in the answer
        comment(13, '', { deleted: true, resolution }), reply(14, 13) // the root deleted, its thread resolved
    ]), { levels: [{ level: 'Warning', circle: '🟡', count: 1 }], other: 2 });
});

test('countReviewComments ends on parents that form a loop', () => {
    assert.deepEqual(countReviewComments([reply(1, 2), reply(2, 1), reply(3, 3)]), { levels: [], other: 3 });
});

test('countReviewComments shows the circle of the last counted comment of a level', () => {
    assert.deepEqual(countReviewComments([
        comment(1, '[🔴 Warning] a'), comment(2, '[🟡 Warning] b'), comment(3, '[🟠 Warning] resolved', { resolution })
    ]), { levels: [{ level: 'Warning', circle: '🟡', count: 2 }], other: 0 });
});

test('countReviewComments answers quickly on a text made to slow the tag search', () => {
    const start = performance.now();
    for (const text of [' ', '[', '**', '🔴', '🔴\u200D', '[🔴 ', '\\[']) {
        assert.deepEqual(countReviewComments([comment(1, text.repeat(200000)), comment(2, `[${text.repeat(200000)}`)]), { levels: [], other: 2 }, JSON.stringify(text));
    }
    assert.ok(performance.now() - start < 1000);
});
```

- [x] **Step 2: Run them and see them fail**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test test/review-comments.test.mjs`
Expected: FAIL, `Cannot find module …/review-comments.mjs`

- [x] **Step 3: Implement `countReviewComments(comments)`** in `review-comments.mjs`

The module opens with a header comment (what counts, what the reader of Task 2 will do, that no comment text leaves it). The tag is matched on the text after `trimStart()`, with this pattern (the length is checked by the lookahead, in code points because of the `u` flag; nothing in it backtracks over a long text):

```js
const shortcodeCircles = { red: '🔴', orange: '🟠', yellow: '🟡', green: '🟢', blue: '🔵', large_blue: '🔵' };
const pictograph = '\\p{Extended_Pictographic}[\\u{FE0E}\\u{FE0F}\\u{1F3FB}-\\u{1F3FF}]*';
const tagPattern = new RegExp(
    `^(?:\\*\\*)?\\\\?\\[(?:(?<emoji>(?=\\S{1,8}\\s)${pictograph}(?:\\u{200D}${pictograph})*)|:(?<shortcode>${Object.keys(shortcodeCircles).join('|')})_circle:)\\s+(?<level>error|warning|info|suggestion)\\\\?\\]`,
    'iu'
);
```

A raw text that is not a string counts as an empty one. The word found is looked up among the four in lower case; when it is none of them (`ſuggestion`, a long s, matches with the flags `i` and `u`) there is no tag, and the comment is Other. The levels are returned in the order Error, Warning, Info, Suggestion, spelled so, those without a counted comment left out. A thread is resolved when the comment or any ancestor, found by `parent.id` among all the comments given (deleted ones included), has a `resolution`; walk up in a loop, not by recursion, with a set of the ids seen so a loop of parents ends.

- [x] **Step 4: Run them and see them pass**

Run: the command of Step 2. Expected: 7 tests, 7 pass.

- [x] **Step 5: Commit**

```bash
git add review-comments.mjs test/review-comments.test.mjs
git commit -m "feat: count the review comments of each risk level (#168)"
```

---

### Task 2: Reading the comments, only when needed

**Files:**
- Modify: `review-comments.mjs`, `project-data.mjs` (header comment, `createProjectData`'s parameters and JSDoc, `fetchPullRequestsWithIssues`, `buildSelectionData`'s JSDoc), `limiter.mjs` (header comment: the readings of the review comments join its list of uses)
- Modify: `PRD.md` (§7.1, §7.3, §7.4), `CLAUDE.md`
- Test: `test/review-comments.test.mjs`, `test/project-data.test.mjs`

**Interfaces:**
- Consumes: `countReviewComments` (Task 1); `createLimiter(max)` (limiter.mjs); `RateLimitError` (atlassian-fetch.mjs); `pullRequestKey(pullRequest)` → `"destination repository/id"` (public/pull-request-key.mjs).
- Produces: `createReviewComments({ getJson, workspace, log, now = Date.now, maxConcurrent = 10, maxAgeMs = 3600000 })` → `{ readReviewComments(selectionKey: string, pullRequests: object[]): Promise<(Counts | null)[]> }`, one entry per pull request, in their order, `Counts` being what `countReviewComments` returns. `createProjectData` takes two more options, `now = Date.now` and `maxConcurrentCommentReads = 10`. Each pull request of `/api/pull-requests` carries `reviewComments: Counts | null`.

- [x] **Step 1: Write the failing tests of the reader**: append to `test/review-comments.test.mjs`, and add `createReviewComments` to its import of `../review-comments.mjs` and `import { RateLimitError } from '../atlassian-fetch.mjs';`

```js task2
// A reader against a fake getJson: `answers` holds the pages of comments by
// "repository/id"; `intercept(url)` runs first and may answer, throw or wait
const minute = 60 * 1000;
const none = { levels: [], other: 0 };
const errors = count => ({ levels: [{ level: 'Error', circle: '🔴', count }], other: 0 });
const errorComments = count => [Array.from({ length: count }, (_, i) => comment(i + 1, '[🔴 Error] x'))];
function setUp({ answers = {}, intercept = async () => undefined, ...options } = {}) {
    const urls = [], logs = { error: [], performance: [] }, clock = { time: 0 };
    const getJson = async url => {
        urls.push(url);
        const replaced = await intercept(url);
        if (replaced) return replaced;
        const { pathname, searchParams } = new URL(url);
        const [, repository, id] = pathname.match(/^\/2\.0\/repositories\/ws\/([^/]+)\/pullrequests\/(\d+)\/comments$/);
        const pages = answers[`${repository}/${id}`] ?? [[]], page = Number(searchParams.get('page') ?? 1);
        return { values: pages[page - 1], ...(page < pages.length ? { next: `${url}&page=${page + 1}` } : {}) };
    };
    const { readReviewComments } = createReviewComments({
        getJson, workspace: 'ws', log: { error: m => logs.error.push(m), performance: m => logs.performance.push(m) }, now: () => clock.time, ...options
    });
    return { read: pullRequests => readReviewComments('S', pullRequests), urls, logs, clock };
}
const listed = (id, { repo = 'repo-a', source = repo, comments = 1, updated = 'u1' } = {}) => ({
    id, comment_count: comments, updated_on: updated, source: { repository: { name: source } }, destination: { repository: { name: repo } }
});
const settle = async () => { for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve)); };

test('the comments are asked of the destination repository, 100 a page, every page read before the threads are', async () => {
    const { read, urls } = setUp({ answers: { 'repo-a/1': [[reply(1, 3, '[🔴 Error] resolved on page 2'), comment(2, '[🔴 Error] x')], [comment(3, 'root', { resolution })]] } });
    assert.deepEqual(await read([listed(1, { source: 'a-fork', comments: 3 })]), [errors(1)]);
    const url = 'https://api.bitbucket.org/2.0/repositories/ws/repo-a/pullrequests/1/comments?pagelen=100&fields=next,values.id,values.content.raw,values.deleted,values.pending,values.resolution.type,values.parent.id';
    assert.deepEqual(urls, [url, `${url}&page=2`]);
});

test('a pull request without comments, or without a comment count, sends no request; its last comment deleted, its counts go at once', async () => {
    const { read, urls } = setUp({ answers: { 'repo-a/1': errorComments(1) } });
    assert.deepEqual(await read([listed(1), listed(2, { comments: 0 }), { ...listed(3), comment_count: undefined }, listed(4, { comments: null })]), [errors(1), none, none, none]);
    assert.deepEqual(await read([listed(1, { comments: 0, updated: 'u2' })]), [none]);
    assert.equal(urls.length, 1);
});

test('the counts are kept while comment_count and updated_on stay, read again when one moves; two repositories sharing an id keep their own', async () => {
    const answers = { 'repo-a/1': errorComments(1), 'repo-a/2': errorComments(2), 'repo-b/1': errorComments(3) };
    const { read, urls, logs } = setUp({ answers });
    const others = [listed(2, { comments: 2 }), listed(1, { repo: 'repo-b', comments: 3 })];
    assert.deepEqual(await read([listed(1), ...others]), [errors(1), errors(2), errors(3)]);
    assert.deepEqual(await read([listed(1), ...others]), [errors(1), errors(2), errors(3)]);
    assert.equal(urls.length, 3);
    answers['repo-a/1'] = errorComments(4);
    assert.deepEqual(await read([listed(1, { comments: 4 }), ...others]), [errors(4), errors(2), errors(3)]);
    answers['repo-a/1'] = errorComments(5);
    assert.deepEqual(await read([listed(1, { comments: 4, updated: 'u2' }), ...others]), [errors(5), errors(2), errors(3)]);
    assert.equal(urls.length, 5);
    assert.deepEqual(logs.performance, [
        'Review comments for selection S - repo-a: 2 fetched, 0 shared, 0 kept; repo-b: 1 fetched, 0 shared, 0 kept',
        'Review comments for selection S - repo-a: 0 fetched, 0 shared, 2 kept; repo-b: 0 fetched, 0 shared, 1 kept',
        'Review comments for selection S - repo-a: 1 fetched, 0 shared, 1 kept; repo-b: 0 fetched, 0 shared, 1 kept',
        'Review comments for selection S - repo-a: 1 fetched, 0 shared, 1 kept; repo-b: 0 fetched, 0 shared, 1 kept'
    ]);
    await read([]);
    assert.equal(logs.performance.at(-1), 'Review comments for selection S - no pull request');
});

test('a read an hour old is read again though nothing moved: a resolved thread goes', async () => {
    const answers = { 'repo-a/1': errorComments(2) };
    const { read, urls, clock } = setUp({ answers });
    await read([listed(1)]);
    answers['repo-a/1'] = errorComments(1);
    clock.time = 60 * minute - 1;
    assert.deepEqual(await read([listed(1)]), [errors(2)]);
    clock.time = 60 * minute;
    assert.deepEqual(await read([listed(1)]), [errors(1)]);
    clock.time = 119 * minute;
    assert.deepEqual(await read([listed(1)]), [errors(1)]);
    assert.equal(urls.length, 2);
});

test('the age of a read is told from its start: a thread resolved while it runs is not hidden longer than an hour', async () => {
    const { read, urls, clock } = setUp({ answers: { 'repo-a/1': errorComments(1) }, intercept: async () => { clock.time += 10 * minute; } });
    await read([listed(1)]);
    clock.time = 60 * minute;
    await read([listed(1)]);
    assert.equal(urls.length, 2);
});

test('a failed read gives no counts, or the ones known when nothing moved, and is sent again at the next build', async () => {
    let failing = true;
    const { read, urls, logs, clock } = setUp({
        answers: { 'repo-a/1': errorComments(1) },
        intercept: async () => { if (failing) throw new Error('Request failed with status code 500'); }
    });
    assert.deepEqual(await read([listed(1)]), [null]);
    assert.deepEqual(logs.error, ['Error reading the comments of pull request repo-a/1: Request failed with status code 500']);
    failing = false;
    assert.deepEqual(await read([listed(1)]), [errors(1)]);
    failing = true;
    clock.time = 60 * minute;
    assert.deepEqual(await read([listed(1)]), [errors(1)]); // the hourly read failed: the counts known
    assert.deepEqual(await read([listed(1)]), [errors(1)]);
    assert.equal(urls.length, 4); // and tried again at each build
    assert.deepEqual(await read([listed(1, { updated: 'u2' })]), [null]); // it moved: they may be wrong
});

test('a refused read (400, 403, 404) is sent again only when the pull request moves, or an hour later', async () => {
    let status = 403;
    const { read, urls, logs, clock } = setUp({
        answers: { 'repo-a/1': errorComments(1) },
        intercept: async () => { if (status) throw Object.assign(new Error(`Request failed with status code ${status}`), { status }); }
    });
    assert.deepEqual([await read([listed(1)]), await read([listed(1)])], [[null], [null]]);
    assert.deepEqual([urls.length, logs.error], [1, ['Error reading the comments of pull request repo-a/1: Request failed with status code 403']]);
    clock.time = 60 * minute;
    status = null;
    assert.deepEqual(await read([listed(1)]), [errors(1)]);
    clock.time = 120 * minute;
    status = 404;
    assert.deepEqual([await read([listed(1)]), await read([listed(1)])], [[errors(1)], [errors(1)]]); // nothing moved: the counts known
    assert.equal(urls.length, 3);
    status = 400;
    assert.deepEqual([await read([listed(1, { updated: 'u2' })]), await read([listed(1, { updated: 'u2' })])], [[null], [null]]);
    assert.equal(urls.length, 4);
});

test('an answer that is not JSON is logged without its text', async () => {
    const { read, logs } = setUp({ intercept: async () => JSON.parse('secret words of a comment') });
    assert.deepEqual(await read([listed(1)]), [null]);
    assert.deepEqual(logs.error, ['Error reading the comments of pull request repo-a/1: unreadable answer']);
});

test('a read in flight is shared by the builds at once, except by one whose listing is newer; another repository with the same id sends its own', async () => {
    let release;
    const released = new Promise(resolve => { release = resolve; });
    const { read, urls, logs } = setUp({ answers: { 'repo-a/1': errorComments(1), 'repo-b/1': errorComments(3) }, intercept: async () => { await released; } });
    const builds = Promise.all([read([listed(1)]), read([listed(1)]), read([listed(1, { updated: 'u2' })]), read([listed(1, { comments: 2 })]), read([listed(1, { repo: 'repo-b' })])]);
    await settle();
    release();
    assert.deepEqual(await builds, [[errors(1)], [errors(1)], [errors(1)], [errors(1)], [errors(3)]]);
    assert.equal(urls.length, 4);
    assert.deepEqual(logs.performance.map(line => line.slice(line.indexOf('repo-'))).sort(), [
        'repo-a: 0 fetched, 1 shared, 0 kept', 'repo-a: 1 fetched, 0 shared, 0 kept', 'repo-a: 1 fetched, 0 shared, 0 kept', 'repo-a: 1 fetched, 0 shared, 0 kept', 'repo-b: 1 fetched, 0 shared, 0 kept'
    ]);
});

test('a rate-limit pause ends every build awaiting the read, with no error line nor unhandled rejection; the reads done are kept', async () => {
    const unhandled = [];
    const onUnhandled = reason => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
        let paused = true;
        const { read, urls, logs } = setUp({
            answers: { 'repo-a/1': errorComments(1), 'repo-a/2': errorComments(2), 'repo-a/3': errorComments(3) },
            intercept: async url => { if (paused && !url.includes('/1/')) { await settle(); throw new RateLimitError(); } }
        });
        const pullRequests = [listed(1), listed(2), listed(3)];
        const results = await Promise.allSettled([read(pullRequests), read(pullRequests)]);
        assert.ok(results.every(result => result.status === 'rejected' && result.reason instanceof RateLimitError));
        await settle();
        assert.deepEqual([unhandled, logs.error, urls.length], [[], [], 3]);
        paused = false;
        assert.deepEqual(await read(pullRequests), [errors(1), errors(2), errors(3)]);
        assert.equal(urls.length, 5);
    } finally {
        process.off('unhandledRejection', onUnhandled);
    }
});

test('the counts of a pull request no longer listed are forgotten', async () => {
    const { read, urls } = setUp({ answers: { 'repo-a/1': errorComments(1), 'repo-a/2': errorComments(2) } });
    await read([listed(1), listed(2)]);
    await read([listed(1)]); // pull request 2 merged
    assert.deepEqual(await read([listed(1), listed(2)]), [errors(1), errors(2)]);
    assert.equal(urls.length, 3);
});

test('no more pull requests read at once than the limit', async () => {
    let inFlight = 0, most = 0;
    const { read, urls } = setUp({ maxConcurrent: 3, intercept: async () => { most = Math.max(most, ++inFlight); await settle(); inFlight--; } });
    await read(Array.from({ length: 10 }, (_, i) => listed(i + 1)));
    assert.deepEqual([urls.length, most], [10, 3]);
});
```

- [x] **Step 2: Write the failing tests of the build** in `test/project-data.test.mjs`

`fakeAtlassian` gets a parameter `comments = {}` (documented in its comment: the pages of comments by `"repository/id"`), and this branch before the one of `/commits`:

```js
        if ((match = pathname.match(/^\/2\.0\/repositories\/ws\/([^/]+)\/pullrequests\/(\d+)\/comments$/))) {
            return json({ values: comments[`${match[1]}/${match[2]}`] ?? [] });
        }
```

(one page is enough here: the paging is tested in `review-comments.test.mjs`). Append:

```js task2-build
test('each pull request carries the counts of its review comments, on a copy, and the hash follows them (#168)', async () => {
    const remark = (id, raw) => ({ id, content: { raw } });
    const comments = { 'repo-a/1': [remark(1, '[🔵 Suggestion] x'), remark(2, 'ok')] };
    const reviewed = { ...pullRequest(1), comment_count: 2, updated_on: '2026-12-29T08:00:00Z' }, plain = pullRequest(2);
    let time = 0;
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [[reviewed, plain]] }, comments, commits: () => 1 }), { now: () => time });
    const entry = [reviewed, plain];
    const entries = { repository: async () => entry, boards: async () => [] };
    const oneRepository = { ...project, repositories: ['repo-a'] };
    const first = await buildSelectionData('P', oneRepository, entries);
    assert.deepEqual(first.pullRequests.map(pr => [pr.id, pr.commitsAhead, pr.reviewComments]), [
        [1, 1, { levels: [{ level: 'Suggestion', circle: '🔵', count: 1 }], other: 1 }],
        [2, 1, { levels: [], other: 0 }]
    ]);
    assert.ok(entry.every(pr => !('reviewComments' in pr))); // the entry is shared: never written on
    const [request, ...others] = requests.filter(({ url }) => url.includes('/comments?'));
    assert.equal(others.length, 0);
    assert.equal(request.options.headers.Authorization, `Basic ${bbAuth}`);
    assert.ok(logs.performance.includes('Review comments for selection P - repo-a: 1 fetched, 0 shared, 0 kept'));
    assert.equal((await buildSelectionData('P', oneRepository, entries)).dataHash, first.dataHash);
    comments['repo-a/1'].pop();
    time = 60 * 60 * 1000;
    assert.notEqual((await buildSelectionData('P', oneRepository, entries)).dataHash, first.dataHash);
});

test('a comments read that fails leaves null and is no gap; a rate-limit pause in one ends the build (#168)', async () => {
    let failure = () => new Response('', { status: 500 });
    const reviewed = { ...pullRequest(1), comment_count: 1, updated_on: 'u1' };
    const { buildSelectionData } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [[reviewed]] }, intercept: url => (url.includes('/comments?') ? failure() : undefined) }));
    const data = await buildSelectionData('P', { ...project, repositories: ['repo-a'] });
    assert.deepEqual([data.pullRequests[0].reviewComments, data.incomplete], [null, []]);
    failure = () => { throw new RateLimitError(); };
    await assert.rejects(buildSelectionData('P', { ...project, repositories: ['repo-a'] }), RateLimitError);
});
```

- [x] **Step 3: Run them and see them fail**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test test/review-comments.test.mjs test/project-data.test.mjs`
Expected: `review-comments.test.mjs` FAILS to load (no export named `createReviewComments`); in `project-data.test.mjs` the two new tests fail (`reviewComments` undefined), the others pass.

- [x] **Step 4: Implement `createReviewComments`** in `review-comments.mjs`

The URL is the one of the first test, `next` followed until there is none; one limiter slot per pull request, for all its pages. For each pull request, with `repository = pr.destination.repository.name`:

1. No `comment_count` above 0: `{ levels: [], other: 0 }`, no request, not in the tally's figures (its repository is still named in the log line).
2. What is known, by repository then id, is `{ commentCount, updatedOn, readAt, counts }`. It is *current* when both fields equal the listing's. Current and `now() - readAt < maxAgeMs`: kept.
3. Else a read in flight under `` `${pullRequestKey(pr)}@${comment_count}@${updated_on}` ``: shared. Else fetched.
4. The function that fetches stores the entry in what is known, and takes itself out of the reads in flight in its own `finally`, never by a `.finally()` on its promise (see the comment in `addCommitCounts`). `readAt` is `now()` before the first request. It resolves to the entry, or to `null` after logging a failure (`unreadable answer` for a `SyntaxError`); a `RateLimitError` is rethrown, not logged. A refusal (`error.status` 400, 403 or 404, set by `getJson`) is logged and stored too, as an entry whose `counts` are those known before it if current, else `null`: step 2 then keeps it, `null` included, for an hour or until the pull request moves (Ruling 8).
5. A read resolved to `null` gives the counts known before it if they are current, else `null`.

Once every read is in, each repository of the build forgets the ids that are not among its pull requests with comments, then the performance line of the third test is logged (repositories in first-seen order).

- [x] **Step 5: Wire it in `project-data.mjs`**

`createReviewComments({ getJson: bitbucketJson, workspace, log, now, maxConcurrent: maxConcurrentCommentReads })` once, after `bitbucketJson`. In `fetchPullRequestsWithIssues`, `readReviewComments(selectionKey, allPullRequests)` joins the `Promise.all` of the commit counts and the issues, and its results are spread on `addCommitCounts`'s copies, by index: `{ ...pr, reviewComments: reviewComments[i] }`. Export nothing more. Update the header comment, the JSDoc of the two options and of `buildSelectionData` (the comments read again when `comment_count` or `updated_on` moved, or after an hour).

- [x] **Step 6: Run them and see them pass**

Run: the command of Step 3. Expected: 19 tests pass in `review-comments.test.mjs`; every test of `project-data.test.mjs` passes, two more than before.

- [x] **Step 7: The records of the reading**

`PRD.md`, four edits:
- §7.1, Express Server, API integration: after `shared with the fixtures;` insert ` the review comments in review-comments.mjs;`
- §7.3, the response: `pullRequests: [/* PR objects */],` becomes `pullRequests: [/* PR objects, with commitsAhead, commitsBehind and reviewComments: { levels: [{ level, circle, count }], other }, or null when the comments could not be read */],`
- §7.4, Shared Builds: `a commit count being fetched is awaited by the other builds that need it, never fetched twice` becomes `a commit count or a pull request's comments being fetched are awaited by the other builds that need them, never fetched twice`
- §7.4, Hash-Based Change Detection: `(with their commit counts)` becomes `(with their commit counts and review comment counts)`, and after the line on the commit counts: `- The comments of a pull request are read only when its comment_count or updated_on moves, or when the last read is an hour old (resolving a thread may move neither); none for a pull request without comments; at most 10 pull requests at once. Only the counts are remembered, per destination repository; a failed read is sent again at the next build, a refused one (400, 403, 404) like a read that answered, the counts known kept meanwhile if neither field moved`

`CLAUDE.md`, three edits:
- the module list, after `project-assembly.mjs`: `review-comments.mjs    The risk levels of a pull request's review comments (#168): the pure count, and the reader (again only when the listing moved or after an hour, reads in flight shared)`
- the `limiter.mjs` line: `commit counts,` becomes `commit counts, review comments,`
- "Debug performance": `one per build for its commit counts)` becomes `one per build for its commit counts, one for its review comments)`

- [x] **Step 8: Commit**

```bash
git add review-comments.mjs project-data.mjs limiter.mjs PRD.md CLAUDE.md test/review-comments.test.mjs test/project-data.test.mjs
git commit -m "feat: read the review comments of the pull requests when they move or after an hour (#168)"
```

---

### Task 3: Fixture comments

**Files:**
- Modify: `fixtures/generate.mjs`
- Test: `test/fixtures.test.mjs`

**Interfaces:**
- Consumes: `countReviewComments(comments)` (Task 1).
- Produces: `reviewComments` on every generated pull request, never `null`.

- [x] **Step 1: Record the data as it is**

Run, and keep the output:
```bash
node -e "import('./fixtures/generate.mjs').then(async g => { const { createHash } = await import('node:crypto'); const { dataHash, lastRefreshTime, ...d } = g.generateSelectionData(g.fixtureSelections.everything); console.log(createHash('md5').update(JSON.stringify(d, (k, v) => k === 'reviewComments' ? undefined : v)).digest('hex')); })"
```

- [x] **Step 2: Write the failing test**: append to `test/fixtures.test.mjs`

```js task3
test('fixtures: review comments at every level, only other comments, or none, never more than comment_count (#168)', () => {
    const { pullRequests } = generateSelectionData(fixtureSelections.SECOLLAB);
    const circles = { Error: '🔴', Warning: '🟡', Info: '🟢', Suggestion: '🔵' };
    const total = ({ levels, other }) => levels.reduce((sum, { count }) => sum + count, other);
    for (const { id, comment_count: commentCount, reviewComments } of pullRequests) {
        assert.ok(total(reviewComments) <= commentCount, `pull request ${id}`);
        for (const { level, circle, count } of reviewComments.levels) assert.ok(circle === circles[level] && count > 0, `pull request ${id}`);
    }
    const some = matches => assert.ok(pullRequests.some(({ comment_count: commentCount, reviewComments }) => matches(reviewComments, commentCount)), String(matches));
    for (const level of Object.keys(circles)) some(({ levels }) => levels.some(entry => entry.level === level));
    some(({ levels, other }) => levels.length === 4 && other > 0);
    some(({ levels, other }) => levels.length > 0 && other === 0);
    some(({ levels, other }) => levels.length === 0 && other > 0);
    some((reviewComments, commentCount) => total(reviewComments) === 0 && commentCount > 0); // every thread resolved
    some((reviewComments, commentCount) => commentCount === 0);
});
```

- [x] **Step 3: Run it and see it fail**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test test/fixtures.test.mjs`
Expected: the new test fails (`reviewComments` undefined), the others pass.

- [x] **Step 4: Implement `addReviewComments(repoName, pullRequests)`** in `fixtures/generate.mjs`

Called at the end of `generateRepository`, after `shareIssueKeys`. Its random stream is its own, `createRandom(`review-comments-${repoName}`)`, so the rest of the data stays what it was. Per pull request: one `pickWeighted` for its kind, `reviewed` 6, `discussed` 3, `resolved` 1; then `comment_count` comments, each `{ id, content: { raw } }`, `raw` being `[🔴 Error] …`, `[🟡 Warning] …`, `[🟢 Info] …`, `[🔵 Suggestion] …` or a plain sentence (weights 1, 2, 2, 3 and 4 when `reviewed`; always plain when `discussed`; as `reviewed` when `resolved`), with a `resolution` on every comment when `resolved` and on one in five otherwise. `pullRequest.reviewComments = countReviewComments(comments)`. Add the review comments to the streams named in the module's header comment.

- [x] **Step 5: Run it and see it pass, the rest of the data unchanged**

Run: the command of Step 3: every test passes. Then the command of Step 1: the same hash as before.

- [x] **Step 6: Commit**

```bash
git add fixtures/generate.mjs test/fixtures.test.mjs
git commit -m "feat: review comments in the fixtures (#168)"
```

---

### Task 4: The badges of the row

**Files:**
- Modify: `public/app-render.js` (the reviewers line, a `renderReviewCommentBadges` next to `renderTaskBadge`), `public/styles.css` (after `.task-badge`)
- Modify: `PRD.md` (F2.13), `README.md` (features)
- Test: `test/app-render.test.mjs`

**Interfaces:**
- Consumes: `pullRequest.reviewComments` (Tasks 2 and 3), `escapeHtml`.

- [x] **Step 1: Write the failing test**: in `test/app-render.test.mjs`, after the test of the draft and the open tasks

```js task4
test('renderRepositories shows a badge per risk level of the review comments, then the others, between the open tasks and the branch actions (#168)', () => {
    const reviewComments = { levels: [{ level: 'Error', circle: '🔴', count: 1 }, { level: 'Warning', circle: '🟡', count: 2 }], other: 4 };
    const badges = html => [...html.matchAll(/<span class="commit-badge review-comment-badge" role="img" aria-label="([^"]*)" title="([^"]*)">([^<]*(?:<span aria-hidden="true">[^<]*<\/span>)?)<\/span>/g)]
        .map(([, ...badge]) => badge);
    const render = counts => renderRepositories([{ ...stacked, task_count: 1, reviewComments: counts }], {}, [], 'site');
    const html = render(reviewComments);
    assert.deepEqual(badges(html), [
        ['1 Error comment', '1 Error comment', '1 <span aria-hidden="true">🔴</span>'],
        ['2 Warning comments', '2 Warning comments', '2 <span aria-hidden="true">🟡</span>'],
        ['4 other comments', '4 other comments', '4 Other']
    ]);
    const position = needle => html.indexOf(needle);
    assert.ok(position('task-badge"') < position('review-comment-badge') && html.lastIndexOf('review-comment-badge') < position('class="branch-actions"'));
    assert.deepEqual(badges(render({ levels: [], other: 1 })), [['1 other comment', '1 other comment', '1 Other']]);
    // Nothing to count, comments that could not be read, a response without them
    for (const counts of [{ levels: [], other: 0 }, null, undefined]) assert.equal(count(render(counts), 'review-comment-badge'), 0, JSON.stringify(counts));
    // The circle was written by whoever commented
    const hostile = render({ levels: [{ level: 'Error', circle: '<img src=x>', count: 1 }], other: 0 });
    assert.ok(hostile.includes('&lt;img src=x&gt;') && !hostile.includes('<img src=x>'));
});
```

- [x] **Step 2: Run it and see it fail**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test test/app-render.test.mjs`
Expected: the new test fails (no badge), the others pass.

- [x] **Step 3: Implement `renderReviewCommentBadges(reviewComments)`** in `public/app-render.js`, called on its own line after `renderTaskBadge(…)` and before `branchActions(…)`. The markup is the test's; the level and the circle go through `escapeHtml`. In `public/styles.css`:

```css
/* The review comments left at each risk level: the circle carries the colour */
.review-comment-badge {
    border-color: var(--neutral-strong);
    color: var(--neutral-strong);
    white-space: nowrap;
}
```

- [x] **Step 4: Run the tests and see them pass**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test test/app-render.test.mjs test/styles.test.mjs`
Expected: every test passes.

- [x] **Step 5: Check it in the browser**

`PORT=3101 node index.mjs --fixtures` (in the background; stop it by its PID), the SECOLLAB selection of CLAUDE.md, in the light and the dark theme:
1. Badges on the rows, in the order and between the neighbours of the test; the tooltip says `2 Warning comments`.
2. At 700 px wide the badges wrap whole with the line, none split over two lines. The deepest rows of the 24-deep stack leave their line 66 px or less: every badge and the date overflow there already, so the new ones may too.
3. A selected row (click one, or `j`): the numbers stay readable.
4. A row with a badge at every level and Other (the data of Task 3's test has some; expand all and scroll to one): 🔴, 🟡, 🟢, 🔵 and Other in this order, on one line at 1400 px.
5. No console error.
6. A filter change (`performance.now()` around the `.click()` of a Participants checkbox, about twenty times) has the median of the same page served from the base commit, within 0.2 ms.

- [x] **Step 6: The records of the badges**

`PRD.md`, after F2.12: `- F2.13: After the open tasks of a pull request and before its branch actions, a badge per risk level of its review comments, `<count> <circle>`, in the order Error, Warning, Info, Suggestion, then `<count> Other` (accessible name and tooltip "2 Warning comments"); a level is read from the tag opening the comment (`[🔵 Suggestion] …`, also in bold, with escaped brackets or with the shortcode of a coloured circle), the circle is the one of the level's last comment, and every other comment, replies included, is Other; deleted and pending comments and the resolved threads are not counted; no badge for a count of zero nor when the comments could not be read`. In the acceptance criteria, after the green and red badges: `- Risk-level badges show the review comments left, resolved threads excluded`.

`README.md`, in the features, after the line on the draft badge and the open tasks: `* Shows the review comments left on each pull request by risk level, for example `1 🔴  2 🟡  3 🔵  4 Other`: a comment opening with a tag such as `[🔵 Suggestion]` (Error, Warning, Info or Suggestion) counts at that level, under the circle it uses, and any other comment, replies included, counts as Other. Deleted comments, unpublished drafts and resolved threads are left out. A new or deleted comment shows at the next refresh; resolving or editing one can take about an hour to show`

- [x] **Step 7: Commit**

```bash
git add public/app-render.js public/styles.css test/app-render.test.mjs PRD.md README.md
git commit -m "feat: risk-level badges of the review comments on each pull request (#168)"
```

- [x] **Step 8: The full suite**, once, on that commit: `npm test`. Expected: 616 tests, 614 pass, 0 fail, 2 skipped. (A subagent leaves this to the session that sent it.)

---

## Status

- **Done:** the plan (2026-12-29, stage 3), its review (stage 4). Built (2026-12-29, stage 5): Task 1 27985b1, Task 2 78d9a06, Task 3 dab6f1d, Task 4 281d0a1, each from this plan's words, tests seen failing first. `npm test` on 281d0a1: 616 tests, 614 pass, 0 fail, 2 skipped. Browser (headless Chrome, both themes, SECOLLAB): 212 badges on 89 of 112 rows, in place; none over two lines at 700 px, 10 past their line's edge, all in lines of 66 px or less; six rows with all five badges, one line each at 1400 px; no console error; filter pass medians 0.95 to 1.00 ms against 1.00 to 1.10 on the base.
- **Rehearsed** (2026-12-29) in a throwaway clone of dbe1ec8, each task from this plan's words, tests first: every failing step failed as written; focused tests 7, then 17 and 51, 32, 56, all passing; the full suite on the last commit 614 tests, 612 pass, 0 fail, 2 skipped. Fixture data unchanged but for `reviewComments`. Browser: 212 badges on 89 of the 112 SECOLLAB rows, both themes, no console error; filter pass medians 0.80 to 0.90 ms against 0.80 to 0.90 on the base. It corrected three things here: a test helper's default standing in for an absent `comment_count`, the fixture hash command (it read `lastRefreshTime`), and the check at 700 px.
- **Plan reviewed** (2026-12-29, stage 4): 5 findings applied, the 7 decisions ruled. The changes were rehearsed on top of the first rehearsal's commits: the refused read and the long s failed first, then `review-comments.test.mjs` 19 of 19 and the full suite 616 tests, 614 pass, 0 fail, 2 skipped. The re-review found 2 Minor, applied. Six SECOLLAB rows have every badge, each on one line at 1400 px, no console error.
- **Simplified** (2026-12-29, stage 6): no change of behaviour: `isRefusal` shared by the boards and the comments reads, one map per repository in the reader, `generateRepository`'s doc comment back on it, names and comment wraps. `npm test`: 616 tests, 614 pass, 0 fail, 2 skipped.
- **PR reviewed** (2026-12-29, stage 7): no Critical or Important finding, 3 Minor, all fixed in 566ea07: the request asks `resolution.created_on`, the subfield seen working at the spec review, instead of `resolution.type` (Task 2's words above keep the old one); a test holds the wiring of the comments limiter; `isRefusal` moved below the header of its module. The re-review found nothing in the code. `npm test`: 617 tests, 615 pass, 0 fail, 2 skipped.
- **Security reviewed** (2026-12-29, stage 8): d6f5404: the wrapper of the Atlassian requests sends to Bitbucket's API and the Jira site only, the repository is encoded in the comments URL. The re-review found 2 Minor: a test's title, reworded; the wiring in index.mjs without a test, checked by one start on a made-up config and a stubbed network. `npm test`: 619 tests, 617 pass, 0 fail, 2 skipped.
- **Merged** 2026-12-29 (PR #169, ff7a2c9); released in 4.1.0 (2026-12-29).
- **Remains:** the owner's check of one real pull request, one with a resolved thread.
- **Open minors (not planned):** none.
- **By design:** no filter, sort or total on the counts (§3); no version or changelog (Ruling 4); the owner checks one real pull request after the merge, the tag's raw form having been seen only in the shaping's example (§6).
