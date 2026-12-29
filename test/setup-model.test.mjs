/**
 * The setup's pure parts (public/setup-model.js): the unsaved summary of the
 * "Your setup" tab and what a Save says (#171).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupUnsavedSummary, isSetupUnsaved, setupSavedText, cloneOf } from '../public/setup-model.js';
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
