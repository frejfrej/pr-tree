import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeLink, claudeSyncLink, isPlainBranchName } from '../public/claude-link.js';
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

test('the sync link opens the same Claude in the same clone, with a prompt of its own', () => {
    const prompt = '/ai-skills:sync-prs up to and including 412';
    assert.deepEqual(claudeSyncLink(pullRequest(), setup), {
        url: 'claude-cli://open?cwd=C%3A%5Cdev%5Crepo-one&q=%2Fai-skills%3Async-prs%20up%20to%20and%20including%20412', app: 'Claude Code', prompt
    });
    assert.deepEqual(claudeSyncLink(pullRequest(), { ...setup, claude: 'desktop' }), {
        url: 'claude://code/new?folder=C%3A%5Cdev%5Crepo-one&q=%2Fai-skills%3Async-prs%20up%20to%20and%20including%20412', app: 'Claude Desktop', prompt
    });
    // It names no branch: an unusual name does not take it away
    assert.equal(claudeSyncLink(pullRequest({ branch: 'a;b' }), setup).prompt, prompt);
    assert.equal(claudeSyncLink(pullRequest(), { ...setup, claude: 'none' }), null);
    assert.equal(claudeSyncLink(pullRequest(), { ...setup, clonesFolder: '' }), null);
    assert.equal(claudeSyncLink(pullRequest({ source: repository('someone/repo-one') }), setup), null);
    assert.equal(claudeSyncLink(pullRequest({ source: null }), setup), null);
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
    for (const name of ['main', 'feature/SECOLLAB-981_x', 'release/3.1.x', 'été', 'e\u0301te\u0301', '修正', 'a#1+b@c=d,e', 'a/@b', '_x', '#1']) {
        assert.equal(isPlainBranchName(name), true, name);
    }
    for (const [name, why] of [
        ['', 'empty'], ['-x', 'starts with -'], ['@/x', 'starts with @'], ['@x', 'starts with @'], ['a`b', 'backtick'], ['a$(b)', 'command'], ['a$b', 'dollar'], ['a;b', 'semicolon'], ['a|b', 'pipe'], ['a&b', 'ampersand'],
        ['a b', 'space'], ['a\u00a0b', 'no-break space'], ['a\nb', 'line break'], ['main\n', 'last line break'], ["it's", 'quote'], ['a"b', 'double quote'], ['a’b', 'typographic quote'],
        ['a<b', 'less than'], ['a!b', 'exclamation'], ['a%b', 'percent'], ['x{pullRequest}', 'braces'], ['a(b)', 'parentheses'], ['😀', 'emoji'],
        ['a\u202eb', 'bidirectional'], ['a\u200bb', 'zero width'], ['a\u200db', 'joiner'], ['a\ufe0fb', 'variation selector'], ['a\u3164b', 'Hangul filler'], ['a\u034fb', 'grapheme joiner'], ['a\ud800b', 'half a pair']
    ]) {
        assert.equal(isPlainBranchName(name), false, why);
        assert.equal(claudeLink(pullRequest({ branch: name }), setup), null, why);
    }
});
