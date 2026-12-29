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
