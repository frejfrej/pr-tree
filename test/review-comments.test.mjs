import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countReviewComments, createReviewComments } from '../review-comments.mjs';
import { RateLimitError } from '../atlassian-fetch.mjs';

/**
 * The risk levels of the review comments (#168): what counts, and when the
 * comments of a pull request are read again, against a fake getJson.
 */

const comment = (id, raw, extra = {}) => ({ id, content: { raw }, ...extra });
const reply = (id, parent, raw = 'a reply', extra = {}) => comment(id, raw, { parent: { id: parent }, ...extra });
const resolution = { created_on: '2026-12-29T08:00:00Z' };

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
    const url = 'https://api.bitbucket.org/2.0/repositories/ws/repo-a/pullrequests/1/comments?pagelen=100&fields=next,values.id,values.content.raw,values.deleted,values.pending,values.resolution.created_on,values.parent.id';
    assert.deepEqual(urls, [url, `${url}&page=2`]);
});

test('a repository name holding a slash, a question mark or a hash stays one segment of the path', async () => {
    const { read, urls } = setUp({ answers: { 'a%2Fb%3Fc%3D%23d/1': errorComments(1) } });
    assert.deepEqual(await read([listed(1, { repo: 'a/b?c=#d' })]), [errors(1)]);
    assert.equal(new URL(urls[0]).searchParams.get('pagelen'), '100');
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
