import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultSetup, isClonePath, setupOf, setupRefusal } from '../public/setup-rules.js';
import { marked } from '../public/vendor/marked/marked.esm.js';
import { escapeHtml } from '../public/escape-html.js';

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
    // the help quotes the prompt people put back
    const help = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    const html = marked.parse(help);
    assert.ok(html.includes(`<pre><code>${escapeHtml(defaultSetup.prompt)}\n</code></pre>`));
    assert.equal(html.match(/<li>\s*<p>/g), null, 'a blank line inside an entry of a README.md list makes a paragraph of every entry of it');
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

const setupWith = changes => ({ ...defaultSetup, ...changes });
const pathRule = 'an absolute path, not a network path, without ".." nor invisible characters';

test('setupRefusal names the field that is not valid and what it may hold (#171, #172)', () => {
    for (const changes of [
        {}, { git: 'sourcetree' }, { claude: 'desktop' }, { claude: 'cli' }, { prompt: 'x'.repeat(4000) }, { prompt: '😀' }, { clonesFolder: 'C:\\dev' }, { clonesFolder: '/' },
        { clonePaths: { 'products.web.oslc': '/dev/oslc', constructor: 'D:\\x' } }, { clonePaths: JSON.parse('{ "__proto__": "/x" }') }
    ]) assert.equal(setupRefusal(setupWith(changes)), null, JSON.stringify(changes).slice(0, 80));
    const refused = (field, values, expected) => {
        for (const value of values) assert.equal(setupRefusal(setupWith({ [field]: value })), `${field} must be ${expected}`, JSON.stringify(value)?.slice(0, 80));
    };
    refused('git', ['svn', '', null, ['cli'], 'CLI'], '"cli" or "sourcetree"');
    refused('claude', ['code', '', null, ['cli']], '"none", "desktop" or "cli"');
    // half a surrogate pair: encodeURIComponent throws on it
    refused('prompt', ['', ' \n\t', 'x'.repeat(4001), 'a\ud800b', null, 1], 'a text of 4,000 characters at most, not blank');
    refused('clonesFolder', ['dev', '\\\\server\\share', '/a/../b', ' ', null], `"" or ${pathRule}`);
    refused('clonePaths', [null, [], '/dev', { repo: '' }, { repo: 'dev' }, { repo: null }, JSON.parse('{ "__proto__": "dev" }')], `a path by repository name, each ${pathRule}`);
});

test('setupOf: the stored setup, the defaults for what is missing, invalid or no setup at all, an unknown field ignored', () => {
    for (const text of [null, '', '{ "git": ', 'null', '[]', '"cli"', '1', '{}', '{ "git": "svn", "claude": ["cli"], "prompt": "", "clonesFolder": "dev", "clonePaths": [] }', '{ "editor": "vim", "__proto__": { "git": "sourcetree" } }']) {
        assert.deepEqual(setupOf(text), defaultSetup, String(text));
    }
    assert.deepEqual(setupOf('{ "git": "sourcetree", "claude": "code" }'), setupWith({ git: 'sourcetree' }));
    // the valid clones stay, each on its own; __proto__ is a repository name like any other
    const { clonePaths } = setupOf('{ "clonePaths": { "good": "/dev/good", "bad": "dev", "__proto__": "/dev/proto" } }');
    assert.deepEqual(Object.entries(clonePaths), [['good', '/dev/good'], ['__proto__', '/dev/proto']]);
    // a copy: the defaults are nobody's to change
    setupOf(null).clonePaths.repo = '/x';
    assert.deepEqual(defaultSetup.clonePaths, {});
});
