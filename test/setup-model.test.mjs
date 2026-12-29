/**
 * The setup's pure parts (public/setup-model.js): the unsaved summary of the
 * "Your setup" tab and what a Save says (#171).
 */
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
