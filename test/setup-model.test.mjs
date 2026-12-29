/**
 * The setup's pure parts (public/setup-model.js): the unsaved summary of the
 * "Your setup" tab and what a Save says (#171).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupUnsavedSummary, isSetupUnsaved, setupSavedText, cloneOf, typedPath, withClonePath, cloneText, isInvalidPath } from '../public/setup-model.js';
import { defaultSetup } from '../public/setup-rules.mjs';

test('the unsaved summary names what changed, and what a Save says (#171)', () => {
    const saved = { ...defaultSetup };
    const sourcetree = { ...defaultSetup, git: 'sourcetree' };
    assert.deepEqual([setupUnsavedSummary(saved, { ...saved }), isSetupUnsaved(saved, { ...saved })], ['No unsaved change', false]);
    assert.deepEqual([setupUnsavedSummary(saved, sourcetree), isSetupUnsaved(saved, sourcetree)], ['1 unsaved change: the Git tool', true]);
    assert.equal(setupSavedText(new Date(2026, 11, 29, 9, 5)), 'Saved at 09:05: your setup. Dashboard tabs already open follow once reloaded.');
});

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
