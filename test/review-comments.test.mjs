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
